import { test } from "node:test";
import assert from "node:assert/strict";
import { pixelate, subjectMask } from "../src/app/pixelate.js";

// A light background with a figure: a red body and a blue head, and a light patch inside the body that must stay
function picture() {
	const w = 200;
	const h = 200;
	const px = new Uint8ClampedArray(w * h * 4);
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			let c = [240, 238, 232];
			if (x >= 70 && x < 130 && y >= 80 && y < 190) c = [200, 40, 40];
			if (x >= 90 && x < 110 && y >= 120 && y < 140) c = [240, 238, 232];
			if ((x - 100) ** 2 + (y - 50) ** 2 < 30 ** 2) c = [40, 60, 200];
			px.set([...c, 255], (y * w + x) * 4);
		}
	return { px, w, h };
}
const hex = (d, i) => `#${[0, 1, 2].map((k) => d[i * 4 + k].toString(16).padStart(2, "0")).join("")}`;

test("the background joined to the border is left out, a light patch inside the figure is kept", () => {
	const { px, w, h } = picture();
	const fg = subjectMask(px, w, h);
	assert.equal(fg[0], 0);
	assert.equal(fg[100 * w + 100], 1);
	assert.equal(fg[130 * w + 100], 1);
});

test("the figure fills the frame to the given fraction, stands on the ground line and uses only the palette", () => {
	const { px, w, h } = picture();
	const colors = ["#1a1c2c", "#b13e53", "#3b5dc9", "#f4f4f4", "#5d275d", "#29366f"];
	const s = pixelate(px, w, h, { height: 32, colors });
	assert.equal(s.w, 32);
	let top = 32;
	let bottom = -1;
	for (let i = 0; i < 32 * 32; i++) {
		if (!s.data[i * 4 + 3]) continue;
		assert.ok(colors.includes(hex(s.data, i)), hex(s.data, i));
		top = Math.min(top, (i / 32) | 0);
		bottom = Math.max(bottom, (i / 32) | 0);
	}
	assert.equal(bottom - top + 1, Math.round(0.8 * 32));
	assert.equal(bottom, Math.round(0.9 * 32) - 1);
	// Corners of the frame stay empty
	assert.equal(s.data[3], 0);
});

test("without a palette the colors come from the picture, and an empty picture gives nothing", () => {
	const { px, w, h } = picture();
	const s = pixelate(px, w, h, { height: 24 });
	const used = new Set();
	for (let i = 0; i < 24 * 24; i++) if (s.data[i * 4 + 3]) used.add(hex(s.data, i));
	assert.ok(used.size >= 3 && used.size <= 32);
	assert.equal(pixelate(new Uint8ClampedArray(40 * 40 * 4).fill(255), 40, 40, { height: 16 }), null);
});
