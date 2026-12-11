import { test } from "node:test";
import assert from "node:assert/strict";
import { pickFrames, toPix, stripRGBA, sheetJson, toGif } from "../src/app/exporters.js";

// sheet of four 2×1 frames: idle_s (0–1), idle_w (2), walk_s (3)
function sheet() {
	const w = 2, h = 1, frames = 4;
	const rgba = new Uint8ClampedArray(w * frames * h * 4);
	const put = (f, x, c) => rgba.set(c, (f * w + x) * 4);
	put(0, 0, [255, 0, 0, 255]);
	put(1, 1, [0, 0, 255, 128]);
	put(2, 0, [255, 0, 0, 255]);
	put(3, 1, [0, 255, 0, 255]);
	return { w, h, frames, ms: [100, 120, 100, 80], tags: [{ name: "idle_s", from: 0, to: 1 }, { name: "idle_w", from: 2, to: 2 }, { name: "walk_s", from: 3, to: 3 }], rgba };
}

test("collects frames in the chosen animation/direction order and renumbers tags", () => {
	const sel = pickFrames(sheet(), ["walk", "idle"], ["s", "w", "n", "e"]);
	assert.deepEqual(sel.frames.map((f) => f.src), [3, 0, 1, 2]);
	assert.deepEqual(sel.tags, [{ name: "walk_s", from: 0, to: 0 }, { name: "idle_s", from: 1, to: 2 }, { name: "idle_w", from: 3, to: 3 }]);
});

test("non-compass directions (e.g. 75°) are renamed to the nearest compass name on export", () => {
	const s = { ...sheet(), tags: [{ name: "walk_a75", from: 0, to: 1 }, { name: "walk_a285", from: 2, to: 2 }] };
	const sel = pickFrames(s, ["walk"], [{ key: "a75", name: "w" }, { key: "a285", name: "e" }]);
	assert.deepEqual(sel.tags, [{ name: "walk_w", from: 0, to: 1 }, { name: "walk_e", from: 2, to: 2 }]);
});

test(".pix: transparent is '.', alpha uses #rrggbbaa, tags are 1-based", () => {
	const s = sheet();
	const pix = toPix(s, pickFrames(s, ["idle"], ["s", "w"]));
	assert.equal(pix, ["size 2 1", "palette", ". transparent", "a #ff0000", "b #0000ff80", "tag idle_s 1 2", "tag idle_w 3 3", "frame ms=100", "a.", "frame ms=120", ".b", "frame ms=100", "a.", ""].join("\n"));
});

test("PNG sheet · JSON: frames laid out horizontally and scaled up", () => {
	const s = sheet();
	const sel = pickFrames(s, ["walk"], ["s", "sw", "w"]);
	const strip = stripRGBA(s, sel, 2);
	assert.equal(strip.w, 4);
	assert.equal(strip.h, 2);
	assert.deepEqual([...strip.rgba.slice((1 * 4 + 3) * 4, (1 * 4 + 3) * 4 + 4)], [0, 255, 0, 255]);
	const j = JSON.parse(sheetJson(s, sel, "x.png"));
	assert.deepEqual(j.frames, [{ x: 0, y: 0, ms: 80 }]);
	assert.equal(j.image, "x.png");
});

test("GIF: header and trailer follow GIF89a", () => {
	const s = sheet();
	const b = toGif(s, pickFrames(s, ["idle"], ["s", "w"]), 2);
	assert.equal(String.fromCharCode(...b.slice(0, 6)), "GIF89a");
	assert.equal(b.at(-1), 0x3b);
});

test("with no animations, one still frame per direction, tagged by direction name", () => {
	const sel = pickFrames(sheet(), [], ["w", "s"]);
	assert.deepEqual(sel.frames.map((f) => f.src), [2, 0]);
	assert.deepEqual(sel.tags, [{ name: "w", from: 0, to: 0 }, { name: "s", from: 1, to: 1 }]);
});

test("Godot SpriteFrames: one animation per tag · frame regions · normal map", async () => {
	const { toSpriteFrames } = await import("../src/app/exporters.js");
	const sh = sheet();
	const sel = pickFrames(sh, ["idle", "walk"], ["s", "w"]);
	const tres = toSpriteFrames(sh, sel, { image: "hero_albedo.png", normal: "hero_n.png" });
	assert.match(tres, /^\[gd_resource type="SpriteFrames" load_steps=\d+ format=3\]/);
	assert.match(tres, /path="hero_albedo.png"/);
	assert.match(tres, /normal_texture = ExtResource\("2"\)/);
	assert.equal(tres.match(/type="AtlasTexture"/g).length, sel.frames.length);
	assert.match(tres, /region = Rect2\(2, 0, 2, 1\)/);
	assert.deepEqual([...tres.matchAll(/"name": &"([^"]+)"/g)].map((m) => m[1]), ["idle_s", "idle_w", "walk_s"]);
	// idle_s: 100ms and 120ms → speed 10, second frame 1.2x
	assert.match(tres, /"duration": 1.2,/);
	assert.match(tres, /"speed": 10\n/);
	const plain = toSpriteFrames(sh, sel, { image: "hero.png" });
	assert.doesNotMatch(plain, /normal_texture/);
});

test("Sheet layout: wide sheets wrap into rows and round-trip", async () => {
	const { packCols, framePos, sheetSize, toGrid, fromGrid, SHEET_MAX } = await import("../src/app/sheet.js");
	const m = { w: 100, h: 3, frames: 200 };
	m.cols = packCols(m.w, m.frames);
	assert.equal(m.cols, Math.floor(SHEET_MAX / 100));
	assert.ok(sheetSize(m).width <= SHEET_MAX);
	assert.deepEqual(framePos(m, m.cols + 1), { x: 100, y: 3 });
	// Old sheets (no cols) stay one row
	assert.deepEqual(framePos({ w: 100, h: 3, frames: 200 }, 5), { x: 500, y: 0 });
	const row = new Uint8ClampedArray(m.w * m.frames * m.h * 4).map((_, i) => i % 251);
	assert.deepEqual(fromGrid(toGrid(row, m.w, m.h, m.frames, m.cols), m), row);
});
