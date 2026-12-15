// Palette preview: one fixed figure (the mech example) drawn with each palette by the engine, so palettes can be
// compared on the same subject (engine/src/preview.rs palette_sample)
import { invoke } from "@tauri-apps/api/core";

const MAX = 64;
const cache = new Map(); // palette colors joined → Promise of { url, w, h }
const done = new Map(); // the same, once drawn
const pngUrl = (bytes) =>
	new Promise((res) => {
		const r = new FileReader();
		r.onload = () => res(r.result);
		r.readAsDataURL(new Blob([bytes], { type: "image/png" }));
	});
// The figure as a PNG data URL and its size (from the PNG header)
async function draw(colors, seed) {
	const png = new Uint8Array(await invoke("palette_sample", { colors: colors ?? [], seed }));
	const dv = new DataView(png.buffer, png.byteOffset);
	return { url: await pngUrl(png), w: dv.getUint32(16), h: dv.getUint32(20) };
}
const keyOf = (colors) => (colors?.length ? colors.join() : "-");
// The figure drawn with the given palette (null or empty: its own colors)
export function paletteSample(colors) {
	const key = keyOf(colors);
	if (cache.has(key)) return cache.get(key);
	if (cache.size >= MAX) {
		const old = cache.keys().next().value;
		cache.delete(old), done.delete(old);
	}
	const p = draw(colors, null).then((s) => (done.set(key, s), s));
	p.catch(() => cache.delete(key));
	cache.set(key, p);
	return p;
}
// The figure already drawn with the palette, or null
export const drawnSample = (colors) => done.get(keyOf(colors)) ?? null;
// The figure with each material's hue turned by a random amount (for "the agent decides": any colors may come)
export const randomSample = () => draw(null, Math.floor(Math.random() * 2 ** 52));
