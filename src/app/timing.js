// Loop timing of one animation (frames setting of the animation stage).
// frames: the file's overrides { fps, per: { anim: { sec, fps } } }; base: { anim: { frames, fps } }, what the model's k.anim was made with.
// Per-animation values come first, then the all-motions fps, then the model's own. Frame count = loop time × fps (voxel.js applies the same rule).
// Before an animation exists it has no base, so values the user has not set are null (the agent chooses them)
export const DEFAULT_FPS = 10;
export const MAX_FRAMES = 64;
export const frameCount = (sec, fps) => Math.max(1, Math.min(MAX_FRAMES, Math.round(sec * fps)));
export function timingOf(frames, base, a) {
	const o = frames?.per?.[a] ?? {}, b = base?.[a];
	const fps = o.fps ?? frames?.fps ?? b?.fps ?? null;
	const sec = o.sec ?? (b ? b.frames / b.fps : null);
	return { fps, sec, n: fps != null && sec != null ? frameCount(sec, fps) : null };
}
// What the user asked for one animation, for the agent's prompt ("" when nothing is set)
export function timingAsk(frames, a) {
	const { fps, sec, n } = timingOf(frames, null, a);
	if (n != null) return `frames: ${n}, fps: ${fps}`;
	if (fps != null) return `fps: ${fps}`;
	if (sec != null) return `loop time: ${sec} s`;
	return "";
}
