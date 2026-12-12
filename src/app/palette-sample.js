// Palette preview: one small fixed figure drawn with each palette, so palettes can be compared on the same subject.
// The figure uses colors spread over hues (skin, hair, blue shirt, red cape, steel, grass, dirt) and the renderer maps
// them to the palette the same way it maps a real model
import { buildModel, renderSheet } from "./voxel.js";

const BASE = { skin: "#f2c29b", hair: "#e8b23a", shirt: "#3d6fd1", cape: "#c8343a", pants: "#4a3a6b", boot: "#6b3f22", steel: "#c9d1dc", grass: "#3f9a4a", dirt: "#8a5a2b", gold: "#f5d64a", eye: "#1a1420" };
const build = (C) => (k) => {
	const { skin, hair, shirt, cape, pants, boot, steel, grass, dirt, gold, eye } = C;
	const ground = k.part("ground");
	ground.box([-6, -1, -5], [6, -1, 5], grass);
	ground.box([-6, -1, -5], [-3, -1, -3], dirt).box([3, -1, 2], [6, -1, 5], dirt);
	const body = k.part("body", { pivot: [0, 8, 0] });
	body.box([-3, 7, -2], [2, 12, 1], shirt);
	body.box([-3, 7, -2], [2, 7, 1], dirt).set(-1, 7, 1, gold);
	body.box([-3, 5, -3], [2, 12, -3], cape);
	const head = k.part("head", { pivot: [0, 13, 0], parent: "body" });
	head.ellipsoid([-0.5, 15.5, -0.5], [3, 3, 3], skin);
	head.box([-3, 18, -3], [2, 18, 2], hair).box([-4, 17, -4], [3, 17, 0], hair).box([-4, 14, -4], [3, 16, -3], hair).box([-4, 15, -4], [-4, 16, 1], hair).box([3, 15, -4], [3, 16, 1], hair);
	head.set(-2, 15, 3, eye).set(1, 15, 3, eye);
	const legL = k.part("legL", { pivot: [-2, 6, 0], parent: "body" });
	legL.box([-3, 2, -1], [-1, 6, 0], pants).box([-3, 0, -1], [-1, 1, 1], boot);
	const legR = k.part("legR", { pivot: [1, 6, 0], parent: "body" });
	legR.box([0, 2, -1], [2, 6, 0], pants).box([0, 0, -1], [2, 1, 1], boot);
	const armL = k.part("armL", { pivot: [-4, 11, 0], parent: "body" });
	armL.box([-5, 7, -1], [-4, 11, 0], shirt).box([-5, 6, -1], [-4, 6, 0], skin);
	const armR = k.part("armR", { pivot: [3, 11, 0], parent: "body" });
	armR.box([3, 7, -1], [4, 11, 0], shirt).box([3, 6, -1], [4, 6, 0], skin);
	armR.box([4, 6, 1], [4, 6, 7], steel).box([3, 6, 1], [5, 6, 1], gold);
};

let model = null;
// Hue shift of one color, keeping its lightness and saturation
function shiftHue(hex, deg) {
	const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
	const mx = Math.max(...v), mn = Math.min(...v), l = (mx + mn) / 2, d = mx - mn;
	if (!d) return hex;
	const sat = d / (1 - Math.abs(2 * l - 1));
	const [r, g, b] = v;
	let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
	h = (((h * 60 + deg) % 360) + 360) % 360;
	const c = (1 - Math.abs(2 * l - 1)) * sat, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
	const [R, G, B] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
	return "#" + [R, G, B].map((u) => Math.round((u + m) * 255).toString(16).padStart(2, "0")).join("");
}
const cache = new Map(); // palette colors joined → { url, w, h }
const MAX = 64;
// The figure drawn with the given palette (null or empty: its own colors), as a PNG data URL and its size. About 2–3 ms per palette in Node
export function paletteSample(colors) {
	const key = colors?.length ? colors.join() : "-";
	if (cache.has(key)) return cache.get(key);
	model ??= buildModel(build(BASE), []);
	return draw(model, colors, key);
}
// The figure with each material's hue turned by a random amount (for "the agent decides": any colors may come)
export function randomSample() {
	const C = Object.fromEntries(Object.entries(BASE).map(([k, v]) => [k, k === "skin" || k === "eye" || k === "steel" ? v : shiftHue(v, Math.random() * 360)]));
	return draw(buildModel(build(C), []), null, null);
}
function draw(model, colors, key) {
	const s = renderSheet(model, { angles: [25], elev: 30, height: 24, anims: [], palette: colors?.length ? colors : null });
	// Crop to the drawn pixels so the figure fills its box
	let x0 = s.width, y0 = s.height, x1 = -1, y1 = -1;
	for (let y = 0; y < s.height; y++)
		for (let x = 0; x < s.width; x++)
			if (s.data[(y * s.width + x) * 4 + 3]) (x0 = Math.min(x0, x)), (y0 = Math.min(y0, y)), (x1 = Math.max(x1, x)), (y1 = Math.max(y1, y));
	const w = Math.max(1, x1 - x0 + 1), h = Math.max(1, y1 - y0 + 1);
	const cv = Object.assign(document.createElement("canvas"), { width: w, height: h });
	cv.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(s.data), s.width, s.height), -x0, -y0, x0, y0, w, h);
	const out = { url: cv.toDataURL("image/png"), w, h };
	if (key == null) return out;
	if (cache.size >= MAX) cache.delete(cache.keys().next().value);
	cache.set(key, out);
	return out;
}
