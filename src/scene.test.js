// Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import * as S from "./scene.js";
import { changesBetween, travel } from "./board.js";
import { importKey, parseRoom, randomCode, seal, unseal } from "./room.js";
import { addPngText, parseFlowchart, readDrawing, readPngText, writeDrawing } from "./files.js";

const shape = (extra) => ({
  id: "a", type: "rectangle", x: 0, y: 0, width: 100, height: 50, angle: 0, seed: 1, strokeColor: "#1e1e1e", backgroundColor: "transparent",
  fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, round: true, opacity: 100, label: "", ...extra,
});

test("an empty shape is hit on its outline only, a filled one anywhere", () => {
  assert.equal(S.hit(shape(), 50, 25), false);
  assert.equal(S.hit(shape(), 0, 25), true);
  assert.equal(S.hit(shape({ backgroundColor: "#ffc9c9" }), 50, 25), true);
});

test("rotation is respected by hits and bounds", () => {
  const el = shape({ angle: Math.PI / 2 });
  assert.equal(S.hit(el, 25, 25), true); // left side is now at x = 25
  const b = S.bounds([el]);
  assert.ok(Math.abs(b.x1 - 25) < 1e-6 && Math.abs(b.y2 - 75) < 1e-6);
});

test("resizing past the opposite side mirrors the box without a negative size", () => {
  const r = S.rescale(shape(), { x1: 0, y1: 0, x2: 100, y2: 50 }, { x1: 0, y1: 0, x2: -50, y2: 50 });
  assert.deepEqual([r.x, r.width], [-50, 50]);
});

test("attached arrows follow their shapes and let go of deleted ones", () => {
  const a = shape();
  const b = shape({ id: "b", x: 300 });
  const arrow = { ...S.withPoints(shape({ id: "c", type: "arrow", arrowType: "sharp" }), [[0, 0], [1, 1]]), startBinding: "a", endBinding: "b" };
  const [, , c] = S.rebind([a, b, arrow]);
  assert.ok(Math.abs(c.x - 106) < 1e-6 && Math.abs(c.x + c.points[1][0] - 294) < 1e-6);
  const [, gone] = S.rebind([a, c]);
  assert.equal(gone.endBinding, null);
});

test("text wraps by word and splits words that don't fit", () => {
  const width = (s) => s.length;
  assert.deepEqual(S.wrapText("one two three", {}, 7, width), ["one two", "three"]);
  assert.deepEqual(S.wrapText("abcdefgh", {}, 3, width), ["abc", "def", "gh"]);
});

test("pen strokes are recognised as shapes", () => {
  const along = (pts) => pts.flatMap((p, i) => (i ? Array.from({ length: 10 }, (_, k) => [pts[i - 1][0] + ((p[0] - pts[i - 1][0]) * k) / 10, pts[i - 1][1] + ((p[1] - pts[i - 1][1]) * k) / 10]) : []));
  assert.equal(S.recognize(along([[0, 0], [100, 0], [100, 80], [0, 80], [0, 0]])).type, "rectangle");
  assert.equal(S.recognize(along([[50, 0], [100, 40], [50, 80], [0, 40], [50, 0]])).type, "diamond");
  assert.equal(S.recognize(Array.from({ length: 40 }, (_, i) => [Math.cos(i / 6.3) * 50, Math.sin(i / 6.3) * 50])).type, "ellipse");
  assert.equal(S.recognize([[0, 0], [50, 2], [100, 0]]).type, "line");
});

test("drawings survive saving, and bad data is dropped", () => {
  const back = readDrawing(JSON.parse(writeDrawing([shape()], "#ffffff")));
  assert.equal(back.elements[0].width, 100);
  const bad = readDrawing({ elements: [null, { type: "script" }, { type: "image", src: "https://x.test/a.png" }, { type: "embed", url: "javascript:alert(1)" }, { type: "rectangle", x: "no", strokeColor: "url(x)" }] });
  assert.equal(bad.elements.length, 1);
  assert.equal(bad.elements[0].strokeColor, "#1e1e1e");
  assert.throws(() => readDrawing({}));
});

test("files from the original keep their labels and arrow links", () => {
  const { elements } = readDrawing({
    elements: [
      { id: "r", type: "rectangle", x: 0, y: 0, width: 90, height: 40, roundness: { type: 3 } },
      { id: "t", type: "text", containerId: "r", text: "Hi", fontFamily: 5, fontSize: 28 },
      { id: "w", type: "arrow", points: [[0, 0], [10, 10]], startBinding: { elementId: "r" }, endArrowhead: "arrow" },
    ],
  });
  assert.equal(elements.length, 2);
  assert.deepEqual([elements[0].label, elements[0].fontSize, elements[0].round, elements[1].startBinding], ["Hi", 28, true, "r"]);
});

test("a PNG carries its drawing data", () => {
  const end = [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130];
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, ...end]);
  const json = JSON.stringify({ label: "é✓" });
  const out = addPngText(png, json);
  assert.deepEqual([...out.slice(-12)], end);
  assert.deepEqual(JSON.parse(readPngText(out)), { label: "é✓" });
  assert.equal(readPngText(png), null);
});

test("flowchart text becomes nodes and arrows", () => {
  const { nodes, edges, sideways } = parseFlowchart("graph LR\nA[Start] --> B{OK?}\nB -->|yes| C((Done))\nB -. x .-> A\nC --> A");
  assert.equal(sideways, true);
  assert.deepEqual(nodes.map((n) => n.type), ["rectangle", "diamond", "ellipse"]);
  assert.deepEqual(nodes.map((n) => n.level), [0, 1, 2]); // links looping back are ignored
  assert.deepEqual(edges.map((e) => [e.from, e.to, e.label]), [["A", "B", ""], ["B", "C", "yes"], ["C", "A", ""]]);
  assert.throws(() => parseFlowchart("hello"));
});

test("moving one element in the pile renumbers only that one", () => {
  const pile = S.withOrder(["a", "b", "c"].map((id) => shape({ id })));
  assert.deepEqual(pile.map((el) => el.z), [1, 2, 3]);
  assert.equal(S.withOrder(pile), pile);
  const [a, b, c] = pile;
  for (const order of [[b, c, a], [c, a, b], [a, c, b]]) {
    const next = S.withOrder(order);
    assert.deepEqual([...next].sort(S.byOrder).map((el) => el.id), order.map((el) => el.id));
    assert.equal(next.filter((el) => !pile.includes(el)).length, 1);
  }
  // Two people adding at once get the same number; everyone still sorts them the same way.
  assert.deepEqual([shape({ id: "y", z: 4 }), shape({ id: "x", z: 4 })].sort(S.byOrder).map((el) => el.id), ["x", "y"]);
});

test("undo takes back only your own edit", () => {
  const [a, b] = S.withOrder([shape({ id: "a" }), shape({ id: "b" })]);
  const moved = { ...a, x: 50 };
  const step = changesBetween([a, b], [moved, b]);
  assert.deepEqual([...step.keys()], ["a"]);
  const theirs = { ...b, x: 9 };
  const recoloured = { ...moved, strokeColor: "#e03131" };
  const undone = travel([recoloured, theirs], step, 0);
  assert.deepEqual(undone, [{ ...a, strokeColor: "#e03131" }, theirs]);
  assert.deepEqual(travel(undone, step, 1), [recoloured, theirs]);
  assert.deepEqual(travel([theirs], step, 0), [theirs]); // removed by someone else: stays removed
  assert.deepEqual(travel([a, b], changesBetween([a, b], [b]), 0).map((el) => el.id), ["a", "b"]);
});

test("room contents only open with the room's key", async () => {
  const [mine, other] = await Promise.all([importKey(randomCode()), importKey(randomCode())]);
  const sealed = await seal(mine, { label: "Привет" });
  assert.ok(!sealed.includes("label"));
  assert.deepEqual(await unseal(mine, sealed), { label: "Привет" });
  await assert.rejects(unseal(other, sealed));
  const [id, code] = [randomCode(), randomCode()];
  assert.deepEqual({ ...parseRoom(`#room=${id},${code}`) }, { id, code });
  assert.equal(parseRoom("#room=../x,y"), null);
});
