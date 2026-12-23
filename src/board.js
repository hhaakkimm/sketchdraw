// Board state and pointer/keyboard behaviour. The interface subscribes and calls methods.
import rough from "roughjs";
import * as S from "./scene.js";
import { Room, randomCode } from "./room.js";
import { loadPicture, readDrawing, toPng, writeDrawing } from "./files.js";

const STORE = "sketchboard";
const HANDLE = 8;
const GRID = 20;
export const isMac = /Mac|iP(hone|ad)/.test(navigator.platform);
const SHAPE_TOOLS = ["rectangle", "diamond", "ellipse", "note", "frame", "embed"];

export const DEFAULT_STYLE = {
  strokeColor: "#1e1e1e", backgroundColor: "transparent", noteColor: "#ffdf6b", fillStyle: "solid", strokeWidth: 2,
  strokeStyle: "solid", roughness: 1, round: true, opacity: 100, fontFamily: "hand", fontSize: 20, textAlign: "left",
  arrowType: "round", startArrowhead: null, endArrowhead: "arrow", pressure: "constant",
};

const DEFAULT_PREFS = { overlap: false, mouse: false, snap: false, grid: false, stats: false, binding: true, hints: true, minimap: false, theme: "light", lang: "en" };

const read = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(`${STORE}-${key}`)) ?? fallback;
  } catch {
    return fallback;
  }
};

const OWN_ROOM = `${STORE}-own-room`;

/** What one edit did: element id -> [before, after]. Undoing it leaves other people's work alone. */
export function changesBetween(before, after) {
  const step = new Map();
  if (before === after) return step;
  const old = new Map(before.map((el) => [el.id, el]));
  for (const el of after) {
    if (old.get(el.id) !== el) step.set(el.id, [old.get(el.id), el]);
    old.delete(el.id);
  }
  for (const [id, el] of old) step.set(id, [el, undefined]);
  return step;
}

/** Undo (to = 0) or redo (to = 1) one edit on a drawing that may have changed since. */
export function travel(els, step, to) {
  const now = new Map(els.map((el) => [el.id, el]));
  for (const [id, pair] of step) {
    const [want, was, current] = [pair[to], pair[1 - to], now.get(id)];
    if (!want) now.delete(id);
    else if (!was || current === was) now.set(id, want);
    else if (current) {
      // Someone else edited it too: take back only what this edit changed.
      const next = { ...current };
      for (const k of Object.keys({ ...want, ...was })) if (want[k] !== was[k]) next[k] = want[k];
      now.set(id, next);
    } // otherwise someone removed it, so it stays removed
  }
  return [...now.values()].sort(S.byOrder);
}

export class Board {
  els = [];
  saved = this.els;
  undoStack = [];
  redoStack = [];
  sel = new Set();
  tool = "selection";
  toolLock = false;
  view = { x: 0, y: 0, zoom: 1 };
  style = { ...DEFAULT_STYLE, ...read("style", {}) };
  prefs = { ...DEFAULT_PREFS, ...read("prefs", {}) };
  background = "#ffffff";
  library = [];
  zen = false;
  viewMode = false;
  editing = null; // {id, field, fresh}
  drag = null;
  pointers = new Map();
  trails = [];
  erasing = new Set();
  guides = [];
  pointer = [0, 0];
  size = { width: innerWidth, height: innerHeight };
  toast = null;
  dialog = null;
  version = 0;
  listeners = new Set();

  constructor() {
    const saved = this.readSaved();
    this.els = this.saved = S.withOrder(saved.elements);
    this.background = saved.background;
    try {
      this.library = read("library", []).map((items) => readDrawing({ elements: items }).elements).filter((i) => i.length);
    } catch {
      this.library = [];
    }
  }

  readSaved() {
    try {
      return readDrawing(read("drawing", { elements: [] }));
    } catch {
      return { elements: [], background: "#ffffff" }; // a damaged save shouldn't stop the app from opening
    }
  }

  subscribe = (fn) => (this.listeners.add(fn), () => this.listeners.delete(fn));
  snapshot = () => this.version;

  emit() {
    this.version++;
    for (const fn of this.listeners) fn();
    this.requestPaint();
    this.room?.changed();
  }

  store(key, value) {
    try {
      localStorage.setItem(`${STORE}-${key}`, typeof value === "string" ? value : JSON.stringify(value));
      return true;
    } catch {
      this.notify("Your browser's storage is full. Save your drawing to a file.");
      return false;
    }
  }

  set(patch) {
    Object.assign(this, patch);
    this.emit();
  }

  setPref(patch) {
    this.prefs = { ...this.prefs, ...patch };
    this.store("prefs", this.prefs);
    if (patch.theme) localStorage.setItem("sketchboard-theme", patch.theme);
    this.emit();
  }

  notify(message) {
    clearTimeout(this.toastTimer);
    this.toast = message;
    this.toastTimer = setTimeout(() => this.set({ toast: null }), 5000);
    this.emit();
  }

  get dark() {
    const t = this.prefs.theme;
    return t === "dark" || (t === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  }

  // -------------------------------------------------------------- history

  commit(els = this.els) {
    els = S.withOrder(S.rebind(els));
    const step = changesBetween(this.saved, els);
    if (step.size) {
      this.undoStack.push(step);
      if (this.undoStack.length > 200) this.undoStack.shift();
      this.redoStack = [];
    }
    this.adopt(els);
  }

  adopt(els) {
    this.els = this.saved = els;
    const ids = new Set(els.map((el) => el.id));
    this.sel = new Set([...this.sel].filter((id) => ids.has(id)));
    this.persist();
    this.emit();
  }

  persist() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.persistNow(), 300);
  }

  persistNow = () => {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    // Someone else's room never replaces the drawing kept in this browser.
    if (!this.guest) this.store("drawing", writeDrawing(this.saved, this.background));
  };

  undo() {
    if (!this.undoStack.length) return;
    const step = this.undoStack.pop();
    this.redoStack.push(step);
    this.adopt(travel(this.saved, step, 0));
  }

  redo() {
    if (!this.redoStack.length) return;
    const step = this.redoStack.pop();
    this.undoStack.push(step);
    this.adopt(travel(this.saved, step, 1));
  }

  // -------------------------------------------------------------- live rooms

  /** Create a room from this drawing, or join the one a link points to. */
  async enterRoom(target) {
    const create = !target;
    await this.leaveRoom();
    const room = new Room(this, target || { id: randomCode(), code: randomCode() });
    this.set({ joining: true });
    try {
      if (!this.prefs.name) this.setPref({ name: `Guest ${100 + Math.floor(Math.random() * 900)}` });
      const start = await room.open(create);
      this.endEdit();
      this.finishLine();
      this.drag = null;
      if (create) sessionStorage.setItem(OWN_ROOM, room.id);
      else {
        this.persistNow();
        this.guest = sessionStorage.getItem(OWN_ROOM) !== room.id;
        this.replace(start);
        this.zoomToFit();
      }
      this.undoStack = [];
      this.redoStack = [];
      this.room = room;
      history.replaceState(null, "", room.link);
      room.begin(create);
    } catch (error) {
      room.close();
      throw error;
    } finally {
      this.set({ joining: false });
    }
  }

  /** Leave. A guest gets their own drawing back; whoever started the room keeps the shared one. */
  async leaveRoom() {
    const { room, guest } = this;
    if (!room) return;
    this.room = null;
    this.guest = false;
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    sessionStorage.removeItem(OWN_ROOM);
    history.replaceState(null, "", location.pathname + location.search);
    const closing = room.close();
    if (guest) this.replace(this.readSaved());
    else this.persistNow();
    this.undoStack = [];
    this.redoStack = [];
    this.emit();
    await closing;
  }

  /** Show another drawing without it counting as an edit. */
  replace({ elements, background }) {
    this.background = background;
    this.sel = new Set();
    this.editing = null;
    this.els = this.saved = S.withOrder([...elements].sort(S.byOrder));
    this.emit();
  }

  /** Someone else changed (or, when `el` is null, removed) an element. */
  receive(id, el) {
    const merge = (els) => {
      const at = els.findIndex((o) => o.id === id);
      if (!el) return at < 0 ? els : els.filter((o) => o.id !== id);
      return (at < 0 ? [...els, el] : els.with(at, el)).sort(S.byOrder);
    };
    // Leave alone what's being dragged or typed right now; it wins when it's let go.
    const find = (els) => els.find((o) => o.id === id);
    const busy = find(this.els) !== find(this.saved);
    const same = this.els === this.saved;
    this.saved = merge(this.saved);
    if (this.drag?.before) this.drag.before = merge(this.drag.before);
    if (same) this.els = this.saved;
    else if (!busy) this.els = merge(this.els);
    if (!el && !busy) {
      this.sel = new Set([...this.sel].filter((o) => o !== id));
      if (this.editing?.id === id) this.editing = null;
    }
    this.persist();
    this.emit();
  }

  load({ elements, background }) {
    this.background = background;
    this.sel = new Set();
    this.commit(elements);
    if (elements.length) this.zoomToFit();
  }

  reset() {
    this.sel = new Set();
    this.background = "#ffffff";
    this.commit([]);
    this.resetZoom();
  }

  // -------------------------------------------------------------- selection helpers

  get selected() {
    return this.els.filter((el) => this.sel.has(el.id));
  }

  withGroup(el) {
    return el.groupId ? this.els.filter((e) => e.groupId === el.groupId).map((e) => e.id) : [el.id];
  }

  select(els) {
    this.sel = new Set(els.flatMap((el) => this.withGroup(el)));
  }

  topHit(x, y, locked = false) {
    const tolerance = 6 / this.view.zoom;
    return this.els.findLast((el) => (locked || !el.locked) && S.hit(el, x, y, tolerance));
  }

  update(ids, change) {
    const set = ids instanceof Set ? ids : new Set(ids);
    return this.els.map((el) => (set.has(el.id) ? { ...el, ...(typeof change === "function" ? change(el) : change) } : el));
  }

  /** Change the current style and whatever is selected. */
  setStyle(patch, final = true) {
    this.style = { ...this.style, ...patch };
    this.store("style", this.style);
    if (!this.sel.size) return this.emit();
    this.els = this.update(this.sel, (el) => {
      const p = { ...patch };
      if ("noteColor" in p) { if (el.type === "note") p.backgroundColor = p.noteColor; delete p.noteColor; }
      else if ("backgroundColor" in p && el.type === "note") p.backgroundColor = p.backgroundColor === "transparent" ? el.backgroundColor : p.backgroundColor;
      const next = { ...el, ...p };
      return el.type === "text" ? { ...p, ...S.measureText(el.text, next) } : p;
    });
    if (final) this.commit();
    else this.emit();
  }

  remove(ids = this.sel) {
    const gone = new Set(ids);
    this.sel = new Set();
    this.commit(this.els.filter((el) => !gone.has(el.id)));
  }

  /** Copies with fresh ids; links between copied elements are kept. */
  clone(els, dx, dy) {
    const ids = new Map(els.map((el) => [el.id, S.uid()]));
    const groups = new Map();
    const groupOf = (g) => g && (groups.get(g) || groups.set(g, S.uid()).get(g));
    return els.map((el) => ({
      ...el, id: ids.get(el.id), z: undefined, x: el.x + dx, y: el.y + dy, seed: S.newSeed(), locked: false, groupId: groupOf(el.groupId),
      ...(el.type === "arrow" && { startBinding: ids.get(el.startBinding) || null, endBinding: ids.get(el.endBinding) || null }),
    }));
  }

  insert(els) {
    this.sel = new Set(els.map((el) => el.id));
    this.tool = "selection";
    this.commit([...this.els, ...els]);
  }

  /** Insert copies centred on a canvas point (the middle of the screen by default). */
  insertAt(els, [x, y] = this.toCanvas(this.size.width / 2, this.size.height / 2)) {
    const b = S.bounds(els);
    this.insert(this.clone(els, x - (b.x1 + b.x2) / 2, y - (b.y1 + b.y2) / 2));
  }

  duplicate() {
    if (this.sel.size) this.insert(this.clone(this.selected, 10, 10));
  }

  group() {
    const id = S.uid();
    if (this.sel.size > 1) this.commit(this.update(this.sel, { groupId: id }));
  }

  ungroup() {
    this.commit(this.update(this.sel, { groupId: null }));
  }

  toggleLock() {
    const lock = !this.selected.every((el) => el.locked);
    this.commit(this.update(this.sel, { locked: lock }));
  }

  reorder(where) {
    const picked = this.selected;
    const rest = this.els.filter((el) => !this.sel.has(el.id));
    if (!picked.length) return;
    if (where === "front") return this.commit([...rest, ...picked]);
    if (where === "back") return this.commit([...picked, ...rest]);
    const els = [...this.els];
    const step = where === "forward" ? 1 : -1;
    const order = [...els.keys()].filter((i) => this.sel.has(els[i].id));
    if (step > 0) order.reverse();
    for (const i of order) {
      const j = i + step;
      if (els[j] && !this.sel.has(els[j].id)) [els[i], els[j]] = [els[j], els[i]];
    }
    this.commit(els);
  }

  flip(axis) {
    if (!this.sel.size) return;
    const b = S.bounds(this.selected);
    const to = axis === "h" ? { ...b, x1: b.x2, x2: b.x1 } : { ...b, y1: b.y2, y2: b.y1 };
    this.commit(this.update(this.sel, (el) => {
      const next = S.rescale(el, b, to);
      return { ...next, fontSize: el.fontSize, angle: -(el.angle || 0) };
    }));
  }

  align(side) {
    if (this.sel.size < 2) return;
    const all = S.bounds(this.selected);
    this.commit(this.update(this.sel, (el) => {
      const b = S.bounds([el]);
      if (side === "left") return { x: el.x + all.x1 - b.x1 };
      if (side === "right") return { x: el.x + all.x2 - b.x2 };
      if (side === "top") return { y: el.y + all.y1 - b.y1 };
      return { y: el.y + all.y2 - b.y2 };
    }));
  }

  /** Add a connected copy of the selected shape beside it. */
  growFlowchart(dx, dy) {
    const [from] = this.selected;
    if (this.sel.size !== 1 || !["rectangle", "diamond", "ellipse", "note"].includes(from.type)) return;
    let node = { ...from, id: S.uid(), z: undefined, seed: S.newSeed(), label: "", groupId: null, x: from.x + dx * (from.width + 100), y: from.y + dy * (from.height + 100) };
    const taken = (n) => this.els.some((el) => !el.points && el.x < n.x + n.width && el.x + el.width > n.x && el.y < n.y + n.height && el.y + el.height > n.y);
    for (let i = 0; i < 50 && taken(node); i++) node = { ...node, x: node.x + Math.abs(dy) * (from.width + 30), y: node.y + Math.abs(dx) * (from.height + 30) };
    const arrow = { ...S.withPoints(this.make("arrow", 0, 0), [S.center(from), S.center(node)]), startBinding: from.id, endBinding: node.id };
    this.insert([node, arrow]);
    this.sel = new Set([node.id]);
    this.emit();
  }

  addToLibrary() {
    if (!this.sel.size) return;
    const b = S.bounds(this.selected);
    this.library = [...this.library, this.clone(this.selected, -b.x1, -b.y1)];
    this.store("library", this.library);
    this.notify("Added to library");
  }

  removeFromLibrary(index) {
    this.library = this.library.filter((_, i) => i !== index);
    this.store("library", this.library);
    this.emit();
  }

  // -------------------------------------------------------------- clipboard

  copyText() {
    return this.sel.size ? JSON.stringify({ type: `${STORE}/clipboard`, elements: this.selected }) : null;
  }

  async copy() {
    const data = this.copyText();
    if (!data) return;
    this.clipboard = data;
    try {
      await navigator.clipboard.writeText(data);
    } catch {
      // The in-app copy above still works without clipboard permission.
    }
  }

  async paste() {
    let data = this.clipboard;
    try {
      data = (await navigator.clipboard.readText()) || data;
    } catch {
      // Same fallback as copy.
    }
    if (data) this.pasteText(data, this.toCanvas(...this.pointer));
  }

  pasteText(data, at = this.toCanvas(...this.pointer)) {
    try {
      const { elements } = readDrawing(JSON.parse(data));
      if (elements.length) return this.insertAt(elements, at);
    } catch {
      // Not a drawing: paste it as plain text.
    }
    const value = data.replace(/\r\n?/g, "\n").slice(0, 50000).trimEnd();
    if (!value) return;
    const el = { ...this.make("text", 0, 0), text: value };
    this.insertAt([{ ...el, ...S.measureText(value, el) }], at);
  }

  async copyPng() {
    const els = this.sel.size ? this.selected : this.els;
    if (!els.length) return;
    try {
      const png = toPng(els, { scale: 2, background: this.background, dark: this.dark });
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      this.notify("Copied to clipboard as PNG");
    } catch {
      this.notify("Your browser didn't allow copying the picture. Use Export image instead.");
    }
  }

  copyStyles() {
    const [el] = this.selected;
    if (!el) return;
    this.styles = Object.fromEntries(Object.keys(DEFAULT_STYLE).filter((k) => k in el).map((k) => [k, el[k]]));
    this.notify("Copied styles");
  }

  pasteStyles() {
    if (this.styles) this.setStyle(this.styles);
  }

  async addPicture(file, at) {
    try {
      const { src, width, height } = await loadPicture(file);
      const k = Math.min(1, (this.size.height * 0.5) / this.view.zoom / height, (this.size.width * 0.7) / this.view.zoom / width);
      this.insertAt([{ ...this.make("image", 0, 0), src, width: width * k, height: height * k }], at);
    } catch {
      this.notify("Couldn't open that picture.");
    }
  }

  // -------------------------------------------------------------- view

  toCanvas(sx, sy) {
    return [sx / this.view.zoom - this.view.x, sy / this.view.zoom - this.view.y];
  }

  zoomTo(zoom, sx = this.size.width / 2, sy = this.size.height / 2) {
    zoom = Math.min(30, Math.max(0.1, zoom));
    const [x, y] = this.toCanvas(sx, sy);
    this.set({ view: { x: sx / zoom - x, y: sy / zoom - y, zoom } });
  }

  zoomIn = () => this.zoomTo(Math.round((this.view.zoom + 0.1) * 10) / 10);
  zoomOut = () => this.zoomTo(Math.round((this.view.zoom - 0.1) * 10) / 10);
  resetZoom = () => this.zoomTo(1);

  zoomToFit(els = this.els, max = 1) {
    if (!els.length) return this.set({ view: { x: 0, y: 0, zoom: 1 } });
    const b = S.bounds(els);
    const { width, height } = this.size;
    const zoom = Math.max(0.1, Math.min(max, (width * 0.8) / (b.x2 - b.x1 || 1), (height * 0.7) / (b.y2 - b.y1 || 1)));
    this.set({ view: { zoom, x: width / 2 / zoom - (b.x1 + b.x2) / 2, y: height / 2 / zoom - (b.y1 + b.y2) / 2 } });
  }

  resize(width, height) {
    this.set({ size: { width, height } });
  }

  // -------------------------------------------------------------- tools

  setTool(tool) {
    this.finishLine();
    if (tool === "bucket" && this.style.backgroundColor === "transparent") this.style = { ...this.style, backgroundColor: "#ffec99" };
    if (tool !== "selection" && tool !== "hand") this.sel = new Set();
    this.tool = tool;
    this.emit();
    this.updateCursor();
  }

  make(type, x, y) {
    const { noteColor, startArrowhead, endArrowhead, arrowType, pressure, ...style } = this.style;
    const el = { id: S.uid(), type, x, y, width: 0, height: 0, angle: 0, seed: S.newSeed(), locked: false, groupId: null, label: "", ...style };
    if (type === "note") Object.assign(el, { backgroundColor: noteColor, strokeStyle: "solid" });
    if (type === "text") Object.assign(el, { backgroundColor: "transparent", text: "" });
    if (type === "arrow") Object.assign(el, { backgroundColor: "transparent", startArrowhead, endArrowhead, arrowType, startBinding: null, endBinding: null });
    if (type === "freedraw") el.pressure = pressure;
    return el;
  }

  snapPoint(x, y) {
    return this.prefs.grid ? [Math.round(x / GRID) * GRID, Math.round(y / GRID) * GRID] : [x, y];
  }

  // -------------------------------------------------------------- handles around the selection

  /** The selection's frame: one element keeps its own rotation, several share an upright box. */
  selectionBox() {
    const els = this.selected;
    if (!els.length) return null;
    return els.length === 1 ? { ...S.box(els[0]), angle: els[0].angle || 0 } : { ...S.bounds(els), angle: 0 };
  }

  handles() {
    const b = this.selectionBox();
    const els = this.selected;
    if (!b || this.viewMode || els.some((el) => el.locked)) return [];
    if (els.length === 1 && S.isLinear(els[0])) {
      const [cx, cy] = S.center(els[0]);
      return els[0].points.map(([x, y], i) => ({ kind: "point", i, at: S.rotate(x + els[0].x, y + els[0].y, cx, cy, els[0].angle) }));
    }
    const z = this.view.zoom;
    const pad = 4 / z + HANDLE / 2 / z;
    const [cx, cy] = [(b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2];
    const at = (x, y) => S.rotate(x, y, cx, cy, b.angle);
    const out = [];
    for (const [hx, hy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) out.push({ kind: "resize", hx, hy, at: at(hx < 0 ? b.x1 - pad : b.x2 + pad, hy < 0 ? b.y1 - pad : b.y2 + pad) });
    if (!els.some((el) => el.type === "frame")) out.push({ kind: "rotate", at: at(cx, b.y1 - pad - 16 / z) });
    return out;
  }

  handleAt(x, y) {
    const z = this.view.zoom;
    const reach = (this.touch ? 16 : 9) / z;
    const near = this.handles().find((h) => Math.hypot(h.at[0] - x, h.at[1] - y) <= reach);
    if (near) return near;
    // The sides of the box resize too, without a visible handle.
    const b = this.selectionBox();
    const els = this.selected;
    if (!b || this.viewMode || els.some((el) => el.locked) || (els.length === 1 && (S.isLinear(els[0]) || els[0].type === "text"))) return null;
    const [px, py] = S.rotate(x, y, (b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2, -b.angle);
    const pad = 4 / z;
    const slack = 4 / z;
    const inX = px > b.x1 && px < b.x2;
    const inY = py > b.y1 && py < b.y2;
    if (inY && Math.abs(px - b.x1 + pad) < slack) return { kind: "resize", hx: -1, hy: 0 };
    if (inY && Math.abs(px - b.x2 - pad) < slack) return { kind: "resize", hx: 1, hy: 0 };
    if (inX && Math.abs(py - b.y1 + pad) < slack) return { kind: "resize", hx: 0, hy: -1 };
    if (inX && Math.abs(py - b.y2 - pad) < slack) return { kind: "resize", hx: 0, hy: 1 };
    return null;
  }

  updateCursor(x, y) {
    if (!this.canvas) return;
    let cursor = "crosshair";
    if (this.drag?.kind === "pan") cursor = "grabbing";
    else if (this.tool === "hand" || this.space || this.viewMode) cursor = "grab";
    else if (this.tool === "text") cursor = "text";
    else if (this.tool === "eraser") cursor = `url('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><circle cx="10" cy="10" r="5" fill="white" stroke="black"/></svg>') 10 10, auto`;
    else if (this.tool === "selection") {
      cursor = "default";
      if (x != null) {
        const h = this.handleAt(x, y);
        if (h?.kind === "resize") {
          const angle = Math.atan2(h.hy, h.hx) + (this.selectionBox().angle || 0);
          cursor = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"][((Math.round(angle / (Math.PI / 4)) % 4) + 4) % 4];
        } else if (h?.kind === "rotate") cursor = "grab";
        else if (h?.kind === "point") cursor = "pointer";
        else if (this.topHit(x, y)) cursor = "move";
      }
    }
    this.canvas.style.cursor = cursor;
  }

  // -------------------------------------------------------------- pointer

  position(e) {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  down = (e) => {
    const [sx, sy] = this.position(e);
    this.touch = e.pointerType === "touch";
    this.pointer = [sx, sy];
    this.pointers.set(e.pointerId, [sx, sy]);
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Scripted pointers can't be captured; dragging still works over the canvas.
    }
    if (this.pointers.size === 2) return this.startPinch();
    if (this.pointers.size > 2) return;
    let [x, y] = this.toCanvas(sx, sy);
    if (e.button === 1 || this.space || (e.button === 0 && (this.tool === "hand" || this.viewMode))) {
      this.drag = { kind: "pan", sx, sy, view: this.view };
      return this.updateCursor();
    }
    if (e.button !== 0) return;
    const start = { x, y, sx, sy, before: this.els, moved: false };
    [x, y] = this.snapPoint(x, y);
    switch (this.tool) {
      case "selection": return this.downSelect(e, start);
      case "lasso": this.drag = { ...start, kind: "lasso", points: [[start.x, start.y]], add: e.shiftKey }; break;
      case "eraser": this.drag = { ...start, kind: "erase" }; this.eraseAlong(start.x, start.y, start.x, start.y); break;
      case "laser": this.trails.push({ points: [[start.x, start.y, performance.now()]] }); this.drag = { ...start, kind: "laser" }; break;
      case "bucket": {
        const el = this.topHit(start.x, start.y) || this.els.findLast((o) => !o.points && o.type !== "frame" && !o.locked && S.insidePolygon(start.x, start.y, S.outline(o)));
        if (el) this.commit(this.update([el.id], { backgroundColor: this.style.backgroundColor }));
        return;
      }
      case "text": {
        const el = this.topHit(start.x, start.y);
        e.preventDefault();
        if (el?.type === "text") return this.edit(el);
        return this.newText(x, y - (this.style.fontSize * 1.25) / 2);
      }
      case "freedraw":
      case "autoshape": {
        const pressure = e.pointerType === "pen" ? e.pressure : 0.5;
        const el = { ...this.make("freedraw", start.x, start.y), points: [[0, 0, pressure]] };
        this.els = [...this.els, el];
        this.drag = { ...start, kind: "ink", id: el.id, pen: e.pointerType === "pen" };
        break;
      }
      case "arrow":
      case "line": return this.downLine(start, x, y);
      default:
        if (SHAPE_TOOLS.includes(this.tool)) {
          const el = this.make(this.tool, x, y);
          this.els = [...this.els, el];
          this.drag = { ...start, x, y, kind: "shape", id: el.id };
        }
    }
    this.emit();
  };

  downSelect(e, start) {
    const { x, y } = start;
    const handle = this.handleAt(x, y);
    if (handle) {
      const originals = new Map(this.selected.map((el) => [el.id, el]));
      this.drag = { ...start, kind: handle.kind, handle, originals, box: this.selectionBox() };
      return;
    }
    const el = this.topHit(x, y);
    const b = this.sel.size > 1 && this.selectionBox();
    if (el || (b && !e.shiftKey && x > b.x1 && x < b.x2 && y > b.y1 && y < b.y2)) {
      if (el && e.shiftKey) {
        const ids = this.withGroup(el);
        const add = !this.sel.has(el.id);
        for (const id of ids) add ? this.sel.add(id) : this.sel.delete(id);
        this.sel = new Set(this.sel);
      } else if (el && !this.sel.has(el.id)) this.select([el]);
      this.drag = { ...start, kind: "move", clicked: el, copy: e.altKey };
    } else {
      if (!e.shiftKey) this.sel = new Set();
      this.drag = { ...start, kind: "marquee", keep: new Set(this.sel) };
    }
    this.emit();
  }

  downLine(start, x, y) {
    if (this.lineId) {
      // Adding another corner to a click-by-click line.
      const el = this.els.find((o) => o.id === this.lineId);
      const n = el.points.length;
      const [px, py] = el.points[n - 2];
      const [lx, ly] = [x - el.x, y - el.y];
      if (Math.hypot(lx - px, ly - py) < 8 / this.view.zoom) return this.finishLine();
      const closing = this.tool === "line" && n > 3 && Math.hypot(lx, ly) < 10 / this.view.zoom;
      const pts = [...el.points.slice(0, -1), closing ? [0, 0] : [lx, ly], closing ? [0, 0] : [lx, ly]].map(([a, b]) => [a + el.x, b + el.y]);
      this.els = this.els.map((o) => (o.id === el.id ? S.withPoints(o, pts) : o));
      this.emit();
      return closing ? this.finishLine() : undefined;
    }
    let el = { ...this.make(this.tool, x, y), points: [[0, 0], [0, 0]] };
    if (this.tool === "arrow" && this.prefs.binding) el = { ...el, startBinding: S.bindTarget(this.els, x, y)?.id || null };
    this.els = [...this.els, el];
    this.drag = { ...start, kind: "line", id: el.id };
    this.emit();
  }

  /** End a click-by-click line, dropping the corner still following the pointer. */
  finishLine() {
    if (!this.lineId) return;
    const id = this.lineId;
    this.lineId = null;
    const el = this.els.find((o) => o.id === id);
    if (!el) return;
    const points = el.points.slice(0, -1);
    if (points.length < 2) this.els = this.els.filter((o) => o.id !== id);
    else this.els = this.els.map((o) => (o.id === id ? S.withPoints(o, points.map(([a, b]) => [a + o.x, b + o.y])) : o));
    this.finishTool([id]);
    this.commit();
  }

  finishTool(ids) {
    if (this.toolLock) return;
    this.tool = "selection";
    this.sel = new Set(ids);
    this.updateCursor();
  }

  move = (e) => {
    const [sx, sy] = this.position(e);
    this.pointer = [sx, sy];
    this.pointed = true;
    this.room?.moved();
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, [sx, sy]);
    if (this.pinch) return this.movePinch();
    const d = this.drag;
    const [x, y] = this.toCanvas(sx, sy);
    if (this.lineId && !d) {
      const [px, py] = this.snapPoint(x, y);
      this.els = this.els.map((el) => {
        if (el.id !== this.lineId) return el;
        const pts = el.points.map(([a, b]) => [a + el.x, b + el.y]);
        pts[pts.length - 1] = e.shiftKey ? this.straighten(pts[pts.length - 2], px, py) : [px, py];
        return S.withPoints(el, pts);
      });
      return this.emit();
    }
    if (!d) return this.updateCursor(x, y);
    if (!d.moved && Math.hypot(sx - d.sx, sy - d.sy) < 3) return;
    d.moved = true;
    this[`drag_${d.kind}`](d, x, y, e, sx, sy);
    this.emit();
  };

  straighten([ax, ay], x, y) {
    const angle = Math.round(Math.atan2(y - ay, x - ax) / (Math.PI / 12)) * (Math.PI / 12);
    const len = Math.hypot(x - ax, y - ay);
    return [ax + Math.cos(angle) * len, ay + Math.sin(angle) * len];
  }

  drag_pan(d, x, y, e, sx, sy) {
    this.view = { ...d.view, x: d.view.x + (sx - d.sx) / d.view.zoom, y: d.view.y + (sy - d.sy) / d.view.zoom };
  }

  drag_marquee(d, x, y) {
    const b = { x1: Math.min(d.x, x), y1: Math.min(d.y, y), x2: Math.max(d.x, x), y2: Math.max(d.y, y) };
    d.box = b;
    const corners = [[b.x1, b.y1], [b.x2, b.y1], [b.x2, b.y2], [b.x1, b.y2]];
    this.select(this.pickWithin(corners, this.prefs.overlap));
    for (const id of d.keep) this.sel.add(id);
  }

  /** Elements wholly inside a polygon, or merely touching it. */
  pickWithin(poly, touching) {
    return this.els.filter((el) => {
      if (el.locked) return false;
      const pts = S.outline(el);
      const within = (p) => S.insidePolygon(p[0], p[1], poly);
      if (pts.every(within)) return true;
      if (!touching) return false;
      const b = S.extent(poly);
      const steps = pts.flatMap((p, i) => {
        const q = pts[(i + 1) % pts.length];
        return i === pts.length - 1 && !S.isClosed(el) ? [p] : Array.from({ length: 12 }, (_, k) => [p[0] + ((q[0] - p[0]) * k) / 12, p[1] + ((q[1] - p[1]) * k) / 12]);
      });
      return steps.some(within) || (S.isClosed(el) && el.type !== "frame" && S.hit(el, (b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2, 0));
    });
  }

  drag_lasso(d, x, y) {
    d.points.push([x, y]);
    this.select(this.pickWithin(d.points, this.prefs.overlap));
  }

  drag_move(d, x, y, e) {
    if (!d.originals) {
      if (d.copy) {
        const copies = this.clone(this.selected, 0, 0);
        this.els = [...this.els, ...copies];
        this.sel = new Set(copies.map((el) => el.id));
      }
      const ids = new Set(this.sel);
      for (const f of this.selected.filter((el) => el.type === "frame")) {
        const area = S.outline(f);
        for (const el of this.els) if (S.outline(el).every((p) => S.insidePolygon(p[0], p[1], area))) ids.add(el.id);
      }
      d.originals = new Map(this.els.filter((el) => ids.has(el.id) && !el.locked).map((el) => [el.id, el]));
      if (!d.originals.size) return;
      d.bounds = S.bounds([...d.originals.values()]);
    }
    if (!d.originals.size) return;
    let dx = x - d.x;
    let dy = y - d.y;
    if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
    if (this.prefs.grid) {
      const [gx, gy] = this.snapPoint(d.bounds.x1 + dx, d.bounds.y1 + dy);
      dx = gx - d.bounds.x1;
      dy = gy - d.bounds.y1;
    } else if (this.prefs.snap !== (e.metaKey || e.ctrlKey)) [dx, dy] = this.snapToObjects(d, dx, dy);
    // An arrow dragged on its own lets go of shapes that aren't moving with it.
    const keep = (id) => (d.originals.has(id) ? id : null);
    this.els = S.rebind(this.els.map((el) => {
      const o = d.originals.get(el.id);
      if (!o) return el;
      return { ...o, x: o.x + dx, y: o.y + dy, ...(o.type === "arrow" && { startBinding: keep(o.startBinding), endBinding: keep(o.endBinding) }) };
    }));
  }

  snapToObjects(d, dx, dy) {
    const reach = 8 / this.view.zoom;
    const b = d.bounds;
    this.guides = [];
    const best = { x: null, y: null };
    for (const el of this.els) {
      if (d.originals.has(el.id) || el.points) continue;
      const o = S.bounds([el]);
      for (const [axis, delta] of [["x", dx], ["y", dy]]) {
        const lines = (r) => [r[axis + 1], (r[axis + 1] + r[axis + 2]) / 2, r[axis + 2]];
        for (const mine of lines(b)) for (const theirs of lines(o)) {
          const off = theirs - mine - delta;
          if (Math.abs(off) < reach && (!best[axis] || Math.abs(off) < Math.abs(best[axis].off))) best[axis] = { off, at: theirs };
        }
      }
    }
    if (best.x) { dx += best.x.off; this.guides.push(["x", best.x.at]); }
    if (best.y) { dy += best.y.off; this.guides.push(["y", best.y.at]); }
    return [dx, dy];
  }

  drag_shape(d, x, y, e) {
    [x, y] = this.snapPoint(x, y);
    let w = x - d.x;
    let h = y - d.y;
    if (e.shiftKey) {
      const side = Math.max(Math.abs(w), Math.abs(h));
      w = side * (Math.sign(w) || 1);
      h = side * (Math.sign(h) || 1);
    }
    const [ox, oy] = e.altKey ? [d.x - w, d.y - h] : [d.x, d.y];
    if (e.altKey) { w *= 2; h *= 2; }
    this.els = this.update([d.id], { x: Math.min(ox, ox + w), y: Math.min(oy, oy + h), width: Math.abs(w), height: Math.abs(h) });
  }

  drag_line(d, x, y, e) {
    [x, y] = this.snapPoint(x, y);
    this.els = S.rebind(this.els.map((el) => {
      if (el.id !== d.id) return el;
      const from = el.startBinding ? [d.x, d.y] : [el.x, el.y];
      const end = this.tool === "arrow" && this.prefs.binding ? S.bindTarget(d.before, x, y) : null;
      const pts = [from, e.shiftKey ? this.straighten(from, x, y) : [x, y]];
      return { ...S.withPoints(el, pts), ...(el.type === "arrow" && { endBinding: end && end.id !== el.startBinding ? end.id : null }) };
    }));
  }

  drag_ink(d, x, y, e) {
    const events = e.getCoalescedEvents?.() || [];
    const points = (events.length ? events : [e]).map((ev) => {
      const [cx, cy] = this.toCanvas(...this.position(ev));
      return [cx, cy, d.pen ? ev.pressure : 0.5];
    });
    this.els = this.els.map((el) => (el.id === d.id ? S.withPoints(el, [...el.points.map((p) => [p[0] + el.x, p[1] + el.y, p[2]]), ...points]) : el));
  }

  drag_erase(d, x, y) {
    this.eraseAlong(d.lastX ?? d.x, d.lastY ?? d.y, x, y);
    d.lastX = x;
    d.lastY = y;
  }

  eraseAlong(x1, y1, x2, y2) {
    const steps = Math.max(1, Math.ceil((Math.hypot(x2 - x1, y2 - y1) * this.view.zoom) / 5));
    for (let i = 0; i <= steps; i++) {
      const el = this.topHit(x1 + ((x2 - x1) * i) / steps, y1 + ((y2 - y1) * i) / steps);
      if (el) for (const id of this.withGroup(el)) this.erasing.add(id);
    }
    this.erasing = new Set(this.erasing);
  }

  drag_laser(d, x, y) {
    this.trails.at(-1).points.push([x, y, performance.now()]);
  }

  drag_point(d, x, y, e) {
    const [id, original] = [...d.originals][0];
    const n = original.points.length;
    const i = d.handle.i;
    const [cx, cy] = S.center(original);
    // Work in unrotated coordinates; the angle is baked in so the other points stay put.
    const pts = original.points.map(([a, b]) => S.rotate(a + original.x, b + original.y, cx, cy, original.angle));
    let p = this.snapPoint(x, y);
    if (e.shiftKey) p = this.straighten(pts[i ? i - 1 : 1], x, y);
    pts[i] = p;
    const next = { ...S.withPoints(original, pts), angle: 0 };
    if (original.type === "arrow" && this.prefs.binding && (i === 0 || i === n - 1)) {
      const target = S.bindTarget(d.before, x, y, id)?.id || null;
      const other = i === 0 ? original.endBinding : original.startBinding;
      next[i === 0 ? "startBinding" : "endBinding"] = target === other ? null : target;
    }
    this.els = S.rebind(this.els.map((el) => (el.id === id ? next : el)));
  }

  drag_rotate(d, x, y, e) {
    const b = d.box;
    const [cx, cy] = [(b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2];
    let angle = Math.atan2(y - cy, x - cx) + Math.PI / 2;
    if (e.shiftKey) angle = Math.round(angle / (Math.PI / 12)) * (Math.PI / 12);
    const turn = angle - b.angle;
    this.els = S.rebind(this.els.map((el) => {
      const o = d.originals.get(el.id);
      if (!o) return el;
      const [ox, oy] = S.center(o);
      const [nx, ny] = S.rotate(ox, oy, cx, cy, turn);
      return { ...o, x: o.x + nx - ox, y: o.y + ny - oy, angle: ((o.angle || 0) + turn) % (Math.PI * 2) };
    }));
  }

  drag_resize(d, x, y, e) {
    const { hx, hy } = d.handle;
    const b = d.box;
    const [cx, cy] = [(b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2];
    const items = [...d.originals.values()];
    [x, y] = this.snapPoint(x, y);
    const [px, py] = S.rotate(x, y, cx, cy, -b.angle);
    const pad = this.prefs.grid ? 0 : 8 / this.view.zoom;
    const to = { x1: b.x1, y1: b.y1, x2: b.x2, y2: b.y2 };
    if (hx < 0) to.x1 = px + pad;
    if (hx > 0) to.x2 = px - pad;
    if (hy < 0) to.y1 = py + pad;
    if (hy > 0) to.y2 = py - pad;
    const w = b.x2 - b.x1 || 1;
    const h = b.y2 - b.y1 || 1;
    const keepRatio = items.some((el) => el.type === "text") || (items.length > 1 || items[0].type === "image") !== e.shiftKey;
    if (keepRatio && hx && hy) {
      const k = Math.max(Math.abs((to.x2 - to.x1) / w), Math.abs((to.y2 - to.y1) / h));
      const kx = k * (Math.sign(to.x2 - to.x1) || 1);
      const ky = k * (Math.sign(to.y2 - to.y1) || 1);
      if (hx < 0) to.x1 = to.x2 - w * kx; else to.x2 = to.x1 + w * kx;
      if (hy < 0) to.y1 = to.y2 - h * ky; else to.y2 = to.y1 + h * ky;
    }
    if (e.altKey) {
      if (hx < 0) to.x2 = 2 * cx - to.x1; else if (hx > 0) to.x1 = 2 * cx - to.x2;
      if (hy < 0) to.y2 = 2 * cy - to.y1; else if (hy > 0) to.y1 = 2 * cy - to.y2;
    }
    // A rotated element turns around its new middle, so shift it to keep the opposite corner still.
    const mid = [(to.x1 + to.x2) / 2, (to.y1 + to.y2) / 2];
    const turned = S.rotate(...mid, cx, cy, b.angle);
    const shift = [turned[0] - mid[0], turned[1] - mid[1]];
    this.els = S.rebind(this.els.map((el) => {
      const o = d.originals.get(el.id);
      if (!o) return el;
      const next = S.rescale(o, b, to);
      const sized = o.type === "text" ? { ...next, ...S.measureText(o.text, next) } : next;
      return { ...sized, x: sized.x + shift[0], y: sized.y + shift[1] };
    }));
  }

  up = (e) => {
    this.pointers.delete(e.pointerId);
    if (this.pinch) {
      if (!this.pointers.size) this.pinch = null;
      return;
    }
    const d = this.drag;
    this.drag = null;
    this.guides = [];
    if (!d) return;
    const find = () => this.els.find((el) => el.id === d.id);
    switch (d.kind) {
      case "pan":
      case "laser": break;
      case "marquee": break;
      case "lasso":
        if (!d.moved) {
          const el = this.topHit(d.x, d.y);
          this.select(el ? [el] : []);
        }
        this.tool = "selection";
        break;
      case "erase": {
        const ids = this.erasing;
        this.erasing = new Set();
        if (ids.size) this.remove(ids);
        break;
      }
      case "move":
        if (d.moved) this.commit();
        else if (d.clicked && !e.shiftKey && !d.clicked.groupId) this.sel = new Set([d.clicked.id]);
        break;
      case "ink": {
        let el = find();
        if (!d.moved) el = S.withPoints(el, [[el.x, el.y, 0.5], [el.x + 0.1, el.y + 0.1, 0.5]]);
        if (this.tool === "autoshape") {
          const guess = d.moved && S.recognize(el.points.map((p) => [p[0] + el.x, p[1] + el.y]));
          if (guess) {
            const { points, ...rest } = guess;
            const shape = { ...this.make(guess.type, 0, 0), ...rest, id: el.id };
            el = points ? S.withPoints(shape, points) : shape;
          }
        }
        this.commit(this.els.map((o) => (o.id === d.id ? el : o)));
        break;
      }
      case "line": {
        const el = find();
        if (!d.moved) {
          this.lineId = d.id; // a click starts a click-by-click line
          break;
        }
        this.finishTool([el.id]);
        this.commit();
        break;
      }
      case "shape": {
        const el = find();
        if (el.width < 5 && el.height < 5) {
          this.els = d.before;
          // Clicking without dragging still places a note, as the original's hint says.
          if (this.tool !== "note") break;
          this.els = [...d.before, { ...el, x: d.x - 100, y: d.y - 100, width: 200, height: 200 }];
        }
        if (el.type === "embed") {
          const id = el.id;
          this.dialog = { kind: "embed", done: (url) => (url ? this.commit(this.update([id], { url })) : this.set({ els: d.before })) };
          this.finishTool([]);
          break;
        }
        const placed = find();
        this.finishTool([el.id]);
        this.commit();
        if (placed.type === "note") this.edit(placed);
        break;
      }
      default:
        if (d.moved) this.commit(); // point, rotate, resize
    }
    this.updateCursor(...this.toCanvas(...this.pointer));
    this.emit();
  };

  cancel = (e) => {
    this.pointers.delete(e.pointerId);
    if (!this.pointers.size) this.pinch = null;
    if (this.drag && this.drag.kind !== "pan") this.els = this.drag.before;
    this.drag = null;
    this.erasing = new Set();
    this.emit();
  };

  startPinch() {
    if (this.drag?.before) this.els = this.drag.before;
    this.drag = null;
    this.erasing = new Set();
    const [a, b] = [...this.pointers.values()];
    this.pinch = { length: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, zoom: this.view.zoom, at: this.toCanvas((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) };
    this.emit();
  }

  movePinch() {
    const [a, b] = [...this.pointers.values()];
    if (!b) return;
    const zoom = Math.min(30, Math.max(0.1, (this.pinch.zoom * Math.hypot(a[0] - b[0], a[1] - b[1])) / this.pinch.length));
    this.set({ view: { zoom, x: (a[0] + b[0]) / 2 / zoom - this.pinch.at[0], y: (a[1] + b[1]) / 2 / zoom - this.pinch.at[1] } });
  }

  wheel = (e) => {
    e.preventDefault();
    const scale = e.deltaMode === 1 ? 16 : 1;
    const [dx, dy] = [e.deltaX * scale, e.deltaY * scale];
    if (e.ctrlKey || e.metaKey || this.prefs.mouse) {
      const step = Math.max(-25, Math.min(25, dy));
      return this.zoomTo(this.view.zoom * Math.exp(-step / 100), ...this.position(e));
    }
    const [px, py] = e.shiftKey && !dx ? [dy, 0] : [dx, dy];
    this.set({ view: { ...this.view, x: this.view.x - px / this.view.zoom, y: this.view.y - py / this.view.zoom } });
  };

  doubleClick = (e) => {
    if (this.lineId) return this.finishLine();
    if (this.tool !== "selection" || this.viewMode) return;
    const [x, y] = this.toCanvas(...this.position(e));
    const el = this.topHit(x, y) || this.els.findLast((o) => S.canHoldLabel(o) && !o.points && !o.locked && S.insidePolygon(x, y, S.outline(o)));
    if (!el) return this.newText(x, y - (this.style.fontSize * 1.25) / 2);
    if (el.type === "text" || S.canHoldLabel(el) || el.type === "frame") return this.edit(el);
    if (el.type === "embed") window.open(el.url, "_blank", "noopener");
  };

  // -------------------------------------------------------------- text editing

  newText(x, y) {
    const el = this.make("text", x, y);
    Object.assign(el, S.measureText("", el));
    this.els = [...this.els, el];
    this.editing = { id: el.id, field: "text", fresh: true };
    this.sel = new Set();
    this.emit();
  }

  edit(el) {
    this.editing = { id: el.id, field: el.type === "text" ? "text" : "label" };
    this.sel = new Set([el.id]);
    this.emit();
  }

  /** Live update while typing: text grows, and shapes grow to fit their label. */
  type(value) {
    const { id, field } = this.editing;
    this.els = S.rebind(this.update([id], (el) => {
      if (field === "text") {
        const size = S.measureText(value, el);
        const dx = el.textAlign === "center" ? (el.width - size.width) / 2 : el.textAlign === "right" ? el.width - size.width : 0;
        return { text: value, x: el.x + dx, ...size };
      }
      if (el.points || el.type === "frame") return { label: value };
      const area = S.labelArea(el);
      const need = S.wrapText(value, el, area.width).length * el.fontSize * 1.25;
      return { label: value, height: need > area.height ? el.height + (need - area.height) / area.k : el.height };
    }));
    this.emit();
  }

  endEdit() {
    if (!this.editing) return;
    const { id, field, fresh } = this.editing;
    this.editing = null;
    const el = this.els.find((o) => o.id === id);
    if (field === "text" && !el?.text.trim()) {
      const els = this.els.filter((o) => o.id !== id);
      if (fresh) this.els = this.saved;
      else this.commit(els);
    } else this.commit();
    if (this.tool === "text") this.finishTool(el?.text.trim() ? [id] : []);
    this.emit();
  }

  // -------------------------------------------------------------- keyboard

  /** Handle a key press; true when it was used. `ui` opens menus and dialogs. */
  key(e, ui) {
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const k = e.key.toLowerCase();
    const code = e.code;
    const run = (fn) => (fn(), true);
    if (mod && e.altKey) {
      if (code === "KeyC") return run(() => this.copyStyles());
      if (code === "KeyV") return run(() => this.pasteStyles());
      if (code === "BracketLeft") return run(() => this.reorder("back"));
      if (code === "BracketRight") return run(() => this.reorder("front"));
      return false;
    }
    if (mod) {
      const arrows = { arrowup: ["top", 0, -1], arrowdown: ["bottom", 0, 1], arrowleft: ["left", -1, 0], arrowright: ["right", 1, 0] }[k];
      if (arrows && e.shiftKey) return run(() => this.align(arrows[0]));
      if (arrows && this.sel.size === 1) return run(() => this.growFlowchart(arrows[1], arrows[2]));
      if (k === "z") return run(() => (e.shiftKey ? this.redo() : this.undo()));
      if (k === "y") return run(() => this.redo());
      if (k === "a") return run(() => this.set({ tool: "selection", sel: new Set(this.els.filter((el) => !el.locked).map((el) => el.id)) }));
      if (k === "d") return run(() => this.duplicate());
      if (k === "g") return run(() => (e.shiftKey ? this.ungroup() : this.group()));
      if (k === "l" && e.shiftKey) return run(() => this.sel.size && this.toggleLock());
      if (k === "e" && e.shiftKey) return run(() => ui("export"));
      if (k === "p" && e.shiftKey) return run(() => ui("palette"));
      if (k === "/") return run(() => ui("palette"));
      if (k === "o") return run(() => ui("open"));
      if (k === "s") return run(() => ui("save"));
      if (k === "f") return run(() => ui("search"));
      if (k === "'") return run(() => this.setPref({ grid: !this.prefs.grid }));
      if (code === "BracketLeft") return run(() => this.reorder("backward"));
      if (code === "BracketRight") return run(() => this.reorder("forward"));
      if (code === "Equal" || k === "+") return run(this.zoomIn);
      if (code === "Minus") return run(this.zoomOut);
      if (k === "0") return run(this.resetZoom);
      if (k === "backspace" || k === "delete") return run(() => ui("reset"));
      if (k === "enter" && this.sel.size === 1 && S.canHoldLabel(this.selected[0])) return run(() => this.edit(this.selected[0]));
      return false;
    }
    if (e.altKey) {
      if (code === "KeyZ") return run(() => this.set({ zen: !this.zen }));
      if (code === "KeyR") return run(() => this.set({ viewMode: !this.viewMode, sel: new Set() }));
      if (code === "KeyS") return run(() => this.setPref({ snap: !this.prefs.snap }));
      if (code === "KeyD" && e.shiftKey) return run(() => this.setPref({ theme: this.dark ? "light" : "dark" }));
      if (code === "KeyC" && e.shiftKey) return run(() => this.copyPng());
      if (code === "Slash") return run(() => this.setPref({ stats: !this.prefs.stats }));
      return false;
    }
    if (k === "?") return run(() => ui("help"));
    if (k === " ") {
      if (!this.space) { this.space = true; this.updateCursor(); }
      return true;
    }
    const page = this.size.height / this.view.zoom;
    if (k === "pageup" || k === "pagedown") {
      const by = (k === "pageup" ? 1 : -1) * page;
      return run(() => this.set({ view: { ...this.view, [e.shiftKey ? "x" : "y"]: this.view[e.shiftKey ? "x" : "y"] + by } }));
    }
    if (k === "escape") return run(() => {
      if (this.lineId) return this.finishLine();
      if (this.viewMode) return this.set({ viewMode: false });
      if (this.tool !== "selection") return this.setTool("selection");
      this.set({ sel: new Set() });
    });
    if (this.viewMode) return false;
    if (k === "enter") {
      if (this.lineId) return run(() => this.finishLine());
      const [el] = this.selected;
      if (this.sel.size === 1 && (el.type === "text" || S.canHoldLabel(el))) return run(() => this.edit(el));
      return false;
    }
    if (k === "backspace" || k === "delete") return this.sel.size ? run(() => this.remove()) : false;
    const nudge = { arrowup: [0, -1], arrowdown: [0, 1], arrowleft: [-1, 0], arrowright: [1, 0] }[k];
    if (nudge && this.sel.size) {
      const by = e.shiftKey ? 5 : this.prefs.grid ? GRID : 1;
      return run(() => this.commit(this.update(this.sel, (el) => ({ x: el.x + nudge[0] * by, y: el.y + nudge[1] * by }))));
    }
    if (e.shiftKey) {
      if (code === "Digit0") return run(this.resetZoom);
      if (code === "Digit1") return run(() => this.zoomToFit());
      if (code === "Digit2") return run(() => this.sel.size && this.zoomToFit(this.selected, 5));
      if (code === "KeyX") return run(() => this.setTool("autoshape"));
      if (code === "KeyH") return run(() => this.flip("h"));
      if (code === "KeyV") return run(() => this.flip("v"));
      return false;
    }
    if (k === "a" && this.tool === "arrow") {
      const order = ["sharp", "round", "elbow"];
      return run(() => this.setStyle({ arrowType: order[(order.indexOf(this.style.arrowType) + 1) % 3] }));
    }
    if (k === "q") return run(() => this.set({ toolLock: !this.toolLock }));
    if (k === "9") return run(() => ui("image"));
    const tool = {
      h: "hand", v: "selection", 1: "selection", r: "rectangle", 2: "rectangle", d: "diamond", 3: "diamond", o: "ellipse", 4: "ellipse",
      a: "arrow", 5: "arrow", l: "line", 6: "line", p: "freedraw", 7: "freedraw", t: "text", 8: "text", n: "note", e: "eraser", 0: "eraser",
      f: "frame", k: "laser", b: "bucket",
    }[k];
    return tool ? run(() => this.setTool(tool)) : false;
  }

  keyUp(e) {
    if (e.key === " " && this.space) {
      this.space = false;
      this.updateCursor();
    }
  }

  // -------------------------------------------------------------- painting

  attach(paper, overlay) {
    this.paper = paper;
    this.canvas = overlay;
    this.rc = rough.canvas(paper);
    overlay.addEventListener("wheel", this.wheel, { passive: false });
    this.updateCursor();
    this.requestPaint();
    return () => overlay.removeEventListener("wheel", this.wheel);
  }

  requestPaint = () => {
    if (!this.paper || this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.paint();
    });
  };

  paint() {
    const { width, height } = this.size;
    const { x: vx, y: vy, zoom } = this.view;
    const dpr = devicePixelRatio || 1;
    for (const c of [this.paper, this.canvas]) {
      const [w, h] = [Math.round(width * dpr), Math.round(height * dpr)];
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    }
    const ctx = this.paper.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = this.background;
    ctx.fillRect(0, 0, width, height);
    if (this.prefs.grid) this.paintGrid(ctx);
    ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, vx * zoom * dpr, vy * zoom * dpr);
    const screen = { x1: -vx, y1: -vy, x2: width / zoom - vx, y2: height / zoom - vy };
    const options = { dark: this.dark, paper: this.background, onLoad: this.requestPaint };
    for (let el of this.els) {
      const b = S.bounds([el]);
      const m = 30 + (el.strokeWidth || 0);
      if (b.x2 < screen.x1 - m || b.x1 > screen.x2 + m || b.y2 < screen.y1 - m || b.y1 > screen.y2 + m) continue;
      if (this.editing?.id === el.id) {
        if (el.type === "text") continue;
        if (el.type !== "frame") el = { ...el, label: "" }; // the text box shows it while typing
      }
      S.drawElement(ctx, this.rc, el, { ...options, alpha: this.erasing.has(el.id) ? 0.2 : 1 });
    }
    this.paintOverlay(dpr);
  }

  paintGrid(ctx) {
    const { width, height } = this.size;
    const { x, y, zoom } = this.view;
    const step = GRID * zoom * (zoom < 0.5 ? 5 : 1);
    const every = zoom < 0.5 ? 1 : 5;
    for (const [size, offset, line] of [
      [width, x * zoom, (p) => (ctx.moveTo(p, 0), ctx.lineTo(p, height))],
      [height, y * zoom, (p) => (ctx.moveTo(0, p), ctx.lineTo(width, p))],
    ]) {
      for (let i = Math.floor(-offset / step); offset + i * step < size; i++) {
        ctx.strokeStyle = i % every ? "#f1f1f1" : "#e0e0e0";
        ctx.beginPath();
        line(offset + i * step);
        ctx.stroke();
      }
    }
  }

  paintOverlay(dpr) {
    const { width, height } = this.size;
    const { x: vx, y: vy, zoom } = this.view;
    const ctx = this.canvas.getContext("2d");
    const accent = this.dark ? "#a8a5ff" : "#6965db";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const px = ([x, y]) => [(x + vx) * zoom, (y + vy) * zoom];
    const trace = (pts, close = true) => {
      ctx.beginPath();
      pts.forEach((p, i) => ctx[i ? "lineTo" : "moveTo"](...px(p)));
      if (close) ctx.closePath();
    };
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1;
    const frame = (b, pad) => {
      const c = [(b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2];
      const p = pad / zoom;
      return [[b.x1 - p, b.y1 - p], [b.x2 + p, b.y1 - p], [b.x2 + p, b.y2 + p], [b.x1 - p, b.y2 + p]].map(([x, y]) => S.rotate(x, y, ...c, b.angle));
    };
    const els = this.selected;
    const busy = this.drag?.moved && ["rotate", "resize"].includes(this.drag.kind);
    if (els.length && !this.editing) {
      if (els.length > 1) for (const el of els) { trace(frame({ ...S.box(el), angle: el.angle || 0 }, 4)); ctx.stroke(); }
      if (els.length > 1 || !S.isLinear(els[0])) {
        if (els.length > 1) ctx.setLineDash([4, 4]);
        trace(frame(this.selectionBox(), 4));
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (!busy && this.tool === "selection") {
        ctx.fillStyle = this.dark ? "#121212" : "#fff";
        for (const h of this.handles()) {
          const [hx, hy] = px(h.at);
          ctx.beginPath();
          if (h.kind === "resize") {
            ctx.save();
            ctx.translate(hx, hy);
            ctx.rotate(this.selectionBox().angle);
            ctx.roundRect(-HANDLE / 2, -HANDLE / 2, HANDLE, HANDLE, 2);
            ctx.restore();
          } else ctx.arc(hx, hy, h.kind === "point" ? 5 : 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    }
    const d = this.drag;
    if (d?.kind === "marquee" && d.box) {
      const [x1, y1] = px([d.box.x1, d.box.y1]);
      const [x2, y2] = px([d.box.x2, d.box.y2]);
      ctx.fillStyle = "rgba(105,101,219,.06)";
      ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
      ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
    }
    if (d?.kind === "lasso") {
      trace(d.points);
      ctx.fillStyle = "rgba(105,101,219,.06)";
      ctx.fill();
      ctx.setLineDash([5, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // Show which shape an arrow end will attach to.
    if (d?.moved && ["line", "point"].includes(d.kind)) {
      const arrow = this.els.find((el) => el.id === (d.id || [...d.originals.keys()][0]));
      ctx.lineWidth = 3;
      for (const id of [arrow?.startBinding, arrow?.endBinding]) {
        const el = id && this.els.find((o) => o.id === id);
        if (el) { ctx.globalAlpha = 0.4; trace(S.outline(el)); ctx.stroke(); ctx.globalAlpha = 1; }
      }
      ctx.lineWidth = 1;
    }
    ctx.strokeStyle = "#ff6b6b";
    for (const [axis, at] of this.guides) {
      const [gx, gy] = px([at, at]);
      ctx.beginPath();
      if (axis === "x") { ctx.moveTo(gx, 0); ctx.lineTo(gx, height); } else { ctx.moveTo(0, gy); ctx.lineTo(width, gy); }
      ctx.stroke();
    }
    if (this.found) {
      const el = this.els.find((o) => o.id === this.found);
      if (el) { ctx.lineWidth = 3; ctx.strokeStyle = "#ffc034"; trace(frame({ ...S.box(el), angle: el.angle || 0 }, 6)); ctx.stroke(); }
    }
    this.paintLaser(ctx, px);
    for (const person of this.room?.people.values() || []) this.paintPerson(ctx, px, person, (b) => trace(frame(b, 4)));
  }

  /** Another person's selection, pointer and name. */
  paintPerson(ctx, px, { name, color, x, y, sel }, outline) {
    ctx.lineWidth = 1;
    ctx.strokeStyle = ctx.fillStyle = color;
    for (const id of sel) {
      const el = this.els.find((o) => o.id === id);
      if (el) { outline({ ...S.box(el), angle: el.angle || 0 }); ctx.stroke(); }
    }
    if (x === null || y === null) return;
    const [cx, cy] = px([x, y]);
    ctx.beginPath();
    for (const [dx, dy] of [[0, 0], [4, 14], [7, 8], [14, 6]]) ctx.lineTo(cx + dx, cy + dy);
    ctx.closePath();
    ctx.lineJoin = "round";
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#fff";
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.fill();
    ctx.font = "600 12px Assistant, sans-serif";
    const width = ctx.measureText(name).width;
    ctx.beginPath();
    ctx.roundRect(cx + 14, cy + 14, width + 12, 20, 6);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.textBaseline = "middle";
    ctx.fillText(name, cx + 20, cy + 24.5);
  }

  /** Laser strokes shrink away over a second. */
  paintLaser(ctx, px) {
    const now = performance.now();
    ctx.strokeStyle = "#ff0000";
    ctx.lineCap = "round";
    for (const trail of this.trails) {
      trail.points = trail.points.filter((p) => now - p[2] < 1000);
      for (let i = 1; i < trail.points.length; i++) {
        ctx.lineWidth = 5 * (1 - (now - trail.points[i][2]) / 1000);
        ctx.beginPath();
        ctx.moveTo(...px(trail.points[i - 1]));
        ctx.lineTo(...px(trail.points[i]));
        ctx.stroke();
      }
    }
    const active = this.drag?.kind === "laser";
    this.trails = this.trails.filter((t, i) => t.points.length || (active && i === this.trails.length - 1));
    if (this.trails.some((t) => t.points.length)) this.requestPaint();
  }
}
