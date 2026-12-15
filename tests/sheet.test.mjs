import { test } from "node:test";
import assert from "node:assert/strict";
import { packCols, framePos, sheetSize, SHEET_MAX } from "../src/app/sheet.js";

test("Sheet layout: wide sheets wrap into rows; sheets without cols stay one row", () => {
	const m = { w: 100, h: 3, frames: 200 };
	m.cols = packCols(m.w, m.frames);
	assert.equal(m.cols, Math.floor(SHEET_MAX / 100));
	assert.ok(sheetSize(m).width <= SHEET_MAX);
	assert.deepEqual(framePos(m, m.cols + 1), { x: 100, y: 3 });
	assert.deepEqual(framePos({ w: 100, h: 3, frames: 200 }, 5), { x: 500, y: 0 });
});
