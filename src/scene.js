// Drawing elements: geometry, hit testing and rendering.
// Elements are plain objects and never mutated, so rendered shapes can be cached per object.
import rough from "roughjs";
import { getStroke } from "perfect-freehand";

const gen = rough.generator();

export const FONTS = {
  hand: "Excalifont, cursive",
  normal: "Nunito, sans-serif",
  code: '"Comic Shanns", monospace',
  sans: "Assistant, sans-serif",
};
export const FONT_SIZES = { S: 16, M: 20, L: 28, XL: 36 };
const LINE_HEIGHT = 1.25;
const LABEL_PADDING = 8;

export const uid = () => Math.random().toString(36).slice(2, 11);
export const newSeed = () => 1 + Math.floor(Math.random() * 2 ** 30);
export const isLinear = (el) => el.type === "line" || el.type === "arrow";
export const canHoldLabel = (el) => ["rectangle", "diamond", "ellipse", "note", "arrow"].includes(el.type);
const canBind = (el) => ["rectangle", "diamond", "ellipse", "note", "text", "image", "embed", "frame"].includes(el.type);

// ---------------------------------------------------------------- geometry

export function rotate(x, y, cx, cy, a) {
  if (!a) return [x, y];
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c];
}

export function extent(points) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const [x, y] of points) {
    if (x < x1) x1 = x;
    if (y < y1) y1 = y;
    if (x > x2) x2 = x;
    if (y > y2) y2 = y;
  }
  return { x1, y1, x2, y2 };
}

/** The element's box before rotation, in canvas coordinates. */
export function box(el) {
  if (!el.points) return { x1: el.x, y1: el.y, x2: el.x + el.width, y2: el.y + el.height };
  const e = extent(el.points);
  return { x1: el.x + e.x1, y1: el.y + e.y1, x2: el.x + e.x2, y2: el.y + e.y2 };
}

export function center(el) {
  const b = box(el);
  return [(b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2];
}

/** Replace an element's points with ones given in canvas coordinates. */
export function withPoints(el, pts) {
  const [x, y] = pts[0];
  const points = pts.map((p) => [p[0] - x, p[1] - y, ...p.slice(2)]);
  const e = extent(points);
  return { ...el, x, y, points, width: e.x2 - e.x1, height: e.y2 - e.y1 };
}

/** Right-angled route between an elbow arrow's ends. */
function elbowRoute(points) {
  const [x0, y0] = points[0];
  const [x1, y1] = points[points.length - 1];
  if (Math.abs(x1 - x0) >= Math.abs(y1 - y0)) {
    const m = (x0 + x1) / 2;
    return [[x0, y0], [m, y0], [m, y1], [x1, y1]];
  }
  const m = (y0 + y1) / 2;
  return [[x0, y0], [x0, m], [x1, m], [x1, y1]];
}

const isCurved = (el) => (el.type === "arrow" ? el.arrowType === "round" : el.round) && el.points.length > 2;

/** The line as drawn (curves sampled), relative to the element's origin. */
function drawnPath(el) {
  const p = el.points;
  if (el.type === "arrow" && el.arrowType === "elbow") return elbowRoute(p);
  if (el.type === "freedraw" || !isCurved(el)) return p;
  const out = [p[0]];
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], d = p[Math.min(p.length - 1, i + 2)];
    for (let k = 1; k <= 12; k++) {
      const t = k / 12;
      const at = (j) =>
        0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t ** 3);
      out.push([at(0), at(1)]);
    }
  }
  return out;
}

export function isClosed(el) {
  if (!el.points) return true;
  if (el.type === "arrow" || el.points.length < 4) return false;
  const a = el.points[0];
  const b = el.points[el.points.length - 1];
  return Math.hypot(a[0] - b[0], a[1] - b[1]) < 10;
}

/** Outline points relative to the element's origin, before rotation. */
function localOutline(el) {
  if (el.points) return drawnPath(el);
  const { width: w, height: h } = el;
  if (el.type === "diamond") return [[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]];
  if (el.type === "ellipse") {
    return Array.from({ length: 40 }, (_, i) => {
      const a = (i / 40) * Math.PI * 2;
      return [w / 2 + (Math.cos(a) * w) / 2, h / 2 + (Math.sin(a) * h) / 2];
    });
  }
  return [[0, 0], [w, 0], [w, h], [0, h]];
}

export function outline(el) {
  const [cx, cy] = center(el);
  return localOutline(el).map(([x, y]) => rotate(x + el.x, y + el.y, cx, cy, el.angle));
}

/** Axis-aligned bounds of one or more elements, rotation included. */
export function bounds(els) {
  return extent(els.flatMap((el) => outline(el)));
}

export function insidePolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function segmentDistance(x, y, [x1, y1], [x2, y2]) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / len)) : 0;
  return Math.hypot(x - x1 - t * dx, y - y1 - t * dy);
}

function outlineDistance(x, y, pts, closed) {
  if (pts.length === 1) return Math.hypot(x - pts[0][0], y - pts[0][1]);
  let best = Infinity;
  for (let i = closed ? 0 : 1; i < pts.length; i++) {
    best = Math.min(best, segmentDistance(x, y, pts[(i || pts.length) - 1], pts[i]));
  }
  return best;
}

export function hit(el, x, y, tolerance = 6) {
  const pts = outline(el);
  const closed = isClosed(el);
  const solid =
    ["text", "image", "note", "embed"].includes(el.type) ||
    (el.type !== "frame" && el.backgroundColor && el.backgroundColor !== "transparent") ||
    (el.label && !el.points);
  if (closed && solid && insidePolygon(x, y, pts)) return true;
  if (el.type === "frame" && x >= el.x && x <= el.x + el.width && y <= el.y && y >= el.y - 22) return true;
  if (el.label && el.type === "arrow") {
    const [mx, my] = pathMiddle(el);
    if (Math.hypot(x - mx - el.x, y - my - el.y) < 20) return true;
  }
  return outlineDistance(x, y, pts, closed) <= tolerance + (el.strokeWidth || 1) / 2;
}

/** Stretch an element from one box to another; mirrored boxes flip its points. */
export function rescale(el, from, to) {
  const sx = (to.x2 - to.x1) / (from.x2 - from.x1 || 1);
  const sy = (to.y2 - to.y1) / (from.y2 - from.y1 || 1);
  let x = to.x1 + (el.x - from.x1) * sx;
  let y = to.y1 + (el.y - from.y1) * sy;
  if (el.points) {
    return { ...el, x, y, width: el.width * Math.abs(sx), height: el.height * Math.abs(sy), points: el.points.map((p) => [p[0] * sx, p[1] * sy, ...p.slice(2)]) };
  }
  let width = el.width * sx;
  let height = el.height * sy;
  if (width < 0) { x += width; width = -width; }
  if (height < 0) { y += height; height = -height; }
  if (el.type === "text") return { ...el, x, y, width, height, fontSize: Math.max(4, el.fontSize * Math.abs(sy)) };
  return { ...el, x, y, width, height };
}

// ---------------------------------------------------------------- arrows that stick to shapes

/** Front-to-back order. `z` is a number between its neighbours', so moving one element changes only that one. */
export const byOrder = (a, b) => {
  const [za, zb] = [a.z ?? Infinity, b.z ?? Infinity];
  return za === zb ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : za - zb;
};

/** Give elements whose place in the list doesn't match their `z` a new one. */
export function withOrder(els) {
  let prev = null;
  let changed = false;
  const fits = (el) => el.z !== undefined && (!prev || byOrder(prev, el) < 0);
  const out = els.map((el, i) => {
    const next = els[i + 1];
    const nextFits = next && fits(next);
    if (!fits(el) || (nextFits && byOrder(next, el) < 0)) {
      const low = prev ? prev.z : 0;
      const middle = nextFits ? (low + next.z) / 2 : 0;
      changed = true;
      el = { ...el, z: middle > low && middle < next.z ? middle : low + 1 };
    }
    return (prev = el);
  });
  return changed ? out : els;
}

export function bindTarget(els, x, y, exceptId) {
  for (let i = els.length - 1; i >= 0; i--) {
    const el = els[i];
    if (el.id === exceptId || el.locked || !canBind(el)) continue;
    const pts = outline(el);
    if ((el.type !== "frame" && insidePolygon(x, y, pts)) || outlineDistance(x, y, pts, true) < 15) return el;
  }
  return null;
}

/** Where a line from `toward` to the shape's middle meets the shape, with a small gap. */
export function edgePoint(el, [tx, ty], gap = 6) {
  const [cx, cy] = center(el);
  const len = Math.hypot(tx - cx, ty - cy);
  if (!len) return [cx, cy];
  const ux = (tx - cx) / len;
  const uy = (ty - cy) / len;
  const pts = outline(el);
  let best = 0;
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[(i + 1) % pts.length];
    const ex = bx - ax;
    const ey = by - ay;
    const det = ex * uy - ey * ux;
    if (Math.abs(det) < 1e-9) continue;
    const t = (ex * (ay - cy) - ey * (ax - cx)) / det;
    const s = (ux * (ay - cy) - uy * (ax - cx)) / det;
    if (t > best && s >= -1e-9 && s <= 1 + 1e-9) best = t;
  }
  return [cx + ux * (best + gap), cy + uy * (best + gap)];
}

/** Move the ends of attached arrows to follow their shapes, and drop links to deleted ones. */
export function rebind(els) {
  if (!els.some((el) => el.startBinding || el.endBinding)) return els;
  const byId = new Map(els.map((el) => [el.id, el]));
  return els.map((el) => {
    if (!el.startBinding && !el.endBinding) return el;
    const s = byId.get(el.startBinding);
    const e = byId.get(el.endBinding);
    const pts = el.points.map(([x, y]) => [x + el.x, y + el.y]);
    const n = pts.length - 1;
    const first = pts[0];
    const last = pts[n];
    if (s) pts[0] = edgePoint(s, n > 1 ? pts[1] : e ? center(e) : last);
    if (e) pts[n] = edgePoint(e, n > 1 ? pts[n - 1] : s ? center(s) : first);
    const moved = Math.hypot(pts[0][0] - first[0], pts[0][1] - first[1]) + Math.hypot(pts[n][0] - last[0], pts[n][1] - last[1]);
    if (moved < 0.01 && !s === !el.startBinding && !e === !el.endBinding) return el;
    return { ...withPoints(el, pts), startBinding: s ? s.id : null, endBinding: e ? e.id : null };
  });
}

// ---------------------------------------------------------------- text

let measureContext;
export const fontOf = (el) => `${el.fontSize}px ${FONTS[el.fontFamily] || FONTS.hand}`;

function textWidth(text, el) {
  measureContext ??= document.createElement("canvas").getContext("2d");
  measureContext.font = fontOf(el);
  return measureContext.measureText(text).width;
}

export function measureText(text, el) {
  const lines = text.split("\n");
  return { width: Math.max(1, ...lines.map((l) => textWidth(l, el))), height: lines.length * el.fontSize * LINE_HEIGHT };
}

export function wrapText(text, el, maxWidth, widthOf = textWidth) {
  const out = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/(\s+)/)) {
      if (widthOf(line + word, el) <= maxWidth || !word.trim()) { line += word; continue; }
      if (line.trim()) out.push(line.trimEnd());
      line = "";
      for (const ch of word) {
        if (line && widthOf(line + ch, el) > maxWidth) { out.push(line); line = ""; }
        line += ch;
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

/** The space a shape leaves for its label. */
export function labelArea(el) {
  if (el.type === "arrow") return { width: 180, height: Infinity };
  const k = el.type === "diamond" ? 0.5 : el.type === "ellipse" ? Math.SQRT1_2 : 1;
  return { width: Math.max(20, el.width * k - LABEL_PADDING * 2), height: el.height * k - LABEL_PADDING * 2, k };
}

function pathMiddle(el) {
  const path = drawnPath(el);
  const lengths = path.slice(1).map((p, i) => Math.hypot(p[0] - path[i][0], p[1] - path[i][1]));
  let half = lengths.reduce((a, b) => a + b, 0) / 2;
  for (let i = 0; i < lengths.length; i++) {
    if (half <= lengths[i]) {
      const t = lengths[i] ? half / lengths[i] : 0;
      return [path[i][0] + (path[i + 1][0] - path[i][0]) * t, path[i][1] + (path[i + 1][1] - path[i][1]) * t];
    }
    half -= lengths[i];
  }
  return path[0];
}

export const labelCenter = (el) => (el.type === "arrow" ? pathMiddle(el) : [el.width / 2, el.height / 2]);

/** Every line of text an element shows: {text, x, y, align}, relative to its origin. y is the line's middle. */
function textLines(el) {
  const lh = el.fontSize * LINE_HEIGHT;
  if (el.type === "text") {
    const x = el.textAlign === "center" ? el.width / 2 : el.textAlign === "right" ? el.width : 0;
    return el.text.split("\n").map((text, i) => ({ text, x, y: lh * (i + 0.5), align: el.textAlign }));
  }
  if (!el.label) return [];
  const lines = wrapText(el.label, el, labelArea(el).width);
  const [cx, cy] = labelCenter(el);
  return lines.map((text, i) => ({ text, x: cx, y: cy + lh * (i + 0.5 - lines.length / 2), align: "center" }));
}

// ---------------------------------------------------------------- shapes

const isFilled = (el) => el.backgroundColor && el.backgroundColor !== "transparent" && isClosed(el);

function roughOptions(el) {
  const dash =
    el.strokeStyle === "dashed" ? [8, 8 + el.strokeWidth] : el.strokeStyle === "dotted" ? [1.5, 6 + el.strokeWidth] : undefined;
  // Tiny shapes look broken at full roughness.
  const size = Math.max(el.width, el.height);
  const damp = size < 20 ? 3 : size < 50 ? 1.5 : 1;
  return {
    seed: el.seed,
    stroke: el.strokeColor,
    strokeWidth: dash ? el.strokeWidth + 0.5 : el.strokeWidth,
    roughness: el.roughness / damp,
    preserveVertices: el.roughness < 2,
    ...(dash && { strokeLineDash: dash, disableMultiStroke: true }),
    ...(isFilled(el) && { fill: el.backgroundColor, fillStyle: el.fillStyle, fillWeight: el.strokeWidth / 2, hachureGap: el.strokeWidth * 4 }),
  };
}

/** SVG path through `pts` with its corners rounded by up to `radius`. */
function roundedPath(pts, radius, closed) {
  const n = pts.length;
  const at = (i) => pts[(i + n) % n];
  const toward = (a, b, r) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const t = Math.min(0.5, r / len);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  let d = "";
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) { d += `${i ? "L" : "M"}${at(i).join(" ")}`; continue; }
    const p = at(i);
    d += `${d ? "L" : "M"}${toward(p, at(i - 1), radius).join(" ")}Q${p.join(" ")} ${toward(p, at(i + 1), radius).join(" ")}`;
  }
  return closed ? d + "Z" : d;
}

function arrowHead(el, kind, path, options) {
  const tip = path[0];
  let back = path[path.length - 1];
  for (const p of path) if (Math.hypot(p[0] - tip[0], p[1] - tip[1]) > 12) { back = p; break; }
  const angle = Math.atan2(back[1] - tip[1], back[0] - tip[0]);
  const total = Math.hypot(back[0] - tip[0], back[1] - tip[1]) || 1;
  const long = path.length > 2 ? 100 : total;
  const size = Math.min(kind === "arrow" ? 25 : 15, long / 2) * (0.7 + el.strokeWidth * 0.15);
  const at = (a, r = size) => [tip[0] + Math.cos(angle + a) * r, tip[1] + Math.sin(angle + a) * r];
  const plain = { ...options, fill: undefined, strokeLineDash: undefined, roughness: Math.min(1, options.roughness) };
  const solid = { ...plain, fill: el.strokeColor, fillStyle: "solid" };
  if (kind === "bar") return [gen.line(...at(Math.PI / 2, size / 2), ...at(-Math.PI / 2, size / 2), plain)];
  if (kind === "dot") return [gen.circle(...tip, size * 0.8, solid)];
  const a = at(kind === "arrow" ? 0.35 : 0.44);
  const b = at(kind === "arrow" ? -0.35 : -0.44);
  if (kind === "triangle") return [gen.polygon([tip, a, b], solid)];
  return [gen.line(...a, ...tip, plain), gen.line(...b, ...tip, plain)];
}

const shapeCache = new WeakMap();

/** Rough.js drawables for an element, relative to its origin. */
export function shapesOf(el) {
  let shapes = shapeCache.get(el);
  if (shapes) return shapes;
  const o = roughOptions(el);
  const { width: w, height: h } = el;
  shapes = [];
  switch (el.type) {
    case "rectangle":
    case "note": {
      const options = el.type === "note" ? { ...o, stroke: el.backgroundColor, fillStyle: "solid" } : o;
      shapes = [el.round ? gen.path(roundedPath([[0, 0], [w, 0], [w, h], [0, h]], Math.min(32, Math.min(w, h) / 4), true), options) : gen.rectangle(0, 0, w, h, options)];
      break;
    }
    case "diamond": {
      const pts = localOutline(el);
      shapes = [el.round ? gen.path(roundedPath(pts, Math.min(32, Math.min(w, h) / 4), true), o) : gen.polygon(pts, o)];
      break;
    }
    case "ellipse":
      shapes = [gen.ellipse(w / 2, h / 2, w, h, { ...o, curveFitting: 1 })];
      break;
    case "line":
    case "arrow": {
      const path = drawnPath(el);
      if (el.type === "arrow" && el.arrowType === "elbow") shapes = [gen.path(roundedPath(path, 16, false), o)];
      else if (isCurved(el)) shapes = [gen.curve(el.points, o)];
      else shapes = [isClosed(el) ? gen.polygon(el.points, o) : gen.linearPath(el.points, o)];
      if (el.type === "arrow") {
        if (el.endArrowhead) shapes.push(...arrowHead(el, el.endArrowhead, [...path].reverse(), o));
        if (el.startArrowhead) shapes.push(...arrowHead(el, el.startArrowhead, path, o));
      }
      break;
    }
    case "freedraw":
      if (isFilled(el)) shapes = [gen.polygon(el.points.map((p) => [p[0], p[1]]), { ...o, stroke: "none" })];
      break;
  }
  shapeCache.set(el, shapes);
  return shapes;
}

const inkCache = new WeakMap();

/** SVG path of a pen stroke. */
export function inkPath(el) {
  let d = inkCache.get(el);
  if (d) return d;
  const variable = el.pressure === "variable";
  const pts = getStroke(el.points, {
    size: el.strokeWidth * (variable ? 4.25 : 2),
    thinning: variable ? 0.6 : 0,
    smoothing: 0.5,
    streamline: 0.5,
    simulatePressure: !el.points.some((p) => p[2] > 0 && p[2] !== 0.5),
    last: true,
  });
  if (!pts.length) return "";
  const mid = (a, b) => `${((a[0] + b[0]) / 2).toFixed(2)} ${((a[1] + b[1]) / 2).toFixed(2)}`;
  d = `M${mid(pts[pts.length - 1], pts[0])}`;
  pts.forEach((p, i) => (d += `Q${p[0].toFixed(2)} ${p[1].toFixed(2)} ${mid(p, pts[(i + 1) % pts.length])}`));
  d += "Z";
  inkCache.set(el, d);
  return d;
}

// ---------------------------------------------------------------- drawing

const images = new Map();

export function imageFor(src, onLoad) {
  let img = images.get(src);
  if (!img) {
    img = new Image();
    img.onload = () => onLoad?.();
    img.src = src;
    images.set(src, img);
  }
  return img;
}

export const DARK_FILTER = "invert(93%) hue-rotate(180deg)";

export function drawElement(ctx, rc, el, { alpha = 1, dark = false, paper = null, onLoad, showFrames = true } = {}) {
  const [cx, cy] = center(el);
  ctx.save();
  ctx.globalAlpha = ((el.opacity ?? 100) / 100) * alpha;
  ctx.translate(cx, cy);
  ctx.rotate(el.angle || 0);
  ctx.translate(el.x - cx, el.y - cy);
  if (el.type === "image") {
    const img = imageFor(el.src, onLoad);
    if (img.complete && img.naturalWidth) {
      if (dark) ctx.filter = DARK_FILTER; // cancels the whole-canvas filter, so photos keep their colours
      ctx.drawImage(img, 0, 0, el.width, el.height);
      ctx.filter = "none";
    } else {
      ctx.fillStyle = "#e9ecef";
      ctx.fillRect(0, 0, el.width, el.height);
    }
  } else if (el.type === "frame") {
    if (showFrames) {
      ctx.strokeStyle = "#bbb";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(0, 0, el.width, el.height, 8);
      ctx.stroke();
      ctx.fillStyle = "#999";
      ctx.font = `14px ${FONTS.sans}`;
      ctx.textBaseline = "alphabetic";
      ctx.fillText(el.label || "Frame", 0, -8);
    }
  } else if (el.type === "embed") {
    ctx.fillStyle = "#f8f9fa";
    ctx.strokeStyle = "#adb5bd";
    ctx.beginPath();
    ctx.roundRect(0, 0, el.width, el.height, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#495057";
    ctx.font = `14px ${FONTS.sans}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(el.url || "", el.width / 2, el.height / 2, el.width - 16);
  } else {
    if (el.type === "note") {
      ctx.save();
      ctx.shadowColor = dark ? "rgba(255,255,255,.22)" : "rgba(0,0,0,.22)"; // dark mode inverts the canvas
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 4;
      ctx.fillStyle = el.backgroundColor;
      ctx.beginPath();
      ctx.roundRect(2, 2, Math.max(0, el.width - 4), Math.max(0, el.height - 4), el.round ? 12 : 0);
      ctx.fill();
      ctx.restore();
    }
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const shape of shapesOf(el)) rc.draw(shape);
    if (el.type === "freedraw") {
      ctx.fillStyle = el.strokeColor;
      ctx.fill(new Path2D(inkPath(el)));
    }
  }
  if (el.type === "text" || (el.label && el.type !== "frame")) {
    const lines = textLines(el);
    ctx.font = fontOf(el);
    ctx.textBaseline = "middle";
    if (el.type === "arrow" && paper) {
      const width = Math.max(...lines.map((l) => ctx.measureText(l.text).width)) + 12;
      const height = lines.length * el.fontSize * LINE_HEIGHT + 4;
      const [mx, my] = labelCenter(el);
      ctx.fillStyle = paper;
      ctx.fillRect(mx - width / 2, my - height / 2, width, height);
    }
    ctx.fillStyle = el.strokeColor;
    for (const l of lines) {
      ctx.textAlign = l.align;
      ctx.fillText(l.text, l.x, l.y);
    }
  }
  ctx.restore();
}

const SVG = "http://www.w3.org/2000/svg";

export function elementToSvg(rsvg, el) {
  const node = (name, attrs, text) => {
    const n = document.createElementNS(SVG, name);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (text != null) n.textContent = text;
    return n;
  };
  const [cx, cy] = center(el);
  const g = node("g", {
    transform: `translate(${el.x} ${el.y}) rotate(${((el.angle || 0) * 180) / Math.PI} ${cx - el.x} ${cy - el.y})`,
    opacity: (el.opacity ?? 100) / 100,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  });
  if (el.type === "image") g.append(node("image", { href: el.src, width: el.width, height: el.height, preserveAspectRatio: "none", class: "photo" }));
  else if (el.type === "frame") {
    g.append(node("rect", { width: el.width, height: el.height, rx: 8, fill: "none", stroke: "#bbb", "stroke-width": 2 }));
    g.append(node("text", { x: 0, y: -8, fill: "#999", "font-size": 14, "font-family": FONTS.sans }, el.label || "Frame"));
  } else if (el.type === "embed") {
    g.append(node("rect", { width: el.width, height: el.height, rx: 8, fill: "#f8f9fa", stroke: "#adb5bd" }));
    g.append(node("text", { x: el.width / 2, y: el.height / 2, "text-anchor": "middle", fill: "#495057", "font-size": 14, "font-family": FONTS.sans }, el.url));
  } else {
    for (const shape of shapesOf(el)) g.append(rsvg.draw(shape));
    if (el.type === "freedraw") g.append(node("path", { d: inkPath(el), fill: el.strokeColor }));
  }
  if (el.type !== "frame") {
    for (const l of textLines(el)) {
      const anchor = { left: "start", center: "middle", right: "end" }[l.align];
      g.append(node("text", { x: l.x, y: l.y, "text-anchor": anchor, "dominant-baseline": "central", fill: el.strokeColor, "font-size": el.fontSize, "font-family": FONTS[el.fontFamily] || FONTS.hand, "xml:space": "preserve" }, l.text));
    }
  }
  return g;
}

// ---------------------------------------------------------------- draw to shape

/** Guess the shape a pen stroke was meant to be. */
export function recognize(points) {
  const b = extent(points);
  const w = b.x2 - b.x1;
  const h = b.y2 - b.y1;
  const size = Math.hypot(w, h);
  const a = points[0];
  const z = points[points.length - 1];
  if (Math.hypot(a[0] - z[0], a[1] - z[1]) > size * 0.3) {
    const off = Math.max(...points.map((p) => segmentDistance(p[0], p[1], a, z)));
    return off < size * 0.12 ? { type: "line", points: [a, z] } : null;
  }
  // Closed: how far the stroke strays from each ideal outline decides.
  const base = { x: b.x1, y: b.y1, width: w, height: h };
  const stray = (type) => {
    const pts = localOutline({ type, ...base }).map(([x, y]) => [x + b.x1, y + b.y1]);
    return points.reduce((sum, p) => sum + outlineDistance(p[0], p[1], pts, true), 0);
  };
  const type = ["rectangle", "ellipse", "diamond"].map((k) => [stray(k), k]).sort((p, q) => p[0] - q[0])[0][1];
  return { type, ...base };
}
