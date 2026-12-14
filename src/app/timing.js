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
