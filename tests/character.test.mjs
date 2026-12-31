import test from "node:test";
import assert from "node:assert/strict";
import { createKit, checkAsset } from "../src/engine/kit.mjs";

test("torso splits the profile between hip and chest bones with an overlapping waist", () => {
	const k = createKit("torso");
	k.bone("hips", [0, 0, 0]);
	k.bone("chest", [0, 0.4, 0], { parent: "hips" });
	k.mat("skin", "skin", "#ffaa99");
	const dims = { hips: "hips", chest: "chest", material: "skin", shoulder: .6, waist: .4, pelvis: .55, height: 1 };
	k.torso(dims);
	const [lower, upper] = k.asset.shapes;
	assert.equal(lower.bone, "hips");
	assert.equal(upper.bone, "chest");
	assert.ok(lower.prim.profile.at(-1)[1] > upper.prim.profile[0][1]);
	assert.equal(upper.prim.profile[4][0], .3);
	assert.deepEqual(checkAsset(k.asset), []);
	assert.throws(() => k.torso({ ...dims, waist: 0 }));
});

test("pixelMark keeps shared anchors and splits a drawing into material masks", () => {
	const k = createKit("face");
	k.mat("ink", "flat", "#110022");
	k.mat("light", "flat", "#ffffff");
	k.pixelMark("head", "face", [0, 1, 0.2], ["xx", ".w"], { x: "ink", w: "light" }, { lod: [36, 64] });
	assert.deepEqual(k.asset.shapes.map(s => s.landmark_mask), [["##", ".."], ["..", ".#"]]);
	for (const s of k.asset.shapes) {
		assert.deepEqual(s.landmark, [2, 2]);
		assert.deepEqual(s.lod, [36, 64]);
		assert.equal(s.part, "face");
	}
	for (const rows of [[], ["."], ["xx", "x"], ["?"], ["x".repeat(33)]])
		assert.throws(() => k.pixelMark("head", "face", [0, 0, 0], rows, { x: "ink" }));
	assert.equal(k.asset.shapes.length, 2);
});
