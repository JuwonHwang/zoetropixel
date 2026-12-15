// Checks and preview images of asset.zpa.json, made by the app's engine with the settings in job.json.
//   node tools/zpx.mjs validate
//   node tools/zpx.mjs turnaround                      -> preview/turnaround.png
//   node tools/zpx.mjs strip <clip>                    -> preview/<clip>.png
//   node tools/zpx.mjs sizes [angle,angle,...]         -> preview/sizes.png
//   node tools/zpx.mjs view <angle> [res] [channel]    -> preview/view-<angle>[-<channel>].png
//   node tools/zpx.mjs compare <angle>                 -> preview/compare-<angle>.png
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { inflateSync, deflateSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const { bin, pre } = JSON.parse(readFileSync(join(here, "zpx.json"), "utf8"));
const [cmd, ...rest] = process.argv.slice(2);
const asset = join(root, "asset.zpa.json");
const job = join(root, "job.json");
const USAGE = "usage: node tools/zpx.mjs validate | turnaround | strip <clip> | sizes [angle,angle,...] | view <angle> [res] [channel] | compare <angle>";
if (!["validate", "turnaround", "strip", "sizes", "view", "compare"].includes(cmd)) {
	console.error(USAGE);
	process.exit(2);
}
if (!existsSync(asset)) {
	console.error("asset.zpa.json does not exist yet");
	process.exit(1);
}
mkdirSync(join(root, "preview"), { recursive: true });
const out = (f) => join(root, "preview", f);
// The sheet's view angle and sprite drawing settings (job.json settings.elev and settings.style), so the figure is
// judged as the sprite will be drawn
const sheet = (() => {
	try {
		return JSON.parse(readFileSync(job, "utf8").replace(/^\uFEFF/, "")).settings ?? {};
	} catch {
		return {};
	}
})();
const elev = sheet.elev ?? null;
const style = (o) => JSON.stringify({ ...(sheet.style && typeof sheet.style === "object" ? sheet.style : {}), ...(elev == null ? {} : { elev }), ...o });
let args;
let note = null;
if (cmd === "validate") args = ["validate", asset, "--job", job, ...(existsSync(join(here, "base.zpa.json")) ? ["--base", join(here, "base.zpa.json")] : [])];
else if (cmd === "turnaround") args = ["turnaround", asset, "--job", job, "--out", out("turnaround.png")];
else if (cmd === "strip") args = ["strip", asset, rest[0] ?? "", "--job", job, "--out", out(`${rest[0] ?? "clip"}.png`)];
else if (cmd === "sizes") {
	const angles = rest[0] ?? "0,45,90,180";
	args = ["sizes", asset, "--angles", angles, "--style", style({}), "--out", out("sizes.png")];
	note = `${out("sizes.png")}: rest pose at 16, 32, 64, 128 and 256 px (columns, each enlarged to the same size), one row per direction: ${angles
		.split(",")
		.map((a) => `${a}°`)
		.join(", ")} (0 = facing the camera, 90 = facing screen left)${elev == null ? "" : `, view angle ${elev}°`}.`;
} else if (cmd === "compare") {
	const angle = Number(rest[0]);
	if (!Number.isFinite(angle)) {
		console.error(USAGE);
		process.exit(2);
	}
	process.exit(compare(angle));
} else {
	const angle = Number(rest[0]);
	if (!Number.isFinite(angle)) {
		console.error(USAGE);
		process.exit(2);
	}
	const res = Number(rest[1] ?? 128);
	const channel = rest[2] ?? "baked";
	const file = `view-${rest[0]}${channel === "baked" ? "" : `-${channel}`}.png`;
	args = ["still", asset, "--res", String(res), "--scale", String(Math.max(1, Math.floor(768 / res))), "--channel", channel, "--style", style({ angle }), "--out", out(file)];
	note = `${out(file)}: rest pose at ${res} px from direction ${angle}°${elev == null ? "" : `, view angle ${elev}°`}, channel ${channel}, enlarged.`;
}
const r = spawnSync(bin, [...pre, ...args], { stdio: "inherit" });
if (r.status === 0 && note) console.log(note);
process.exit(r.status ?? 1);

// ---------- compare: the concept beside the model, at the same figure height ----------
// Three panels: the concept, the model (rest pose, baked, 128 px) from the given direction, and both silhouettes laid
// over each other, bottom-centred at the same height (concept blue, model orange, both grey). Poses and directions
// may differ: judge proportions, masses and the outline of each part (hems, layers, what covers what), not the pose.
function compare(angle) {
	const concept = join(root, "concept.png");
	if (!existsSync(concept)) {
		console.error("concept.png does not exist");
		return 1;
	}
	const tmp = out(".compare-model.png");
	const r = spawnSync(bin, [...pre, "still", asset, "--res", "128", "--scale", "1", "--channel", "baked", "--style", style({ angle }), "--out", tmp], { stdio: "inherit" });
	if (r.status !== 0) return r.status ?? 1;
	const a = cutout(readPng(readFileSync(concept)));
	const b = cutout(readPng(readFileSync(tmp)));
	rmSync(tmp, { force: true });
	if (!a || !b) {
		console.error(a ? "the model has no visible pixels" : "no figure found in concept.png");
		return 1;
	}
	const H = 384, pad = 16;
	const fit = (c, smooth) => resize(c, Math.max(1, Math.round((c.w * H) / c.h)), H, smooth);
	const A = fit(a, true), B = fit(b, false);
	const W3 = Math.max(A.w, B.w);
	const w = A.w + B.w + W3 + pad * 4, h = H + pad * 2;
	const img = new Uint8Array(w * h * 3).fill(58);
	const put = (c, x0, color) => {
		for (let y = 0; y < c.h; y++)
			for (let x = 0; x < c.w; x++) {
				const i = (y * c.w + x) * 4;
				if (c.d[i + 3] < 128) continue;
				const o = ((y + pad) * w + x + x0) * 3;
				const v = color ? color(o) : [c.d[i], c.d[i + 1], c.d[i + 2]];
				img[o] = v[0], img[o + 1] = v[1], img[o + 2] = v[2];
			}
	};
	put(A, pad);
	put(B, pad * 2 + A.w);
	const x3 = pad * 3 + A.w + B.w;
	put(A, x3 + Math.round((W3 - A.w) / 2), () => [70, 130, 230]);
	put(B, x3 + Math.round((W3 - B.w) / 2), (o) => (img[o] === 70 && img[o + 1] === 130 ? [170, 170, 170] : [235, 140, 50]));
	let both = 0, any = 0;
	for (let i = 0; i < img.length; i += 3) {
		const x = (i / 3) % w;
		if (x < x3) continue;
		if (img[i] === 170) both++, any++;
		else if (img[i] === 70 || img[i] === 235) any++;
	}
	const file = out(`compare-${rest[0]}.png`);
	writeFileSync(file, writePng(img, w, h));
	console.log(`${file}: concept | model at ${angle}°${elev == null ? "" : `, view angle ${elev}°`} | silhouettes at the same height (concept blue, model orange, both grey).`);
	console.log(`width / height: concept ${(a.w / a.h).toFixed(2)}, model ${(b.w / b.h).toFixed(2)}; silhouette overlap ${Math.round((100 * both) / Math.max(1, any))}%.`);
	const diff = reach(A, B, H);
	if (diff.length) {
		console.log("Where the outlines differ most (height from the top of the figure; reach from the figure's centre line, in figure heights; screen left/right):");
		for (const d of diff) console.log(`  ${d.band} ${d.side}: concept ${d.c.toFixed(2)}, model ${d.m.toFixed(2)} (${d.c > d.m ? "the model is short of the concept" : "the model sticks out further"}). What part of the concept is there, and does the model have it?`);
	} else console.log("The outlines reach about as far on both sides at every height.");
	const tone = tones(A, B, H);
	if (tone.length) {
		console.log("Where the colors differ most (mean color of the figure at that height, concept vs model):");
		for (const t of tone) console.log(`  ${t.band}: concept ${t.c} (lightness ${t.lc}), model ${t.m} (lightness ${t.lm}): the model is ${t.lm < t.lc ? "darker" : "lighter"}${t.hue ? " and of another hue" : ""}. Which material is there, and is its color the concept's?`);
	} else console.log("The colors match the concept at every height.");
	return 0;
}
// Per tenth of the height: the mean color of each figure's pixels; the bands whose lightness differs by more than
// 0.1 (of 1) or whose hue is clearly another, largest first
function tones(A, B, H) {
	const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
	const mean = (c) => {
		const out = [];
		for (let k = 0; k < 10; k++) {
			const acc = [0, 0, 0];
			let n = 0;
			for (let y = Math.floor((k * H) / 10); y < Math.floor(((k + 1) * H) / 10); y++)
				for (let x = 0; x < c.w; x++) {
					const i = (y * c.w + x) * 4;
					if (c.d[i + 3] < 128) continue;
					for (let j = 0; j < 3; j++) acc[j] += lin(c.d[i + j]);
					n++;
				}
			out.push(n ? acc.map((v) => v / n) : null);
		}
		return out;
	};
	const lab = ([r, g, b]) => {
		const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
		return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
	};
	const hex = (c) => "#" + c.map((v) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)).toString(16).padStart(2, "0")).join("");
	const a = mean(A), b = mean(B), out = [];
	for (let k = 0; k < 10; k++) {
		if (!a[k] || !b[k]) continue;
		const p = lab(a[k]), q = lab(b[k]), dl = Math.abs(p[0] - q[0]), dc = Math.hypot(p[1] - q[1], p[2] - q[2]);
		if (dl > 0.1 || dc > 0.06) out.push({ band: `${k * 10}-${k * 10 + 10}%`, c: hex(a[k]), m: hex(b[k]), lc: p[0].toFixed(2), lm: q[0].toFixed(2), hue: dc > 0.06, d: dl + dc });
	}
	return out.sort((x, y) => y.d - x.d).slice(0, 4);
}
// Per tenth of the height: how far each silhouette reaches left and right of its centre line, at the same height; the bands where they differ by more than 6 % of the height, largest first
function reach(A, B, H) {
	const ext = (c) => {
		// the centre line: the mean column of the figure's pixels (a staff or a wing off to one side does not move it much)
		let sx = 0, n = 0;
		for (let i = 0; i < c.w * c.h; i++) if (c.d[i * 4 + 3] >= 128) (sx += i % c.w), n++;
		const cx = n ? sx / n + 0.5 : c.w / 2, out = [];
		for (let k = 0; k < 10; k++) {
			let l = 0, r = 0;
			for (let y = Math.floor((k * H) / 10); y < Math.floor(((k + 1) * H) / 10); y++)
				for (let x = 0; x < c.w; x++)
					if (c.d[(y * c.w + x) * 4 + 3] >= 128) (l = Math.max(l, cx - x)), (r = Math.max(r, x + 1 - cx));
			out.push([l / H, r / H]);
		}
		return out;
	};
	const a = ext(A), b = ext(B), out = [];
	for (let k = 0; k < 10; k++)
		for (const [i, side] of [[0, "left"], [1, "right"]]) {
			const d = a[k][i] - b[k][i];
			if (Math.abs(d) > 0.06) out.push({ band: `${k * 10}-${k * 10 + 10}%`, side, c: a[k][i], m: b[k][i], d: Math.abs(d) });
		}
	return out.sort((x, y) => y.d - x.d).slice(0, 6);
}
// The figure on its background: the background is what connects to the border in the border's colour
function cutout(p) {
	const { w, h, d } = p, bg = new Uint8Array(w * h);
	const c0 = [d[0], d[1], d[2]];
	const near = (i) => d[i * 4 + 3] < 128 || (d[i * 4] - c0[0]) ** 2 + (d[i * 4 + 1] - c0[1]) ** 2 + (d[i * 4 + 2] - c0[2]) ** 2 < 900;
	const st = [];
	for (let x = 0; x < w; x++) st.push(x, (h - 1) * w + x);
	for (let y = 0; y < h; y++) st.push(y * w, y * w + w - 1);
	while (st.length) {
		const i = st.pop();
		if (bg[i] || !near(i)) continue;
		bg[i] = 1;
		const x = i % w, y = (i - x) / w;
		if (x > 0) st.push(i - 1);
		if (x < w - 1) st.push(i + 1);
		if (y > 0) st.push(i - w);
		if (y < h - 1) st.push(i + w);
	}
	let x0 = w, y0 = h, x1 = -1, y1 = -1;
	for (let i = 0; i < w * h; i++)
		if (!bg[i]) {
			const x = i % w, y = (i - x) / w;
			x0 = Math.min(x0, x), x1 = Math.max(x1, x), y0 = Math.min(y0, y), y1 = Math.max(y1, y);
		}
	if (x1 < 0) return null;
	const cw = x1 - x0 + 1, ch = y1 - y0 + 1, o = new Uint8Array(cw * ch * 4);
	for (let y = 0; y < ch; y++)
		for (let x = 0; x < cw; x++) {
			const i = (y + y0) * w + x + x0, j = (y * cw + x) * 4;
			o.set([d[i * 4], d[i * 4 + 1], d[i * 4 + 2], bg[i] ? 0 : 255], j);
		}
	return { w: cw, h: ch, d: o };
}
// Box filter when shrinking (smooth), nearest pixel otherwise
function resize(c, w, h, smooth) {
	const o = new Uint8Array(w * h * 4);
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			const sx0 = (x * c.w) / w, sx1 = ((x + 1) * c.w) / w, sy0 = (y * c.h) / h, sy1 = ((y + 1) * c.h) / h;
			const j = (y * w + x) * 4;
			if (!smooth || sx1 - sx0 <= 1) {
				const i = (Math.min(c.h - 1, Math.floor(sy0)) * c.w + Math.min(c.w - 1, Math.floor(sx0))) * 4;
				o.set(c.d.subarray(i, i + 4), j);
				continue;
			}
			const acc = [0, 0, 0, 0];
			let n = 0;
			for (let yy = Math.floor(sy0); yy < Math.ceil(sy1); yy++)
				for (let xx = Math.floor(sx0); xx < Math.ceil(sx1); xx++) {
					const i = (yy * c.w + xx) * 4;
					for (let k = 0; k < 4; k++) acc[k] += c.d[i + k];
					n++;
				}
			for (let k = 0; k < 4; k++) o[j + k] = acc[k] / n;
		}
	return { w, h, d: o };
}
// PNG: 8-bit grey, grey+alpha, RGB, RGBA or palette, not interlaced
function readPng(buf) {
	let pos = 8, w = 0, h = 0, type = 0, depth = 8, plte = null, trns = null;
	const idat = [];
	while (pos < buf.length) {
		const len = buf.readUInt32BE(pos), name = buf.toString("ascii", pos + 4, pos + 8), body = buf.subarray(pos + 8, pos + 8 + len);
		if (name === "IHDR") (w = body.readUInt32BE(0)), (h = body.readUInt32BE(4)), (depth = body[8]), (type = body[9]);
		else if (name === "PLTE") plte = body;
		else if (name === "tRNS") trns = body;
		else if (name === "IDAT") idat.push(body);
		pos += 12 + len;
	}
	if (depth !== 8) throw new Error("only 8-bit PNG images are read");
	const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
	const raw = inflateSync(Buffer.concat(idat)), stride = w * ch, px = new Uint8Array(stride * h);
	for (let y = 0; y < h; y++) {
		const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
		for (let x = 0; x < stride; x++) {
			const a = x >= ch ? px[y * stride + x - ch] : 0, b = y ? px[(y - 1) * stride + x] : 0, c = x >= ch && y ? px[(y - 1) * stride + x - ch] : 0;
			let v = line[x];
			if (f === 1) v += a;
			else if (f === 2) v += b;
			else if (f === 3) v += (a + b) >> 1;
			else if (f === 4) {
				const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
				v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
			}
			px[y * stride + x] = v & 255;
		}
	}
	const d = new Uint8Array(w * h * 4);
	for (let i = 0; i < w * h; i++) {
		const s = px.subarray(i * ch, i * ch + ch);
		if (type === 3) d.set([plte[s[0] * 3], plte[s[0] * 3 + 1], plte[s[0] * 3 + 2], trns && s[0] < trns.length ? trns[s[0]] : 255], i * 4);
		else if (ch <= 2) d.set([s[0], s[0], s[0], ch === 2 ? s[1] : 255], i * 4);
		else d.set([s[0], s[1], s[2], ch === 4 ? s[3] : 255], i * 4);
	}
	return { w, h, d };
}
function writePng(rgb, w, h) {
	const raw = Buffer.alloc((w * 3 + 1) * h);
	for (let y = 0; y < h; y++) Buffer.from(rgb.buffer, rgb.byteOffset + y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1);
	const crcT = Array.from({ length: 256 }, (_, n) => {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		return c >>> 0;
	});
	const chunk = (name, body) => {
		const b = Buffer.concat([Buffer.from(name, "ascii"), body]);
		let c = 0xffffffff;
		for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8);
		const o = Buffer.alloc(b.length + 8);
		o.writeUInt32BE(body.length, 0), b.copy(o, 4), o.writeUInt32BE((c ^ 0xffffffff) >>> 0, b.length + 4);
		return o;
	};
	const ih = Buffer.alloc(13);
	ih.writeUInt32BE(w, 0), ih.writeUInt32BE(h, 4), (ih[8] = 8), (ih[9] = 2);
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
