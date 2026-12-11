// Palettes: color lists (#rrggbb) read · write · extract from images. UI-agnostic
import { t } from "../i18n/i18n.js";

const HEX6 = /#?([0-9a-f]{6})\b/gi;
const norm = (h) => `#${h.toLowerCase()}`;
const uniq = (a) => [...new Set(a)];

// Pasted text · .hex files: collect 6-digit hex values in order
export function parseHexList(text) {
	return uniq([...String(text).matchAll(HEX6)].map((m) => norm(m[1])));
}

// GIMP .gpl (shared by Aseprite · Lospec): "R G B  name" lines
export function parseGpl(text) {
	const lines = String(text).split(/\r?\n/);
	if (!/^GIMP Palette/i.test(lines[0] ?? "")) throw new Error(t("Not a GIMP palette (.gpl) file."));
	let name = "";
	const colors = [];
	for (const raw of lines.slice(1)) {
		const line = raw.trim();
		const nm = /^Name:\s*(.+)$/i.exec(line);
		if (nm) name = nm[1].trim();
		if (!line || line.startsWith("#") || /^[A-Za-z]+:/.test(line)) continue;
		const m = /^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})/.exec(line);
		if (m) colors.push(rgbHex(+m[1], +m[2], +m[3]));
	}
	return { name, colors: uniq(colors) };
}

export function parsePaletteFile(text, fileName = "") {
	const base = fileName.split(/[\\/]/).pop().replace(/\.[^.]+$/, "");
	if (/^GIMP Palette/i.test(String(text).trimStart())) {
		const p = parseGpl(String(text).trimStart());
		return { name: p.name || base, colors: p.colors };
	}
	const colors = parseHexList(text);
	if (!colors.length) throw new Error(t("No colors found (.hex or .gpl format)."));
	return { name: base, colors };
}

export const toHexFile = (colors) => `${colors.map((c) => c.slice(1)).join("\n")}\n`;
export function toGpl(name, colors) {
	const rows = colors.map((c) => {
		const [r, g, b] = hexRgb(c);
		return `${String(r).padStart(3)} ${String(g).padStart(3)} ${String(b).padStart(3)}\t${c.slice(1)}`;
	});
	return `GIMP Palette\nName: ${name}\nColumns: 8\n#\n${rows.join("\n")}\n`;
}

const hx = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
export const rgbHex = (r, g, b) => `#${hx(r)}${hx(g)}${hx(b)}`;
export const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

// Image → n colors: median cut (split color boxes at the median of the widest axis). Semi-transparent pixels (alpha < 128) are skipped
export function extractColors(rgba, n) {
	const px = [];
	// Large images are evenly subsampled to 60k points (more gives nearly the same result, slower)
	const total = rgba.length / 4;
	const step = Math.max(1, Math.floor(total / 60000));
	for (let i = 0; i < total; i += step) if (rgba[i * 4 + 3] >= 128) px.push([rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]]);
	if (!px.length) return [];
	let boxes = [px];
	while (boxes.length < n) {
		let bi = -1;
		let best = 0;
		let axis = 0;
		boxes.forEach((b, i) => {
			if (b.length < 2) return;
			for (let k = 0; k < 3; k++) {
				let lo = 255;
				let hi = 0;
				for (const p of b) (lo = Math.min(lo, p[k])), (hi = Math.max(hi, p[k]));
				if (hi - lo > best) (best = hi - lo), (bi = i), (axis = k);
			}
		});
		if (bi < 0) break;
		const b = boxes[bi].sort((x, y) => x[axis] - y[axis]);
		const mid = b.length >> 1;
		boxes.splice(bi, 1, b.slice(0, mid), b.slice(mid));
	}
	const avg = (b) => [0, 1, 2].map((k) => b.reduce((s, p) => s + p[k], 0) / b.length);
	// Dark to light (by luminance)
	return uniq(
		boxes
			.map(avg)
			.sort((a, b) => a[0] * 0.3 + a[1] * 0.59 + a[2] * 0.11 - (b[0] * 0.3 + b[1] * 0.59 + b[2] * 0.11))
			.map(([r, g, b]) => rgbHex(r, g, b)),
	);
}
