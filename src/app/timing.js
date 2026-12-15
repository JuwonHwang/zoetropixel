// Timing of one animation (frames setting of the animation stage).
// frames: the file's overrides { fps, per: { anim: { sec, fps } } }; base: { anim: { frames, fps } }, what the model's clip has.
// Per-animation values come first, then the all-motions fps, then the model's own. Frame count = time × fps.
// Before an animation exists it has no base, so values the user has not set are null (the agent chooses them)
export const MAX_FRAMES = 64;
export const frameCount = (sec, fps) => Math.max(1, Math.min(MAX_FRAMES, Math.round(sec * fps)));
export function timingOf(frames, base, a) {
	const o = frames?.per?.[a] ?? {}, b = base?.[a];
	const fps = o.fps ?? frames?.fps ?? b?.fps ?? null;
	const sec = o.sec ?? (b ? b.frames / b.fps : null);
	return { fps, sec, n: fps != null && sec != null ? frameCount(sec, fps) : null };
}
// The fps for all motions is set for every motion: each motion's own fps goes, its length stays.
// fps null clears it; then every motion has the fps of its clip again
export function withAllFps(frames, fps) {
	const per = {};
	for (const [a, o] of Object.entries(frames?.per ?? {})) {
		const { fps: _, ...rest } = o;
		if (Object.keys(rest).length) per[a] = rest;
	}
	return fps == null && !Object.keys(per).length ? null : { fps, per };
}
// What a plan puts for one motion x ({ sec, fps } it proposes): values the user set by hand stay, those of the motion
// (mine: { sec, fps } marked "user") and the fps for all motions (allFps). null: nothing of its own
export function planTiming(cur, x, mine, allFps) {
	const o = mine.sec || mine.fps ? { ...cur } : {};
	if (+x.sec > 0 && !mine.sec) o.sec = Math.max(0.05, Math.min(10, Math.round(+x.sec * 100) / 100));
	if (+x.fps > 0 && !mine.fps && allFps == null) o.fps = Math.max(1, Math.min(60, Math.round(+x.fps)));
	return Object.keys(o).length ? o : null;
}
