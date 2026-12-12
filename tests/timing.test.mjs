import { test } from "node:test";
import assert from "node:assert/strict";
import { timingOf, timingAsk } from "../src/app/timing.js";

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

test("timing: the agent is told only what the user set", () => {
	assert.equal(timingAsk(null, "idle"), "");
	assert.equal(timingAsk({ fps: 12, per: {} }, "idle"), "fps: 12");
	assert.equal(timingAsk({ fps: null, per: { idle: { sec: 0.5 } } }, "idle"), "loop time: 0.5 s");
	assert.equal(timingAsk({ fps: 8, per: { idle: { sec: 0.75 } } }, "idle"), "frames: 6, fps: 8");
});
