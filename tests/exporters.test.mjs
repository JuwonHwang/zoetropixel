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

// A sheet as the engine pipeline stores it: tags carry the direction angle, the loop setting and the frame rate
function engineSheet() {
	const w = 2, h = 2, per = 3, frames = per * 4;
	const tag = (name, i, angle, loop) => ({ name, from: i * per, to: i * per + per - 1, angle, clip: name.split("_")[0], dir: name.split("_")[1], loop, fps: 12 });
	return { w, h, frames, ms: Array(frames).fill(83.333), tags: [tag("idle_s", 0, 0, true), tag("idle_w", 1, 90, true), tag("jump_s", 2, 0, false), tag("jump_w", 3, 90, false)], rgba: new Uint8ClampedArray(w * frames * h * 4) };
}

test("PNG sheet · JSON of an engine version: direction, frames, fps, length and loop per animation", () => {
	const s = engineSheet();
	const sel = pickFrames(s, ["idle", "jump"], ["s", "w"]);
	const meta = JSON.parse(sheetJson(s, sel, "frog.png"));
	assert.deepEqual(meta.directions, [{ key: "s", angle: 0 }, { key: "w", angle: 90 }]);
	assert.equal(meta.animations.length, 4);
	assert.deepEqual(meta.animations[3], { name: "jump_w", clip: "jump", direction: "w", angle: 90, from: 9, to: 11, frames: 3, fps: 12, durationMs: 250, loop: false });
	assert.equal(meta.animations[0].loop, true);
	assert.equal(meta.frames.length, 12);
	assert.deepEqual(meta.tags[2], { name: "jump_s", from: 6, to: 8 });
	// only one clip, one direction
	const one = JSON.parse(sheetJson(s, pickFrames(s, ["jump"], ["w"]), "frog.png"));
	assert.deepEqual(one.animations.map((a) => [a.name, a.from, a.to, a.loop]), [["jump_w", 0, 2, false]]);
	// a still: one frame per direction, no playback
	const still = JSON.parse(sheetJson(s, pickFrames(s, [], ["s", "w"]), "frog.png"));
	assert.deepEqual(still.animations.map((a) => [a.name, a.frames, a.fps, a.loop]), [["s", 1, 0, false], ["w", 1, 0, false]]);
});

test("Godot SpriteFrames: a motion that plays once is not set to loop", async () => {
	const { toSpriteFrames } = await import("../src/app/exporters.js");
	const s = engineSheet();
	const tres = toSpriteFrames(s, pickFrames(s, ["idle", "jump"], ["s"]), { image: "frog.png" });
	assert.match(tres, /"loop": true,\n"name": &"idle_s"/);
	assert.match(tres, /"loop": false,\n"name": &"jump_s"/);
});

test("Engine sheets carry the origin the engine drew them with into the JSON and the Godot resource", async () => {
	const { toSpriteFrames } = await import("../src/app/exporters.js");
	const s = { ...engineSheet(), engine: { pivot: [16, 24.5], span: 5.25 } };
	const meta = JSON.parse(sheetJson(s, pickFrames(s, ["idle"], ["s"]), "frog.png"));
	assert.deepEqual([meta.pivot, meta.span], [[16, 24.5], 5.25]);
	assert.match(toSpriteFrames(s, pickFrames(s, ["idle"], ["s"]), { image: "frog.png" }), /\nmetadata\/pivot = Vector2\(16, 24\.5\)\n$/);
	// a sheet without engine data has no origin
	assert.equal(JSON.parse(sheetJson(engineSheet(), pickFrames(engineSheet(), ["idle"], ["s"]), "frog.png")).pivot, undefined);
});
