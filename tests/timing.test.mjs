import { test } from "node:test";
import assert from "node:assert/strict";
import { timingOf } from "../src/app/timing.js";

const base = { walk: { frames: 8, fps: 10 } };

test("timing: a made motion falls back to what the model was made with", () => {
	assert.deepEqual(timingOf(null, base, "walk"), { fps: 10, sec: 0.8, n: 8 });
	assert.deepEqual(timingOf({ fps: 20, per: {} }, base, "walk"), { fps: 20, sec: 0.8, n: 16 });
	assert.deepEqual(timingOf({ fps: 20, per: { walk: { fps: 5 } } }, base, "walk"), { fps: 5, sec: 0.8, n: 4 });
});

test("timing: a motion not made yet has only what the user set", () => {
	assert.deepEqual(timingOf(null, base, "idle"), { fps: null, sec: null, n: null });
	assert.deepEqual(timingOf({ fps: 12, per: {} }, base, "idle"), { fps: 12, sec: null, n: null });
	assert.deepEqual(timingOf({ fps: null, per: { idle: { sec: 0.5, fps: 12 } } }, base, "idle"), { fps: 12, sec: 0.5, n: 6 });
});
