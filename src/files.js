// Saving, opening, exporting and sharing drawings. Everything read here is untrusted, so it goes through `readDrawing`.
import rough from "roughjs";
import { DARK_FILTER, FONTS, bounds, drawElement, elementToSvg, imageFor, measureText, newSeed, rebind, uid, withPoints } from "./scene.js";

const FILE_TYPE = "sketchboard";
const PADDING = 10;

// ---------------------------------------------------------------- reading

const num = (v, fallback, min = -1e7, max = 1e7) => (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback);
const color = (v, fallback) => (typeof v === "string" && /^(#[0-9a-f]{3,8}|[a-z]{3,20}|rgba?\([\d\s.,%]+\))$/i.test(v) ? v : fallback);
const oneOf = (v, options, fallback) => (options.includes(v) ? v : fallback);
const text = (v) => (typeof v === "string" ? v.slice(0, 50000) : "");
const webUrl = (v) => (typeof v === "string" && /^https?:\/\//i.test(v) ? v : "");

const TYPES = { stickynote: "note", embeddable: "embed", iframe: "embed", magicframe: "frame" };
const KNOWN = ["rectangle", "diamond", "ellipse", "line", "arrow", "freedraw", "text", "note", "image", "frame", "embed"];
const FONT_CODES = { 1: "hand", 5: "hand", 2: "normal", 6: "normal", 3: "code", 8: "code" };
const HEADS = { circle: "dot", dot: "dot", triangle: "triangle", bar: "bar", arrow: "arrow" };

function readElement(raw, files) {
  if (!raw || typeof raw !== "object" || raw.isDeleted) return null;
  const type = TYPES[raw.type] || raw.type;
  if (!KNOWN.includes(type)) return null;
  const el = {
    id: typeof raw.id === "string" && /^[\w-]{1,64}$/.test(raw.id) ? raw.id : uid(),
    type,
    x: num(raw.x, 0),
    y: num(raw.y, 0),
    width: num(raw.width, 100, 0),
    height: num(raw.height, 100, 0),
    angle: num(raw.angle, 0, -100, 100),
    strokeColor: color(raw.strokeColor, "#1e1e1e"),
    backgroundColor: color(raw.backgroundColor, "transparent"),
    fillStyle: oneOf(raw.fillStyle, ["hachure", "cross-hatch", "solid"], "solid"),
    strokeWidth: num(raw.strokeWidth, 2, 0.5, 40),
    strokeStyle: oneOf(raw.strokeStyle, ["solid", "dashed", "dotted"], "solid"),
    roughness: num(raw.roughness, 1, 0, 5),
    opacity: num(raw.opacity, 100, 0, 100),
    round: typeof raw.round === "boolean" ? raw.round : !!raw.roundness,
    seed: num(raw.seed, newSeed(), 1, 2 ** 31),
    locked: raw.locked === true,
    groupId: typeof raw.groupId === "string" ? raw.groupId : Array.isArray(raw.groupIds) && typeof raw.groupIds.at(-1) === "string" ? raw.groupIds.at(-1) : null,
    fontSize: num(raw.fontSize, 20, 4, 1000),
    fontFamily: FONTS[raw.fontFamily] ? raw.fontFamily : FONT_CODES[raw.fontFamily] || "hand",
    textAlign: oneOf(raw.textAlign, ["left", "center", "right"], "left"),
    label: text(raw.label || (type === "frame" ? raw.name : "")),
    ...(raw.z > 0 && { z: num(raw.z, 1) }),
  };
  if (["line", "arrow", "freedraw"].includes(type)) {
    if (!Array.isArray(raw.points)) return null;
    el.points = raw.points
      .filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
      .map((p, i) => (type === "freedraw" ? [p[0], p[1], num(p[2] ?? raw.pressures?.[i], 0.5, 0, 1)] : [p[0], p[1]]));
    if (el.points.length < (type === "freedraw" ? 1 : 2)) return null;
    el.pressure = raw.pressure === "variable" || raw.simulatePressure === true ? "variable" : "constant";
  }
  if (type === "arrow") {
    const bound = (b) => (typeof b === "string" ? b : typeof b?.elementId === "string" ? b.elementId : null);
    const head = (h) => (h ? HEADS[h] || "arrow" : null);
    el.arrowType = raw.elbowed ? "elbow" : oneOf(raw.arrowType, ["sharp", "round", "elbow"], raw.roundness ? "round" : "sharp");
    el.startArrowhead = head(raw.startArrowhead);
    el.endArrowhead = head(raw.endArrowhead);
    el.startBinding = bound(raw.startBinding);
    el.endBinding = bound(raw.endBinding);
  }
  if (type === "text") {
    el.text = text(raw.text);
    if (!el.text) return null;
  }
  if (type === "image") {
    const src = raw.src || files?.[raw.fileId]?.dataURL;
    if (typeof src !== "string" || !/^data:image\/(png|jpe?g|gif|webp|svg\+xml|avif|bmp)[;,]/i.test(src)) return null;
    el.src = src;
  }
  if (type === "embed") {
    el.url = webUrl(raw.url || raw.link);
    if (!el.url) return null;
  }
  return el;
}

/** Turn parsed JSON into a drawing, or throw when it isn't one. Also reads .excalidraw files. */
export function readDrawing(data) {
  if (!data || !Array.isArray(data.elements)) throw new Error("not a drawing");
  const labels = new Map();
  const elements = [];
  const seen = new Set();
  for (const raw of data.elements) {
    const el = readElement(raw, data.files);
    if (!el || seen.has(el.id)) continue;
    seen.add(el.id);
    if (el.type === "text" && typeof raw.containerId === "string") labels.set(raw.containerId, { el, text: text(raw.originalText || raw.text) });
    else elements.push(el);
  }
  const withLabels = elements.map((el) => {
    const l = labels.get(el.id);
    return l ? { ...el, label: l.text, fontSize: l.el.fontSize, fontFamily: l.el.fontFamily } : el;
  });
  return { elements: withLabels, background: color(data.appState?.viewBackgroundColor, "#ffffff") };
}

export const writeDrawing = (elements, background) =>
  JSON.stringify({ type: FILE_TYPE, version: 1, elements, appState: { viewBackgroundColor: background } });

export async function openFile(file) {
  if (file.type === "image/png" || /\.png$/i.test(file.name)) {
    const json = readPngText(new Uint8Array(await file.arrayBuffer()));
    if (!json) throw new Error("no drawing data");
    return readDrawing(JSON.parse(json));
  }
  const body = await file.text();
  if (file.type === "image/svg+xml" || /\.svg$/i.test(file.name)) {
    const meta = new DOMParser().parseFromString(body, "image/svg+xml").querySelector("metadata");
    if (!meta) throw new Error("no drawing data");
    return readDrawing(JSON.parse(decodeURIComponent(meta.textContent)));
  }
  return readDrawing(JSON.parse(body));
}

export function pickFile(accept) {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = () => resolve(input.files[0] || null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

export function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

export const readAsDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** Load a picture and shrink huge ones, so drawings still fit in the browser's storage. */
export async function loadPicture(file) {
  const src = await readAsDataUrl(file);
  const img = new Image();
  img.src = src;
  await img.decode();
  const width = img.naturalWidth || 300;
  const height = img.naturalHeight || 300;
  const k = Math.min(1, 1440 / Math.max(width, height));
  if (k === 1 || file.type === "image/svg+xml") return { src, width, height };
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * k);
  canvas.height = Math.round(height * k);
  canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
  return { src: canvas.toDataURL(file.type === "image/jpeg" ? "image/jpeg" : "image/png"), width: canvas.width, height: canvas.height };
}

// ---------------------------------------------------------------- drawing data inside a PNG

function crc32(bytes) {
  let c = ~0;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return ~c >>> 0;
}

/** Add a text chunk just before the PNG's end marker (its last 12 bytes). */
export function addPngText(png, json) {
  // PNG text is Latin-1, so escape everything else the JSON way.
  const ascii = json.replace(/[\u007f-\uffff]/g, (ch) => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"));
  const body = new TextEncoder().encode(`tEXt${FILE_TYPE}\0${ascii}`);
  const chunk = new Uint8Array(body.length + 8);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, body.length - 4);
  chunk.set(body, 4);
  view.setUint32(body.length + 4, crc32(body));
  const out = new Uint8Array(png.length + chunk.length);
  out.set(png.subarray(0, -12));
  out.set(chunk, png.length - 12);
  out.set(png.subarray(-12), png.length - 12 + chunk.length);
  return out;
}

export function readPngText(png) {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const decoder = new TextDecoder("latin1");
  for (let at = 8; at + 12 <= png.length; at += 12 + view.getUint32(at)) {
    const length = view.getUint32(at);
    if (decoder.decode(png.subarray(at + 4, at + 8)) !== "tEXt") continue;
    const body = decoder.decode(png.subarray(at + 8, at + 8 + length));
    if (body.startsWith(FILE_TYPE + "\0")) return body.slice(FILE_TYPE.length + 1);
  }
  return null;
}

// ---------------------------------------------------------------- pictures

function frameOf(elements) {
  const b = elements.length ? bounds(elements) : { x1: 0, y1: 0, x2: 0, y2: 0 };
  return { x: b.x1 - PADDING, y: b.y1 - PADDING, width: b.x2 - b.x1 + PADDING * 2, height: b.y2 - b.y1 + PADDING * 2 };
}

export async function toCanvas(elements, { scale = 1, background = null, dark = false } = {}) {
  await Promise.all(elements.filter((el) => el.type === "image").map((el) => imageFor(el.src).decode().catch(() => {})));
  const f = frameOf(elements);
  const k = Math.min(scale, 16000 / Math.max(f.width, f.height)); // browsers refuse larger canvases
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(f.width * k));
  canvas.height = Math.max(1, Math.round(f.height * k));
  const ctx = canvas.getContext("2d");
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.scale(k, k);
  ctx.translate(-f.x, -f.y);
  const rc = rough.canvas(canvas);
  for (const el of elements) drawElement(ctx, rc, el, { dark, paper: background });
  if (!dark) return canvas;
  const out = document.createElement("canvas");
  out.width = canvas.width;
  out.height = canvas.height;
  const octx = out.getContext("2d");
  octx.filter = DARK_FILTER;
  octx.drawImage(canvas, 0, 0);
  return out;
}

export async function toPng(elements, options) {
  const canvas = await toCanvas(elements, options);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("too large");
  if (!options.embed) return blob;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return new Blob([addPngText(bytes, writeDrawing(elements, options.color))], { type: "image/png" });
}

const FONT_FILES = { hand: "Excalifont-Regular", normal: "Nunito-Regular", code: "ComicShanns-Regular", sans: "Assistant-Regular" };
const FONT_NAMES = { hand: "Excalifont", normal: "Nunito", code: "Comic Shanns", sans: "Assistant" };

export async function toSvg(elements, { background = null, dark = false, embed = false, color: canvasColor } = {}) {
  const f = frameOf(elements);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  svg.setAttribute("viewBox", `${f.x} ${f.y} ${f.width} ${f.height}`);
  svg.setAttribute("width", f.width);
  svg.setAttribute("height", f.height);
  // Pack the fonts in, so the text looks right anywhere the file is opened.
  const used = new Set(elements.filter((el) => el.text || el.label).map((el) => (el.type === "frame" ? "sans" : el.fontFamily)));
  let css = "";
  for (const font of used) {
    const data = await readAsDataUrl(await (await fetch(`./fonts/${FONT_FILES[font]}.woff2`)).blob());
    css += `@font-face{font-family:"${FONT_NAMES[font]}";src:url(${data}) format("woff2")}`;
  }
  if (dark) css += `svg{filter:${DARK_FILTER}}.photo{filter:${DARK_FILTER}}`;
  const make = (name, content) => {
    const n = document.createElementNS("http://www.w3.org/2000/svg", name);
    n.textContent = content;
    svg.append(n);
    return n;
  };
  if (css) make("style", css);
  if (embed) make("metadata", encodeURIComponent(writeDrawing(elements, canvasColor)));
  if (background) {
    const rect = make("rect", "");
    for (const [k, v] of Object.entries({ x: f.x, y: f.y, width: f.width, height: f.height, fill: background })) rect.setAttribute(k, v);
  }
  const rsvg = rough.svg(svg);
  for (const el of elements) svg.append(elementToSvg(rsvg, el));
  return new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" });
}

// ---------------------------------------------------------------- a link that holds the whole drawing

const through = (bytes, stream) => new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer();

export async function toLink(elements, background) {
  const packed = new Uint8Array(await through(new TextEncoder().encode(writeDrawing(elements, background)), new CompressionStream("deflate-raw")));
  let binary = "";
  for (const b of packed) binary += String.fromCharCode(b);
  const code = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  if (code.length > 60000) throw new Error("too large");
  return `${location.origin}${location.pathname}#drawing=${code}`;
}

export async function fromLink(hash) {
  const code = hash.match(/^#drawing=([\w-]+)$/)?.[1];
  if (!code) return null;
  const packed = Uint8Array.from(atob(code.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));
  return readDrawing(JSON.parse(new TextDecoder().decode(await through(packed, new DecompressionStream("deflate-raw")))));
}

// ---------------------------------------------------------------- flowchart text to shapes

const NODE = String.raw`([\w-]+)\s*(\(\(.+?\)\)|\[.+?\]|\(.+?\)|\{.+?\})?`;
const EDGE = new RegExp(String.raw`^${NODE}\s*(-->|---|-\.->|==>|--\s*(?!>)(.+?)\s*-->)\s*(?:\|(.+?)\|\s*)?(.+)$`);

/** Read the common part of Mermaid's flowchart language: nodes, shapes, arrows and labels. */
export function parseFlowchart(source) {
  const lines = source.split(/[\n;]/).map((l) => l.trim()).filter((l) => l && !l.startsWith("%%"));
  const head = lines.shift()?.match(/^(?:graph|flowchart)\s*(TD|TB|BT|LR|RL)?/i);
  if (!head) throw new Error("not a flowchart");
  const nodes = new Map();
  const edges = [];
  const addNode = (id, shape) => {
    const node = nodes.get(id) || { id, text: id, type: "rectangle", round: false, level: 0 };
    if (shape) {
      node.type = shape.startsWith("((") ? "ellipse" : shape.startsWith("{") ? "diamond" : "rectangle";
      node.round = shape.startsWith("(");
      node.text = shape.replace(/^[([{]+|[)\]}]+$/g, "").replace(/^"|"$/g, "").replace(/<br\s*\/?>/gi, "\n");
    }
    nodes.set(id, node);
    return id;
  };
  const only = new RegExp(`^${NODE}$`);
  for (let line of lines) {
    if (/^(subgraph|end|style|class|classDef|linkStyle|click|direction)\b/.test(line)) continue;
    for (let m = line.match(EDGE); m; m = line.match(EDGE)) {
      const from = addNode(m[1], m[2]);
      const next = m[6].match(new RegExp(`^${NODE}`));
      if (!next) break;
      edges.push({ from, to: addNode(next[1], next[2]), label: m[5] || m[4] || "", dashed: m[3] === "-.->", bold: m[3] === "==>", head: m[3] !== "---" });
      line = m[6];
    }
    const m = line.match(only);
    if (m) addNode(m[1], m[2]);
  }
  if (!nodes.size) throw new Error("empty flowchart");
  // Links that loop back to a node still being followed don't count towards the layout.
  const state = new Map();
  const forward = [];
  const follow = (id) => {
    state.set(id, "open");
    for (const e of edges) {
      if (e.from !== id || state.get(e.to) === "open") continue;
      forward.push(e);
      if (!state.has(e.to)) follow(e.to);
    }
    state.set(id, "done");
  };
  for (const id of nodes.keys()) if (!state.has(id)) follow(id);
  // Each node sits one row below the lowest node pointing at it.
  for (let moved = true; moved; ) {
    moved = false;
    for (const e of forward) {
      const level = nodes.get(e.from).level + 1;
      if (nodes.get(e.to).level < level) { nodes.get(e.to).level = level; moved = true; }
    }
  }
  return { nodes: [...nodes.values()], edges, sideways: /LR|RL/i.test(head[1] || "") };
}

export function flowchartToElements(source, style) {
  const { nodes, edges, sideways } = parseFlowchart(source);
  const rows = [];
  for (const n of nodes) (rows[n.level] ??= []).push(n);
  const elements = new Map();
  let along = 0;
  for (const row of rows.filter(Boolean)) {
    for (const n of row) {
      const size = measureText(n.text, style);
      const k = n.type === "diamond" ? 2 : n.type === "ellipse" ? 1.45 : 1;
      n.w = Math.max(100, (size.width + 40) * k);
      n.h = Math.max(60, (size.height + 28) * k);
    }
    const across = row.reduce((sum, n) => sum + (sideways ? n.h : n.w) + 50, -50);
    const depth = Math.max(...row.map((n) => (sideways ? n.w : n.h)));
    let at = -across / 2;
    for (const n of row) {
      const [x, y] = sideways ? [along + (depth - n.w) / 2, at] : [at, along + (depth - n.h) / 2];
      elements.set(n.id, { ...style, id: uid(), seed: newSeed(), type: n.type, x, y, width: n.w, height: n.h, round: n.round, label: n.text });
      at += (sideways ? n.h : n.w) + 50;
    }
    along += depth + 90;
  }
  const arrows = edges.map((e) => {
    const base = { ...style, id: uid(), seed: newSeed(), type: "arrow", backgroundColor: "transparent", label: e.label, fontSize: 16, strokeStyle: e.dashed ? "dashed" : "solid", strokeWidth: e.bold ? 4 : 2 };
    const a = elements.get(e.from);
    const b = elements.get(e.to);
    const arrow = withPoints(base, [[a.x, a.y], [b.x, b.y]]);
    return { ...arrow, arrowType: "sharp", startArrowhead: null, endArrowhead: e.head ? "arrow" : null, startBinding: a.id, endBinding: b.id };
  });
  return rebind([...elements.values(), ...arrows]);
}
