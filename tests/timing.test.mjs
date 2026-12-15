import { test } from "node:test";
import assert from "node:assert/strict";
import { planTiming, timingOf, withAllFps } from "../src/app/timing.js";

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

test("timing: the fps for all motions applies to every motion, also to one the plan gave its own fps", () => {
	// as a plan leaves it: idle 8 fps, cast 12 fps and a length
	const planned = { fps: null, per: { idle: { sec: 1, fps: 8 }, cast: { sec: 0.8, fps: 12 } } };
	const all = withAllFps(planned, 24);
	assert.deepEqual(all, { fps: 24, per: { idle: { sec: 1 }, cast: { sec: 0.8 } } });
	assert.deepEqual(timingOf(all, null, "idle"), { fps: 24, sec: 1, n: 24 });
	assert.deepEqual(timingOf(all, null, "cast"), { fps: 24, sec: 0.8, n: 19 });
	// a made motion: the clip's own fps gives way as well
	assert.deepEqual(timingOf(withAllFps({ fps: null, per: { walk: { fps: 5 } } }, 20), base, "walk"), { fps: 20, sec: 0.8, n: 16 });
	// cleared: back to the clip
	assert.equal(withAllFps({ fps: 24, per: { walk: { fps: 5 } } }, null), null);
	assert.deepEqual(timingOf(withAllFps(all, null), base, "walk"), { fps: 10, sec: 0.8, n: 8 });
});

test("timing: a plan keeps the fps for all motions and what the user set for a motion", () => {
	const x = { sec: 0.8, fps: 12 };
	assert.deepEqual(planTiming(undefined, x, {}, null), { sec: 0.8, fps: 12 });
	assert.deepEqual(planTiming(undefined, x, {}, 24), { sec: 0.8 });
	assert.deepEqual(planTiming({ fps: 6 }, x, { fps: "user" }, null), { fps: 6, sec: 0.8 });
	assert.deepEqual(planTiming({ sec: 2 }, x, { sec: "user" }, 24), { sec: 2 });
	assert.equal(planTiming(undefined, {}, {}, null), null);
});
