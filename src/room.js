// Live rooms: several people on one drawing, through a Firebase Realtime Database and no server of our own.
// Each element is stored on its own and the last change to it wins, in the order the database receives them.
// Everything is encrypted here first. The key is only in the link after "#", which browsers never send anywhere.
import { readDrawing } from "./files.js";
import { withOrder } from "./scene.js";

const DATABASE_URL = import.meta.env?.VITE_DATABASE_URL || "";
export const roomsReady = Boolean(DATABASE_URL);

const SEND_EVERY = 120;
const SEND_INK_EVERY = 400; // a growing pen stroke is sent whole each time
const MOVE_EVERY = 70;
const MAX_PICTURE = 7e6;
const COLORS = ["#e03131", "#2f9e44", "#1971c2", "#e8590c", "#9c36b5", "#0c8599", "#c2255c", "#6741d9"];

// ---------------------------------------------------------------- encryption

const toBase64 = (bytes) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromBase64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
export const randomCode = () => toBase64(crypto.getRandomValues(new Uint8Array(16)));
export const importKey = (code) => crypto.subtle.importKey("raw", fromBase64(code), "AES-GCM", false, ["encrypt", "decrypt"]);

export async function seal(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(value))));
  const out = new Uint8Array(12 + body.length);
  out.set(iv);
  out.set(body, 12);
  return toBase64(out);
}

export async function unseal(key, sealed) {
  const bytes = fromBase64(sealed);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12) }, key, bytes.subarray(12))));
}

/** Room id and key from a link's "#room=" part, or null. */
export function parseRoom(hash) {
  const m = hash.match(/^#room=([\w-]{22}),([\w-]{22})$/);
  return m && { id: m[1], code: m[2] };
}

const within = (promise, ms) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error("Couldn't reach the online database. Check your internet connection and try again.")), ms))]);

// ---------------------------------------------------------------- a room

export class Room {
  people = new Map(); // everyone else: id -> {name, color, x, y, sel}
  online = true;
  unsent = 0;
  synced = new Map(); // element id -> the element as last sent or received
  latest = new Map(); // database path -> its newest encrypted value, to drop anything older that finishes decrypting late
  pictures = new Map(); // hash -> picture data
  hashes = new Map(); // picture data -> hash
  offs = [];

  constructor(board, { id, code }) {
    Object.assign(this, { board, id, code, me: randomCode() });
  }

  get link() {
    return `${location.origin}${location.pathname}#room=${this.id},${this.code}`;
  }

  /** Connect. A new room starts with what's on the board; an existing one replaces it. */
  async open(create) {
    if (!globalThis.crypto?.subtle) throw new Error("Live rooms need a secure (https) address.");
    this.key = await importKey(this.code);
    const [app, db] = await within(Promise.all([import("firebase/app"), import("firebase/database")]), 20000);
    this.db = db;
    this.app = app.initializeApp({ databaseURL: DATABASE_URL }, this.me);
    this.drop = () => app.deleteApp(this.app);
    const root = db.ref(db.getDatabase(this.app), `rooms/${this.id}`);
    this.at = (path) => db.child(root, path);
    this.root = root;
    let start = { elements: [], background: "#ffffff" };
    if (create) await within(db.set(this.at("created"), db.serverTimestamp()), 15000);
    else {
      if (!(await within(db.get(this.at("created")), 15000)).exists()) throw new Error("This room doesn't exist any more.");
      start = await this.download();
    }
    return start;
  }

  async download() {
    const { db } = this;
    const [els, background] = await within(Promise.all([db.get(this.at("els")), db.get(this.at("background"))]), 60000);
    const elements = [];
    await Promise.all(Object.entries(els.val() || {}).map(async ([id, sealed]) => {
      this.latest.set(`els/${id}`, sealed);
      const el = await this.read(id, sealed);
      if (el) elements.push(el);
    }));
    let color = "#ffffff";
    if (background.exists()) {
      this.latest.set("background", background.val());
      color = await this.readBackground(background.val());
    }
    return { elements, background: color };
  }

  /** Start listening and sending, once the board shows the room's drawing. */
  begin(create) {
    const { db, board } = this;
    if (!create) {
      for (const el of board.els) this.synced.set(el.id, el);
      this.background = board.background;
    }
    const on = (listen, path, fn) => this.offs.push(listen(this.at(path), fn, () => this.lost()));
    const changed = (snap) => this.receive(snap.key, snap.val());
    on(db.onChildAdded, "els", changed);
    on(db.onChildChanged, "els", changed);
    on(db.onChildRemoved, "els", (snap) => this.receive(snap.key, null));
    on(db.onValue, "background", async (snap) => {
      const sealed = snap.val();
      if (!sealed || this.latest.get("background") === sealed) return;
      this.latest.set("background", sealed);
      const color = await this.readBackground(sealed);
      if (this.latest.get("background") !== sealed || this.closed) return;
      this.background = color;
      board.set({ background: color });
      board.persist();
    });
    const person = (snap) => this.meet(snap.key, snap.val());
    on(db.onChildAdded, "people", person);
    on(db.onChildChanged, "people", person);
    on(db.onChildRemoved, "people", (snap) => this.meet(snap.key, null));
    this.offs.push(db.onValue(db.ref(db.getDatabase(this.app), ".info/connected"), (snap) => {
      const online = snap.val() === true;
      if (online) {
        // The database removes us by itself when the connection drops.
        db.onDisconnect(this.at(`people/${this.me}`)).remove().catch(() => {});
        this.sayWhere();
      }
      if (online === this.online) return;
      this.online = online;
      // Short drops mend themselves, so only mention one that lasts.
      clearTimeout(this.offlineTimer);
      if (!online) this.offlineTimer = setTimeout(() => { this.told = true; board.notify("Connection lost. Keep this page open: your changes will be sent when you're back online."); }, 4000);
      else if (this.told) { this.told = false; board.notify("Back online."); }
    }));
    this.changed();
  }

  // -------------------------------------------------------------- receiving

  async read(id, sealed) {
    try {
      const raw = await unseal(this.key, sealed);
      if (raw.picture) raw.src = await this.picture(raw.picture);
      const [el] = readDrawing({ elements: [raw] }).elements;
      return el?.id === id ? el : null;
    } catch {
      return null; // not written with this room's key
    }
  }

  async readBackground(sealed) {
    try {
      return readDrawing({ elements: [], appState: { viewBackgroundColor: await unseal(this.key, sealed) } }).background;
    } catch {
      return "#ffffff";
    }
  }

  async picture(hash) {
    if (!/^[\w-]{43}$/.test(hash)) return null;
    if (!this.pictures.has(hash)) {
      const src = await unseal(this.key, (await this.db.get(this.at(`files/${hash}`))).val());
      this.pictures.set(hash, src);
      this.hashes.set(src, hash);
    }
    return this.pictures.get(hash);
  }

  async receive(id, sealed) {
    const path = `els/${id}`;
    if ((this.latest.get(path) ?? null) === sealed) return; // our own change coming back
    this.latest.set(path, sealed);
    const el = sealed === null ? null : await this.read(id, sealed);
    if (this.closed || this.latest.get(path) !== sealed || (sealed !== null && !el)) return;
    // An unsent change of ours goes out next and wins, so leave it alone.
    const mine = this.board.els.find((o) => o.id === id);
    if (mine !== this.synced.get(id)) return;
    if (el) this.synced.set(id, el);
    else this.synced.delete(id);
    this.board.receive(id, el);
  }

  async meet(id, sealed) {
    if (id === this.me) return;
    const path = `people/${id}`;
    this.latest.set(path, sealed);
    const before = this.people.get(id);
    if (sealed === null) this.people.delete(id);
    else {
      let p;
      try {
        p = await unseal(this.key, sealed);
      } catch {
        return;
      }
      if (this.closed || this.latest.get(path) !== sealed) return;
      this.people.set(id, {
        name: String(p.name || "Guest").slice(0, 30),
        color: COLORS[[...id].reduce((sum, c) => sum + c.charCodeAt(0), 0) % COLORS.length],
        x: Number.isFinite(p.x) ? p.x : null,
        y: Number.isFinite(p.y) ? p.y : null,
        sel: Array.isArray(p.sel) ? p.sel.filter((s) => typeof s === "string").slice(0, 50) : [],
      });
    }
    // Moving a cursor only needs the canvas redrawn, not the whole interface.
    if (before && this.people.get(id)?.name === before.name) this.board.requestPaint();
    else this.board.emit();
  }

  // -------------------------------------------------------------- sending

  /** Something on the board may have changed: send it shortly. */
  changed() {
    if (this.closed || this.sendTimer) return;
    const { board } = this;
    const wait = ["ink", "erase"].includes(board.drag?.kind) ? SEND_INK_EVERY : SEND_EVERY;
    this.sendTimer = setTimeout(async () => {
      try {
        await this.send();
      } finally {
        this.sendTimer = null;
      }
      if (this.dirty()) this.changed();
    }, wait);
    const sel = [...board.sel].join();
    if (sel !== this.sel) { this.sel = sel; this.moved(); }
  }

  sendable = (el) => !(el.type === "text" && !el.text) && !(el.type === "embed" && !el.url) && !(el.src?.length > MAX_PICTURE);

  dirty() {
    const els = this.board.els.filter(this.sendable);
    const ids = new Set(this.board.els.map((el) => el.id));
    return this.background !== this.board.background || els.some((el) => this.synced.get(el.id) !== el) || [...this.synced.keys()].some((id) => !ids.has(id));
  }

  async send() {
    const { board } = this;
    board.els = withOrder(board.els);
    const background = board.background;
    const present = new Set(board.els.map((el) => el.id));
    const updates = {};
    const sent = [];
    await Promise.all(board.els.map(async (el) => {
      if (this.synced.get(el.id) === el) return;
      if (!this.sendable(el)) {
        if (el.src && !this.warned) { this.warned = true; board.notify("One picture is too big to share, so only you can see it."); }
        return;
      }
      const { src, ...raw } = el;
      if (src) {
        raw.picture = this.hashes.get(src);
        if (!raw.picture) {
          raw.picture = toBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(src))));
          updates[`files/${raw.picture}`] = await seal(this.key, src);
          this.pictures.set(raw.picture, src);
          this.hashes.set(src, raw.picture);
        }
      }
      sent.push([el, await seal(this.key, raw)]);
    }));
    const sealedBackground = background !== this.background && (await seal(this.key, background));
    if (this.closed) return;
    // Nothing below waits, so what's recorded always matches what's written.
    for (const [el, sealed] of sent) {
      updates[`els/${el.id}`] = sealed;
      this.latest.set(`els/${el.id}`, sealed);
      this.synced.set(el.id, el);
    }
    for (const id of [...this.synced.keys()]) {
      if (present.has(id)) continue;
      updates[`els/${id}`] = null;
      this.latest.set(`els/${id}`, null);
      this.synced.delete(id);
    }
    if (sealedBackground) {
      updates.background = sealedBackground;
      this.latest.set("background", sealedBackground);
      this.background = background;
    }
    if (!Object.keys(updates).length) return;
    this.unsent++;
    this.db.update(this.root, updates).then(
      () => this.unsent--,
      () => {
        this.unsent--;
        if (!this.closed) board.notify("Some of your changes couldn't be saved to the room.");
      },
    );
  }

  /** Tell the others where our pointer is and what we've selected. */
  moved() {
    if (this.closed || this.moveTimer) return;
    this.moveTimer = setTimeout(() => {
      this.moveTimer = null;
      this.sayWhere();
    }, MOVE_EVERY);
  }

  async sayWhere() {
    if (this.closed || !this.online) return;
    const { board } = this;
    const [x, y] = board.toCanvas(...board.pointer).map((v) => Math.round(v * 10) / 10);
    const sealed = await seal(this.key, { name: board.prefs.name, ...(board.pointed && { x, y }), sel: [...board.sel].slice(0, 50) });
    if (!this.closed) this.db.set(this.at(`people/${this.me}`), sealed).catch(() => {});
  }

  lost() {
    if (!this.closed) this.board.notify("The room stopped answering. Save your drawing to a file to be safe.");
  }

  async close() {
    if (this.closed) return;
    clearTimeout(this.sendTimer);
    clearTimeout(this.moveTimer);
    clearTimeout(this.offlineTimer);
    if (this.offs.length && this.dirty()) await this.send().catch(() => {});
    this.closed = true;
    for (const off of this.offs) off();
    if (this.offs.length) await within(this.db.remove(this.at(`people/${this.me}`)), 2000).catch(() => {});
    await this.drop?.().catch(() => {});
  }
}
