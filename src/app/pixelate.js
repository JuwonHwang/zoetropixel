// Rule-based pixel example of a picture: what a sprite of the chosen height and palette could look like. The real
// sprite comes from the 3D model; this only lets the user judge a candidate that is not pixel art at sprite size.
// UI-agnostic: RGBA in, RGBA out.
import { extractColors, hexRgb } from "./palette.js";

// sRGB 0..255 → OKLab, for color distances that follow what the eye sees
const lin = (c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const unlin = (c) => 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
export function oklab(r, g, b) {
	const [R, G, B] = [lin(r), lin(g), lin(b)];
	const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
	const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
	const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
	return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function rgbOf([L, a, b]) {
	const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
	return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map((c) => Math.max(0, Math.min(255, Math.round(unlin(Math.max(0, c))))));
}
const d2 = (p, q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;

// Background: the pixels joined to the picture's border that are transparent or close to the border's usual color
export function subjectMask(rgba, w, h) {
	const at = (i) => [rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]];
	const border = [];
	for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
	for (let y = 1; y < h - 1; y++) border.push(y * w, y * w + w - 1);
	const opaque = border.filter((i) => rgba[i * 4 + 3] >= 128);
	const mid = (k) => opaque.map((i) => rgba[i * 4 + k]).sort((a, b) => a - b)[opaque.length >> 1];
	const bg = opaque.length ? oklab(mid(0), mid(1), mid(2)) : null;
	const isBg = (i) => rgba[i * 4 + 3] < 128 || (bg && d2(oklab(...at(i)), bg) < 0.0036);
	const fg = new Uint8Array(w * h).fill(1);
	const stack = border.filter(isBg);
	for (const i of stack) fg[i] = 0;
	while (stack.length) {
		const i = stack.pop();
		const x = i % w;
		for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < w * h && fg[j] && isBg(j)) (fg[j] = 0), stack.push(j);
	}
	return fg;
}

// The picture as a sprite of `height` × `height` px: the subject fills `fill` of the frame's height or width, stands
// at `ground` (fraction from the top), colors snapped to `colors` (#rrggbb; empty: `free` colors taken from the
// picture), a dark outline on the silhouette's edge. Returns { w, h, data } or null when no subject is found
export function pixelate(rgba, w, h, { height, colors = [], free = 16, fill = 0.8, ground = 0.9 } = {}) {
	const fg = subjectMask(rgba, w, h);
	let [x0, y0, x1, y1] = [w, h, -1, -1];
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (fg[y * w + x]) (x0 = Math.min(x0, x)), (y0 = Math.min(y0, y)), (x1 = Math.max(x1, x)), (y1 = Math.max(y1, y));
	if (x1 < 0) return null;
	const bw = x1 - x0 + 1;
	const bh = y1 - y0 + 1;
	const s = (fill * height) / Math.max(bw, bh);
	const ow = Math.max(1, Math.min(height, Math.round(bw * s)));
	const oh = Math.max(1, Math.min(height, Math.round(bh * s)));
	const ox = Math.round((height - ow) / 2);
	const oy = Math.max(0, Math.min(height - oh, Math.round(ground * height) - oh));
	// The palette: the given colors, or `free` colors taken from the subject's pixels
	let pal = colors.map((c) => oklab(...hexRgb(c)));
	if (!pal.length) {
		const sub = new Uint8Array(w * h * 4);
		for (let i = 0; i < w * h; i++) if (fg[i]) sub.set([rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2], 255], i * 4);
		pal = extractColors(sub, free).map((c) => oklab(...hexRgb(c)));
	}
	const near = (c) => {
		let k = 0;
		for (let j = 1; j < pal.length; j++) if (d2(pal[j], c) < d2(pal[k], c)) k = j;
		return k;
	};
	const snap = (c) => pal[near(c)];
	// Each cell takes the palette color most of its subject pixels are closest to (the darkest color, mostly the
	// picture's lines, counts half, so lines do not eat small parts); a cell more than half covered is part of the sprite
	const darkIdx = pal.reduce((k, p, j) => (p[0] < pal[k][0] ? j : k), 0);
	const idx = new Array(height * height).fill(null);
	const count = new Float32Array(pal.length);
	for (let cy = 0; cy < oh; cy++)
		for (let cx = 0; cx < ow; cx++) {
			const sx0 = x0 + Math.floor((cx * bw) / ow);
			const sx1 = x0 + Math.max(Math.floor(((cx + 1) * bw) / ow), Math.floor((cx * bw) / ow) + 1);
			const sy0 = y0 + Math.floor((cy * bh) / oh);
			const sy1 = y0 + Math.max(Math.floor(((cy + 1) * bh) / oh), Math.floor((cy * bh) / oh) + 1);
			let n = 0;
			let all = 0;
			count.fill(0);
			for (let y = sy0; y < sy1; y++)
				for (let x = sx0; x < sx1; x++) {
					all++;
					const i = y * w + x;
					if (!fg[i]) continue;
					n++;
					const k = near(oklab(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]));
					count[k] += k === darkIdx ? 0.5 : 1;
				}
			if (n * 2 <= all) continue;
			let best = 0;
			for (let k = 1; k < pal.length; k++) if (count[k] > count[best]) best = k;
			idx[(oy + cy) * height + ox + cx] = pal[best];
		}
	// A lone pixel unlike all four neighbors, three of which agree, takes their color
	const out = idx.slice();
	for (let y = 1; y < height - 1; y++)
		for (let x = 1; x < height - 1; x++) {
			const i = y * height + x;
			if (!idx[i]) continue;
			const nb = [idx[i - 1], idx[i + 1], idx[i - height], idx[i + height]];
			if (nb.some((c) => !c || c === idx[i])) continue;
			const top = nb.find((c) => nb.filter((o) => o === c).length >= 3);
			if (top) out[i] = top;
		}
	// Outline: a sprite pixel next to empty space becomes a darker shade of itself, snapped to the palette
	const edge = (i) => {
		const x = i % height;
		const y = (i / height) | 0;
		return x === 0 || y === 0 || x === height - 1 || y === height - 1 || !out[i - 1] || !out[i + 1] || !out[i - height] || !out[i + height];
	};
	const darkest = pal.reduce((a, b) => (b[0] < a[0] ? b : a), pal[0]);
	const data = new Uint8ClampedArray(height * height * 4);
	out.forEach((c, i) => {
		if (!c) return;
		let col = c;
		if (edge(i)) {
			const dk = [c[0] * 0.45, c[1] * 0.7, c[2] * 0.7];
			col = colors.length ? (d2(snap(dk), c) > 0.002 ? snap(dk) : darkest) : dk;
		}
		data.set([...rgbOf(col), 255], i * 4);
	});
	return { w: height, h: height, data };
}
