// Voxel and mesh model tools and renderer. No DOM access (shared by the app and the agent's node tools)
// Coordinates: one voxel = the 1×1×1 cell at integer (x, y, z). y up (floor 0), z+ forward (toward the camera from the front), x+ screen right as seen from the front
// Mesh models (method "mesh") use the same axes, parts, pivots, poses and renderer; their parts are triangles instead of cells
// Direction angle: 0 = front (faces the camera), 90 = faces screen left, 180 = back, 270 = right. View elev: 0 = from the side, 90 = straight down

const RAD = Math.PI / 180;

// ---------- Color ----------
export const hexRgb = (h) => {
	const n = parseInt(String(h).replace("#", ""), 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
export const rgbHex = ([r, g, b]) => `#${[r, g, b].map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, "0")).join("")}`;
// Perceptual distance (green weighted)
const dist2 = (a, b) => {
	const rm = (a[0] + b[0]) / 2;
	const dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
	return (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
};
export const nearest = (rgb, pal) => {
	let best = pal[0], bd = Infinity;
	for (const p of pal) {
		const d = dist2(rgb, p);
		if (d < bd) (bd = d), (best = p);
	}
	return best;
};

const luma = (c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
const hueSat = ([r, g, b]) => {
	const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
	const h = d === 0 ? 0 : mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
	return [h * 60, mx ? d / mx : 0];
};
// Shade color: only step down to a darker palette color of similar hue (so small palettes don't jump hue)
export function shadeColor(rgb, lum, pal) {
	if (!pal) return rgb.map((c) => c * lum);
	const base = nearest(rgb, pal);
	if (lum >= 0.85) return base;
	const [bh, bs] = hueSat(base);
	const cands = pal.filter((p) => {
		if (luma(p) >= luma(base) - 6) return false;
		const [ph, ps] = hueSat(p);
		if (bs < 0.15) return ps < 0.3;
		const dh = Math.min(Math.abs(ph - bh), 360 - Math.abs(ph - bh));
		return dh <= 45 && ps > 0.1;
	});
	if (!cands.length) return base;
	const want = base.map((c) => c * (lum < 0.72 ? 0.62 : 0.78));
	const pick = nearest(want, cands);
	return dist2(want, pick) < dist2(want, base) ? pick : base;
}

// ---------- Model building (the kit passed to build(k) in the agent-written model.mjs) ----------
// model.mjs:  export default function build(k) { const body = k.part("body"); body.box([0,0,0],[5,9,3], k.c(2)); ... }
// frames: duration/fps overrides { fps, per: { anim: { sec, fps } } }. Frame count = loop duration × fps (per-anim values take precedence over the global one)
// model color table (1-based ids): palette index or "#rrggbb" → id
function colorTable(palette) {
	const colors = [];
	const colorIndex = new Map();
	const ci = (c) => {
		const hex = typeof c === "number" ? palette[c] : String(c).toLowerCase();
		if (!hex) throw new Error(`color ${c} is not in the palette (palette has ${palette.length} colors)`);
		if (!colorIndex.has(hex)) colors.push(hex), colorIndex.set(hex, colors.length);
		return colorIndex.get(hex);
	};
	return { colors, ci };
}
// k.anim for both model kinds: pose(t, i) returns { partName: { rot: [x, y, z] (degrees), move: [x, y, z] } }. t is 0 to 1
// (end excluded). The user's frame and fps settings (frames) override the model's, sampling the same pose function
function animMaker(anims, frames) {
	return (name, opt, pose) => {
		const n0 = Math.max(1, Math.round(opt.frames ?? 4)), fps0 = opt.fps ?? 8;
		const o = frames?.per?.[name] ?? {};
		const fps = o.fps ?? frames?.fps ?? fps0, sec = o.sec ?? n0 / fps0;
		const n = Math.max(1, Math.min(64, Math.round(sec * fps)));
		anims[name] = { fps, base: { frames: n0, fps: fps0 }, ...(opt.name ? { name: String(opt.name) } : {}), ...(opt.desc ? { desc: String(opt.desc) } : {}), frames: Array.from({ length: n }, (_, i) => pose(i / n, i) ?? {}) };
	};
}
export function buildModel(build, palette = [], edits = [], frames = null) {
	const { colors, ci } = colorTable(palette);
	const parts = [];
	const anims = {};
	const k = {
		palette: [...palette],
		c: (i) => palette[i] ?? (() => { throw new Error(`palette has no color #${i} (${palette.length} colors)`); })(),
		part(name, opt = {}) {
			if (parts.some((p) => p.name === name)) throw new Error(`duplicate part name: ${name}`);
			const vox = new Map(); // "x,y,z" → color index
			const P = {
				name,
				pivot: opt.pivot ?? [0, 0, 0],
				parent: opt.parent ?? null,
				vox,
				set(x, y, z, c) {
					vox.set(`${Math.round(x)},${Math.round(y)},${Math.round(z)}`, ci(c));
					return P;
				},
				clear(x, y, z) {
					vox.delete(`${Math.round(x)},${Math.round(y)},${Math.round(z)}`);
					return P;
				},
				// inclusive of both corner cells
				box(a, b, c) {
					const [x0, x1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])], [y0, y1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])], [z0, z1] = [Math.min(a[2], b[2]), Math.max(a[2], b[2])];
					for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) P.set(x, y, z, c);
					return P;
				},
				ellipsoid(center, r, c) {
					const [cx, cy, cz] = center, [rx, ry, rz] = typeof r === "number" ? [r, r, r] : r;
					for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++)
						for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
							for (let z = Math.floor(cz - rz); z <= Math.ceil(cz + rz); z++) if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 + ((z - cz) / rz) ** 2 <= 1) P.set(x, y, z, c);
					return P;
				},
				// upright cylinder: base center (cx, y0, cz), radius, height
				cylinder(base, r, h, c) {
					const [cx, y0, cz] = base;
					for (let y = y0; y < y0 + h; y++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) for (let z = Math.floor(cz - r); z <= Math.ceil(cz + r); z++) if ((x - cx) ** 2 + (z - cz) ** 2 <= r * r) P.set(x, y, z, c);
					return P;
				},
				// paints each cell in range where f(x, y, z) returns a color
				fill(a, b, f) {
					for (let x = a[0]; x <= b[0]; x++) for (let y = a[1]; y <= b[1]; y++) for (let z = a[2]; z <= b[2]; z++) {
						const c = f(x, y, z);
						if (c !== null && c !== undefined && c !== false) P.set(x, y, z, c);
					}
					return P;
				},
				// remove cells where f(x, y, z) is true (carving)
				carve(f) {
					for (const key of [...vox.keys()]) {
						const [x, y, z] = key.split(",").map(Number);
						if (f(x, y, z)) vox.delete(key);
					}
					return P;
				},
			};
			parts.push(P);
			return P;
		},
		// animation: pose(t, i) returns { partName: { rot: [x, y, z] (degrees), move: [x, y, z] (cells) } }. t is 0 to 1 (end excluded)
		anim: animMaker(anims, frames),
	};
	build(k);
	// cells the user changed in the voxel editor (export const edits in model.mjs): [part, x, y, z, "#rrggbb" | null]. Applied in order after build
	const skipped = [];
	for (const e of edits ?? []) {
		const P = parts.find((p) => p.name === e[0]);
		if (!P) skipped.push(e);
		else if (e[4]) P.set(e[1], e[2], e[3], e[4]);
		else P.clear(e[1], e[2], e[3]);
	}
	for (const p of parts) if (p.parent && !parts.some((q) => q.name === p.parent)) throw new Error(`parent part ${p.parent} of ${p.name} does not exist`);
	return {
		colors,
		parts: parts.map((p) => ({ name: p.name, pivot: p.pivot, parent: p.parent, voxels: [...p.vox].map(([key, c]) => [...key.split(",").map(Number), c]) })),
		anims,
		edits: [...(edits ?? [])],
		skipped,
	};
}

// model summary (for the agent to check)
export function modelStats(m) {
	if (m.mesh) {
		const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
		let n = 0;
		for (const p of m.parts)
			for (let o = 0; o < p.tris.length; o += TRI) {
				n++;
				for (let c = 0; c < 18; c += 6) for (let a = 0; a < 3; a++) (lo[a] = Math.min(lo[a], p.tris[o + c + a])), (hi[a] = Math.max(hi[a], p.tris[o + c + a]));
			}
		return { triangles: n, parts: m.parts.map((p) => `${p.name}(${p.tris.length / TRI} triangles)`), size: n ? hi.map((h, a) => +(h - lo[a]).toFixed(2)) : [0, 0, 0], min: lo.map((x) => +x.toFixed(2)), max: hi.map((x) => +x.toFixed(2)), colors: m.colors.length, anims: Object.entries(m.anims).map(([k, a]) => `${k}(${a.frames.length} frames · ${a.fps}fps)`) };
	}
	let n = 0;
	const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
	for (const p of m.parts)
		for (const v of p.voxels) {
			n++;
			for (let a = 0; a < 3; a++) (lo[a] = Math.min(lo[a], v[a])), (hi[a] = Math.max(hi[a], v[a] + 1));
		}
	return { voxels: n, parts: m.parts.map((p) => `${p.name}(${p.voxels.length})`), size: n ? hi.map((h, a) => h - lo[a]) : [0, 0, 0], min: lo, max: hi, colors: m.colors.length, anims: Object.entries(m.anims).map(([k, a]) => `${k}(${a.frames.length} frames · ${a.fps}fps)`) };
}

// ---------- Matrices (3×4: 3×3 rotation + translation column) ----------
const I = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const mul = (a, b) => {
	const o = new Array(12);
	for (let r = 0; r < 3; r++) {
		for (let c = 0; c < 3; c++) o[r * 4 + c] = a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c];
		o[r * 4 + 3] = a[r * 4] * b[3] + a[r * 4 + 1] * b[7] + a[r * 4 + 2] * b[11] + a[r * 4 + 3];
	}
	return o;
};
const T = (x, y, z) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
const RX = (d) => { const c = Math.cos(d * RAD), s = Math.sin(d * RAD); return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0]; };
const RY = (d) => { const c = Math.cos(d * RAD), s = Math.sin(d * RAD); return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0]; };
const RZ = (d) => { const c = Math.cos(d * RAD), s = Math.sin(d * RAD); return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0]; };
// inverse of a rotation + translation matrix
const inv = (m) => {
	const r = [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]];
	const t = [m[3], m[7], m[11]];
	return [r[0], r[1], r[2], -(r[0] * t[0] + r[1] * t[1] + r[2] * t[2]), r[3], r[4], r[5], -(r[3] * t[0] + r[4] * t[1] + r[5] * t[2]), r[6], r[7], r[8], -(r[6] * t[0] + r[7] * t[1] + r[8] * t[2])];
};
const ap = (m, p) => [m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3], m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7], m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11]];
const av = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[4] * v[0] + m[5] * v[1] + m[6] * v[2], m[8] * v[0] + m[9] * v[1] + m[10] * v[2]];

// pose → model-space matrix per part (follows parents)
export function partMatrices(m, pose = {}) {
	const out = new Map();
	const get = (p) => {
		if (out.has(p.name)) return out.get(p.name);
		const q = pose[p.name] ?? {};
		const [px, py, pz] = p.pivot;
		const [rx, ry, rz] = q.rot ?? [0, 0, 0];
		const [mx, my, mz] = q.move ?? [0, 0, 0];
		// rotate Z, then Y, then X about the pivot, then translate
		let local = mul(T(px + mx, py + my, pz + mz), mul(RX(rx), mul(RY(ry), mul(RZ(rz), T(-px, -py, -pz)))));
		const parent = p.parent ? m.parts.find((x) => x.name === p.parent) : null;
		if (parent) local = mul(get(parent), local);
		out.set(p.name, local);
		return local;
	};
	for (const p of m.parts) get(p);
	return out;
}

// dense grid per part (0 = empty)
function grids(m) {
	if (m._grids) return m._grids;
	m._grids = m.parts.map((p) => {
		if (!p.voxels.length) return null;
		const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
		for (const v of p.voxels) for (let a = 0; a < 3; a++) (lo[a] = Math.min(lo[a], v[a])), (hi[a] = Math.max(hi[a], v[a]));
		const n = [hi[0] - lo[0] + 1, hi[1] - lo[1] + 1, hi[2] - lo[2] + 1];
		const g = new Uint8Array(n[0] * n[1] * n[2]);
		for (const v of p.voxels) g[(v[0] - lo[0]) + n[0] * ((v[1] - lo[1]) + n[1] * (v[2] - lo[2]))] = v[3];
		return { name: p.name, lo, n, g };
	});
	return m._grids;
}

// model space → camera space (u right, v up, w toward camera)
function camera(angle, elev) {
	return mul(RX(elev), RY(-angle));
}

// first cell a ray hits in the grid (Amanatides & Woo)
function cast(G, o, d) {
	const { lo, n, g } = G;
	const ox = o[0] - lo[0], oy = o[1] - lo[1], oz = o[2] - lo[2];
	// ray/box intersection interval
	let t0 = -Infinity, t1 = Infinity, entry = 2;
	const O = [ox, oy, oz];
	for (let a = 0; a < 3; a++) {
		if (Math.abs(d[a]) < 1e-12) {
			if (O[a] < 0 || O[a] > n[a]) return null;
			continue;
		}
		let ta = (0 - O[a]) / d[a], tb = (n[a] - O[a]) / d[a];
		if (ta > tb) [ta, tb] = [tb, ta];
		if (ta > t0) (t0 = ta), (entry = a);
		t1 = Math.min(t1, tb);
	}
	if (t0 > t1 || t1 < 0) return null;
	const ts = Math.max(t0, 0) + 1e-7;
	const p = [O[0] + d[0] * ts, O[1] + d[1] * ts, O[2] + d[2] * ts];
	const c = [Math.min(n[0] - 1, Math.max(0, Math.floor(p[0]))), Math.min(n[1] - 1, Math.max(0, Math.floor(p[1]))), Math.min(n[2] - 1, Math.max(0, Math.floor(p[2])))];
	const step = d.map((x) => (x > 0 ? 1 : -1));
	const tMax = [0, 1, 2].map((a) => (Math.abs(d[a]) < 1e-12 ? Infinity : ((d[a] > 0 ? c[a] + 1 : c[a]) - O[a]) / d[a]));
	const tD = d.map((x) => (Math.abs(x) < 1e-12 ? Infinity : Math.abs(1 / x)));
	let axis = entry;
	let t = ts;
	for (let guard = 0; guard < 4096; guard++) {
		const v = g[c[0] + n[0] * (c[1] + n[1] * c[2])];
		if (v) return { t, color: v, axis, sign: -step[axis], cell: [c[0], c[1], c[2]] };
		const a = tMax[0] < tMax[1] ? (tMax[0] < tMax[2] ? 0 : 2) : tMax[1] < tMax[2] ? 1 : 2;
		t = tMax[a];
		c[a] += step[a];
		if (c[a] < 0 || c[a] >= n[a]) return null;
		tMax[a] += tD[a];
		axis = a;
	}
	return null;
}

// model bounds as seen from the camera (sets the screen extent)
function bounds(m, cam, pose) {
	const mats = partMatrices(m, pose);
	const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
	if (m.mesh) {
		for (const p of m.parts) {
			const M = mul(cam, mats.get(p.name));
			for (let o = 0; o < p.tris.length; o += TRI)
				for (let c = 0; c < 18; c += 6) {
					const q = ap(M, [p.tris[o + c], p.tris[o + c + 1], p.tris[o + c + 2]]);
					lo[0] = Math.min(lo[0], q[0]), hi[0] = Math.max(hi[0], q[0]), lo[1] = Math.min(lo[1], q[1]), hi[1] = Math.max(hi[1], q[1]);
				}
		}
		return { lo, hi };
	}
	for (const G of grids(m)) {
		if (!G) continue;
		const M = mul(cam, mats.get(G.name));
		for (let i = 0; i < 8; i++) {
			const q = ap(M, [G.lo[0] + (i & 1 ? G.n[0] : 0), G.lo[1] + (i & 2 ? G.n[1] : 0), G.lo[2] + (i & 4 ? G.n[2] : 0)]);
			lo[0] = Math.min(lo[0], q[0]), hi[0] = Math.max(hi[0], q[0]), lo[1] = Math.min(lo[1], q[1]), hi[1] = Math.max(hi[1], q[1]);
		}
	}
	return { lo, hi };
}

// How many cells tall a voxel model is made for a sprite height in px: at least 64, so small sprites are drawn
// from a finer model (a 32-cell model drawn at 32px turns eyes and mouths into single pixels or loses them)
export const MIN_MODEL_CELLS = 64;
export const modelCells = (height) => Math.max(MIN_MODEL_CELLS, Math.round(height));
// rest-pose height in cells, used to scale sprites to a target height
export function restHeight(m) {
	let lo = Infinity, hi = -Infinity;
	if (m.mesh) {
		for (const p of m.parts) for (let o = 0; o < p.tris.length; o += TRI) for (let c = 1; c < 18; c += 6) (lo = Math.min(lo, p.tris[o + c])), (hi = Math.max(hi, p.tris[o + c]));
		return hi > lo ? hi - lo : 1;
	}
	for (const p of m.parts) for (const v of p.voxels) (lo = Math.min(lo, v[1])), (hi = Math.max(hi, v[1] + 1));
	return hi > lo ? hi - lo : 1;
}

// ---------- Renderers (chosen per file) ----------
// Options layered on the same camera and rays. "app" is the original method
export const RENDERERS = [
	{ id: "app", name: "Built-in", note: "One sample per pixel center · 2-tone shading · dark outline · part border lines", opt: {} },
	{ id: "ss", name: "Multisample", note: "4×4 samples per pixel, most-covered color · painted only when over half covered", opt: { ss: 4 } },
	{ id: "thin", name: "Keep thin parts", note: "Paints at quarter coverage and prefers high-contrast minority colors · narrow gaps may fill in", opt: { ss: 4, thin: true } },
	{ id: "bands", name: "3-tone shading", note: "Lit top faces one step lighter · base · shadow", opt: { bands: 3 } },
	{ id: "ao", name: "Darken crevices", note: "Faces blocked by other voxels and undersides one step darker", opt: { ao: true } },
	{ id: "sel", name: "Colored outline", note: "Outline one step darker than the neighboring color · dark only at bottom and right", opt: { outline: "sel", partLine: "sel" } },
	{ id: "edge", name: "Edge accents", note: "Lines at large depth breaks · lighter top silhouette", opt: { crease: true, rim: true } },
	{ id: "mix1", name: "Combo 1", note: "Keep thin parts + 3-tone shading + darken crevices + stray pixel cleanup", opt: { ss: 4, thin: true, bands: 3, ao: true, clean: true } },
	{ id: "mix2", name: "Combo 2", note: "Combo 1 + colored outline + edge accents", opt: { ss: 4, thin: true, bands: 3, ao: true, outline: "sel", partLine: "sel", crease: true, rim: true, clean: true } },
];
// style: renderer id or an options object
export const rendererOpt = (style) => (typeof style === "object" && style ? style : (RENDERERS.find((r) => r.id === style) ?? RENDERERS[0]).opt);

// Render one image. view: { angle, elev, pose, scale (px per voxel), frame: { u0, v0, w, h } (tight fit if omitted), style (renderer) }
// Shadows and outlines snap to palette colors (no snapping without a palette)
const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
// default baked light direction (screen space: x right · y up · z out of screen)
// matches the light-direction grid (5×5) cell one step in from the top-left: x −1 · y +1
export const DEFAULT_LIGHT = unit([-0.45, 0.45, 0.771]);
const L = DEFAULT_LIGHT;
// option defaults (RENDERERS opt is layered on top)
export const RENDER_DEFAULTS = { ss: 1, cover: 0.5, thin: false, bands: 2, ao: false, outline: "dark", partLine: "dark", crease: false, rim: false, clean: false };

// one step lighter within the palette (similar hue, slightly warmer)
function lighter(rgb, pal) {
	if (!pal) return rgb.map((c) => Math.min(255, c * 1.22 + 12));
	const base = nearest(rgb, pal);
	const [bh, bs] = hueSat(base);
	const cands = pal.filter((p) => {
		// one step only: cap the luma gap so it doesn't jump to white
		if (luma(p) <= luma(base) + 8 || luma(p) > luma(base) + 70) return false;
		const [ph, ps] = hueSat(p);
		if (bs < 0.15) return ps < 0.35;
		if (ps < 0.15) return false;
		const dh = Math.min(Math.abs(ph - bh), 360 - Math.abs(ph - bh));
		return dh <= 50;
	});
	if (!cands.length) return base;
	const want = [base[0] * 1.25 + 14, base[1] * 1.2 + 10, base[2] * 1.1 + 4];
	return nearest(want, cands);
}
// one step darker within the palette; null if no similar darker color
function darker(rgb, pal) {
	const d = shadeColor(rgb, 0.66, pal);
	return d[0] === rgb[0] && d[1] === rgb[1] && d[2] === rgb[2] ? null : d;
}

// world cell occupancy (posed, rounded), for cross-part crevice darkening (AO)
function worldOcc(m, mats) {
	const occ = new Set();
	for (const p of m.parts) {
		const M = mats.get(p.name);
		for (const v of p.voxels) {
			const q = ap(M, [v[0] + 0.5, v[1] + 0.5, v[2] + 0.5]);
			occ.add(`${Math.floor(q[0])},${Math.floor(q[1])},${Math.floor(q[2])}`);
		}
	}
	return occ;
}

/*
 Renderer options (RENDERERS opt):
  ss: samples per pixel side. 1 = single center sample (original app)
  cover: paint when coverage is at least this value
  thin: keep high-contrast colors even at low coverage (thin parts · eyes)
  bands: 2 (original) | 3 (lit · base · shadow)
  ao: darken crevices and undersides one step
  outline: "dark" (palette color 0) | "sel" (one step darker than the neighbor) | null
  partLine: "dark" | "sel" | null — part borders
  crease: lines at depth breaks within the same part
  rim: lighten convex edges facing the light
  clean: remove isolated pixels
*/
export function render(m, view) {
	const { angle = 0, elev = 30, pose = {}, scale = 1, palette = null, outline = null, partLines = true, style = "app", maps = false, lightDir = null } = view;
	// lightDir false: no baked light (flat chosen colors regardless of face direction)
	const light = view.light ?? lightDir !== false;
	const LD = lightDir ? unit(lightDir) : L;
	const o = { ...RENDER_DEFAULTS, ...rendererOpt(style) };
	// without an outline color, draw neither outer nor part lines
	if (!outline) (o.outline = null), (o.partLine = null);
	if (!partLines) o.partLine = null;
	const cam = camera(angle, elev);
	let fr = view.frame;
	if (!fr) {
		const b = bounds(m, cam, pose);
		const pad = outline ? 1 : 0;
		fr = { u0: b.lo[0] - pad / scale, v0: b.hi[1] + pad / scale, w: Math.max(1, Math.ceil((b.hi[0] - b.lo[0]) * scale) + pad * 2), h: Math.max(1, Math.ceil((b.hi[1] - b.lo[1]) * scale) + pad * 2) };
	}
	const { w, h } = fr;
	const mats = partMatrices(m, pose);
	const camInv = inv(cam);
	const pal = palette?.length ? palette.map(hexRgb) : null;
	const cols = m.colors.map(hexRgb);
	const G = m.mesh
		? m.parts.map((p) => ({ name: p.name }))
		: grids(m)
				.filter(Boolean)
				.map((g) => ({ g, toLocal: mul(inv(mats.get(g.name)), camInv), rot: mats.get(g.name), M: mats.get(g.name) }));
	// crevice darkening reads voxel cells, so it applies to voxel models only
	const occ = o.ao && !m.mesh ? worldOcc(m, mats) : null;
	const FAR = 4096;
	const S = o.ss;
	// mesh: every sample's nearest triangle, found by drawing the triangles into a depth buffer at sample resolution
	const SB = m.mesh ? rasterMesh(m, mats, cam, fr, scale, S, FAR) : null;
	// G-buffer
	const part = new Int16Array(w * h).fill(-1), colorId = new Int16Array(w * h), depth = new Float32Array(w * h), level = new Int8Array(w * h);
	const nrm = new Float32Array(w * h * 3);
	for (let py = 0; py < h; py++)
		for (let px = 0; px < w; px++) {
			const hits = [];
			for (let sy = 0; sy < S; sy++)
				for (let sx = 0; sx < S; sx++) {
					if (SB) {
						const k = (py * S + sy) * SB.W + px * S + sx;
						if (SB.part[k] >= 0) hits.push({ gi: SB.part[k], hit: { t: SB.t[k], color: SB.color[k], n: [SB.n[k * 3], SB.n[k * 3 + 1], SB.n[k * 3 + 2]] } });
						continue;
					}
					const u = fr.u0 + (px + (sx + 0.5) / S) / scale;
					const v = fr.v0 - (py + (sy + 0.5) / S) / scale;
					let best = null;
					for (let gi = 0; gi < G.length; gi++) {
						const P = G[gi];
						const hit = cast(P.g, ap(P.toLocal, [u, v, FAR]), av(P.toLocal, [0, 0, -1]));
						if (hit && (!best || hit.t < best.hit.t)) best = { hit, gi };
					}
					if (best) hits.push(best);
				}
			const cov = hits.length / (S * S);
			if (!hits.length || cov < o.cover - 1e-9) {
				if (!(o.thin && hits.length)) continue;
			}
			// pick the (part, color) with the most samples; with thin, keep a high-contrast minority color
			const groups = new Map();
			for (const b of hits) {
				const k = `${b.gi}:${b.hit.color}`;
				const g = groups.get(k) ?? { n: 0, b, t: Infinity };
				g.n++;
				if (b.hit.t < g.t) (g.t = b.hit.t), (g.b = b);
				groups.set(k, g);
			}
			let pick = [...groups.values()].sort((a, b) => b.n - a.n || a.t - b.t)[0];
			if (o.thin) {
				const mean = hits.reduce((s, b) => s + luma(cols[b.hit.color - 1]), 0) / hits.length;
				let bestC = 0;
				for (const g of groups.values()) {
					if (g.n < S * S * 0.25) continue;
					const c = Math.abs(luma(cols[g.b.hit.color - 1]) - mean);
					if (c > 40 && c > bestC) (bestC = c), (pick = g);
				}
				// keep low-coverage pixels only for thin parts (when that part has high contrast here)
				if (cov < o.cover && bestC === 0 && cov < 0.25) continue;
			}
			const { hit, gi } = pick.b;
			const P = G[gi];
			const i = py * w + px;
			part[i] = gi;
			colorId[i] = hit.color;
			depth[i] = pick.t;
			// a mesh hit carries its camera-space normal; a voxel hit is turned into one
			const nc = hit.n ?? av(cam, av(P.rot, smoothNormal(P.g, hit.cell) ?? (() => { const f = [0, 0, 0]; f[hit.axis] = hit.sign; return f; })()));
			nrm.set(nc, i * 3);
			const dot = nc[0] * LD[0] + nc[1] * LD[1] + nc[2] * LD[2];
			let lv;
			if (!light) lv = 1;
			else if (o.bands === 3) lv = dot > 0.8 ? 2 : dot > 0.2 ? 1 : 0;
			else lv = 0.62 + 0.38 * Math.max(0, dot) >= 0.72 ? 1 : 0;
			if (occ) {
				// crevice if the cells around the empty cell in front of the hit face are blocked
				const f = [0, 0, 0];
				f[hit.axis] = hit.sign;
				const wc = ap(P.M, [hit.cell[0] + P.g.lo[0] + 0.5 + f[0], hit.cell[1] + P.g.lo[1] + 0.5 + f[1], hit.cell[2] + P.g.lo[2] + 0.5 + f[2]]);
				const wn = av(P.M, f).map(Math.round);
				const ax = wn.findIndex((x) => x !== 0);
				const [ua, va] = [0, 1, 2].filter((a) => a !== ax);
				const base = [Math.floor(wc[0]), Math.floor(wc[1]), Math.floor(wc[2])];
				// (1) crevice: at least 6 of the 8 cells around the empty cell in front of the face are blocked
				let n = 0;
				for (let a = -1; a <= 1; a++)
					for (let b = -1; b <= 1; b++) {
						if (!a && !b) continue;
						const q = [...base];
						q[ua] += a;
						q[va] += b;
						if (occ.has(q.join())) n++;
					}
				// (2) overhang: 1-3 cells above the empty cell in front of a side/down face are blocked (under chin · brim · arm)
				let under = false;
				if (wn[1] <= 0) for (let k = 1; k <= 3 && !under; k++) under = occ.has([base[0], base[1] + k, base[2]].join());
				if (n >= 6 || under) lv -= 1;
			}
			level[i] = lv;
		}
	// resolve colors
	const cache = new Map();
	const shade = (cid, lv) => {
		const k = `${cid}:${lv}`;
		if (cache.has(k)) return cache.get(k);
		const base = pal ? nearest(cols[cid - 1], pal) : cols[cid - 1];
		if (!light) return base;
		let c = base;
		if (lv >= 2) c = lighter(base, pal);
		else if (lv <= 0) {
			c = shadeColor(base, 0.66, pal);
			if (lv <= -1) c = darker(c, pal) ?? c;
		}
		cache.set(k, c);
		return c;
	};
	const data = new Uint8ClampedArray(w * h * 4);
	const put = (i, c) => ((data[i * 4] = c[0]), (data[i * 4 + 1] = c[1]), (data[i * 4 + 2] = c[2]), (data[i * 4 + 3] = 255));
	const shown = new Array(w * h).fill(null);
	for (let i = 0; i < w * h; i++) if (part[i] >= 0) put(i, (shown[i] = shade(colorId[i], level[i])));
	// maps: unshaded color (albedo) · normal map (screen space x right · y up · z out → 0-255, same convention as Godot 2D)
	const alb = maps ? new Uint8ClampedArray(w * h * 4) : null, nmap = maps ? new Uint8ClampedArray(w * h * 4) : null;
	const putA = (i, c) => alb && ((alb[i * 4] = c[0]), (alb[i * 4 + 1] = c[1]), (alb[i * 4 + 2] = c[2]), (alb[i * 4 + 3] = 255));
	const putN = (i, n) => nmap && ((nmap[i * 4] = Math.round((n[0] * 0.5 + 0.5) * 255)), (nmap[i * 4 + 1] = Math.round((n[1] * 0.5 + 0.5) * 255)), (nmap[i * 4 + 2] = Math.round((n[2] * 0.5 + 0.5) * 255)), (nmap[i * 4 + 3] = 255));
	if (maps)
		for (let i = 0; i < w * h; i++) {
			if (part[i] < 0) continue;
			putA(i, shade(colorId[i], 1));
			const n = [nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]], l = Math.hypot(...n) || 1;
			putN(i, n.map((q) => q / l));
		}
	// lighten convex edges on the light side (left · top) where the neighbor is empty or far behind
	if (o.rim)
		for (let y = 0; y < h; y++)
			for (let x = 0; x < w; x++) {
				const i = y * w + x;
				if (part[i] < 0 || level[i] < 1) continue;
				const up = y > 0 ? i - w : -1;
				// only upward-facing top silhouette edges (avoids speckles inside curved surfaces)
				if (up >= 0 && part[up] < 0 && nrm[i * 3 + 1] > 0.45) put(i, (shown[i] = lighter(shown[i], pal)));
			}
	const oc = outline ? hexRgb(outline) : [0, 0, 0];
	const selOf = (c) => darker(c, pal) ?? oc;
	// part borders · creases within a part
	const lines = [];
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			const i = y * w + x, a = part[i];
			if (a < 0) continue;
			for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
				if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
				const j = ny * w + nx, b = part[j];
				if (b < 0) continue;
				if (o.partLine && b !== a && depth[i] - depth[j] > 0.5) {
					lines.push([i, o.partLine]);
					break;
				}
				if (o.crease && b === a && depth[i] - depth[j] > 3.5) {
					lines.push([i, "sel"]);
					break;
				}
			}
		}
	for (const [i, kind] of lines) {
		const c = kind === "dark" ? oc : selOf(shown[i]);
		put(i, c);
		putA(i, c);
	}
	// outer outline
	if (o.outline) {
		const filled = (x, y) => x >= 0 && y >= 0 && x < w && y < h && part[y * w + x] >= 0;
		const add = [];
		for (let y = 0; y < h; y++)
			for (let x = 0; x < w; x++) {
				if (filled(x, y)) continue;
				const nb = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].filter(([a, b]) => filled(a, b));
				if (!nb.length) continue;
				let c = oc;
				if (o.outline === "sel") {
					// one step darker than the darkest neighbor
					const ns = nb.map(([a, b]) => shown[b * w + a]).sort((p, q) => luma(p) - luma(q));
					c = selOf(ns[0]);
					// bottom and right (away from the light) get the dark line for weight
					if (nb.some(([a, b]) => b < y || a < x) && !nb.some(([a, b]) => b > y || a > x)) c = oc;
				}
				add.push([y * w + x, c]);
			}
		// outline pixels have no face: use a screen-facing normal
		for (const [i, c] of add) put(i, c), putA(i, c), putN(i, [0, 0, 1]);
	}
	// isolated pixel: if all four neighbors share another color, take that color
	if (o.clean) {
		const px = (i) => (data[i * 4 + 3] ? (data[i * 4] << 16) | (data[i * 4 + 1] << 8) | data[i * 4 + 2] : -1);
		const fix = [];
		for (let y = 1; y < h - 1; y++)
			for (let x = 1; x < w - 1; x++) {
				const i = y * w + x, me = px(i);
				if (me < 0) continue;
				const ns = [px(i - 1), px(i + 1), px(i - w), px(i + w)];
				if (ns[0] >= 0 && ns.every((n) => n === ns[0]) && ns[0] !== me && part[i] >= 0) fix.push([i, ns[0]]);
			}
		for (const [i, c] of fix) put(i, [(c >> 16) & 255, (c >> 8) & 255, c & 255]);
	}
	return { w, h, data, frame: fr, alb, nmap };
}



// ---------- Mesh models ----------
// A mesh model has the same parts, pivots, parents and animations as a voxel model; each part holds triangles.
// Per triangle: three corners of (x, y, z, nx, ny, nz), then the color id (1-based, m.colors)
export const TRI = 19;
const unit3 = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const SEG = 16; // segments around round shapes

export function buildMesh(build, palette = [], frames = null) {
	const { colors, ci } = colorTable(palette);
	const parts = [];
	const anims = {};
	const num = (x, what) => {
		if (typeof x !== "number" || !isFinite(x)) throw new Error(`${what} must be a number (got ${JSON.stringify(x)})`);
		return x;
	};
	const vec = (v, what) => {
		if (!Array.isArray(v) || v.length !== 3) throw new Error(`${what} must be [x, y, z] (got ${JSON.stringify(v)})`);
		return v.map((x) => num(x, what));
	};
	const k = {
		palette: [...palette],
		c: (i) => palette[i] ?? (() => { throw new Error(`palette has no color #${i} (${palette.length} colors)`); })(),
		part(name, opt = {}) {
			if (parts.some((p) => p.name === name)) throw new Error(`duplicate part name: ${name}`);
			const tris = [];
			// opt.rot [x, y, z] (degrees, Z then Y then X like poses) turns a shape about its own center
			const place = (center, opt) => (opt?.rot ? mul(T(...center), mul(RX(opt.rot[0] ?? 0), mul(RY(opt.rot[1] ?? 0), mul(RZ(opt.rot[2] ?? 0), T(-center[0], -center[1], -center[2]))))) : null);
			const tri = (X, col, a, na, b, nb, c, nc) => {
				if (Math.hypot(...cross(sub3(b, a), sub3(c, a))) < 1e-9) return; // no area (a pole of a round shape)
				for (const [p, n] of [[a, na], [b, nb], [c, nc]]) {
					const q = X ? ap(X, p) : p, r = X ? av(X, n) : n;
					tris.push(q[0], q[1], q[2], r[0], r[1], r[2]);
				}
				tris.push(col);
			};
			// rings of [point, normal], each joined to the next with quads (closed around)
			const rings = (X, col, R) => {
				for (let i = 0; i + 1 < R.length; i++)
					for (let j = 0; j < R[i].length; j++) {
						const j2 = (j + 1) % R[i].length, A = R[i], B = R[i + 1];
						tri(X, col, A[j][0], A[j][1], A[j2][0], A[j2][1], B[j2][0], B[j2][1]);
						tri(X, col, A[j][0], A[j][1], B[j2][0], B[j2][1], B[j][0], B[j][1]);
					}
			};
			const segs = (opt) => Math.max(3, Math.min(64, Math.round(opt?.seg ?? SEG)));
			const flat = (X, col, pts) => {
				const n = unit3(cross(sub3(pts[1], pts[0]), sub3(pts[2], pts[0])));
				for (let i = 1; i + 1 < pts.length; i++) tri(X, col, pts[0], n, pts[i], n, pts[i + 1], n);
			};
			const P = {
				name,
				pivot: opt.pivot ?? [0, 0, 0],
				parent: opt.parent ?? null,
				tris,
				// box between two corners
				box(a, b, c, o) {
					vec(a, "box corner"), vec(b, "box corner");
					const lo = a.map((x, i) => Math.min(x, b[i])), hi = a.map((x, i) => Math.max(x, b[i]));
					const X = place(lo.map((x, i) => (x + hi[i]) / 2), o), col = ci(c);
					const v = (i) => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]];
					for (const f of [[0, 2, 6, 4], [1, 5, 7, 3], [0, 4, 5, 1], [2, 3, 7, 6], [0, 1, 3, 2], [4, 6, 7, 5]]) flat(X, col, f.map(v));
					return P;
				},
				// ellipsoid: r is a number or [rx, ry, rz]
				ellipsoid(center, r, c, o) {
					vec(center, "ellipsoid center");
					const [rx, ry, rz] = typeof r === "number" ? [r, r, r] : vec(r, "ellipsoid radius");
					const n = segs(o), m = Math.max(2, Math.round(n / 2)), X = place(center, o);
					const R = [];
					for (let i = 0; i <= m; i++) {
						const ph = -Math.PI / 2 + (Math.PI * i) / m, cp = Math.cos(ph), sp = Math.sin(ph);
						R.push(Array.from({ length: n }, (_, j) => {
							const th = (2 * Math.PI * j) / n, d = [cp * Math.cos(th), sp, cp * Math.sin(th)];
							return [[center[0] + rx * d[0], center[1] + ry * d[1], center[2] + rz * d[2]], unit3([d[0] / rx, d[1] / ry, d[2] / rz])];
						}));
					}
					rings(X, ci(c), R);
					return P;
				},
				sphere(center, r, c, o) {
					return P.ellipsoid(center, r, c, o);
				},
				// upright cylinder: base center, radius (number or [rx, rz]), height. o.r2: top radius (0 makes a cone)
				cylinder(base, r, h, c, o) {
					vec(base, "cylinder base"), num(h, "cylinder height");
					const [rx, rz] = typeof r === "number" ? [r, r] : r;
					const k2 = (o?.r2 ?? Math.max(rx, rz)) / Math.max(rx, rz, 1e-9);
					const n = segs(o), X = place([base[0], base[1] + h / 2, base[2]], o);
					const at = (y, s, nrm) => Array.from({ length: n }, (_, j) => {
						const th = (2 * Math.PI * j) / n;
						return [[base[0] + rx * s * Math.cos(th), base[1] + y, base[2] + rz * s * Math.sin(th)], nrm ?? unit3([Math.cos(th) / rx, ((1 - k2) * Math.max(rx, rz)) / h, Math.sin(th) / rz])];
					});
					rings(X, ci(c), [at(0, 0, [0, -1, 0]), at(0, 1, [0, -1, 0]), at(0, 1), at(h, k2), at(h, k2, [0, 1, 0]), at(h, 0, [0, 1, 0])]);
					return P;
				},
				cone(base, r, h, c, o) {
					return P.cylinder(base, r, h, c, { ...o, r2: 0 });
				},
				// round limb from point a to point b: radius r at a, o.r2 at b (default r), rounded ends
				capsule(a, b, r, c, o) {
					vec(a, "capsule end"), vec(b, "capsule end"), num(r, "capsule radius");
					const r2 = o?.r2 ?? r, d = unit3(sub3(b, a));
					const e1 = unit3(cross(Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], d)), e2 = cross(d, e1);
					const n = segs(o), m = Math.max(2, Math.round(n / 4)), X = place(a.map((x, i) => (x + b[i]) / 2), o);
					const ring = (C, rad, ph) => Array.from({ length: n }, (_, j) => {
						const th = (2 * Math.PI * j) / n, cp = Math.cos(ph), sp = Math.sin(ph);
						const nn = [0, 1, 2].map((i) => cp * (Math.cos(th) * e1[i] + Math.sin(th) * e2[i]) + sp * d[i]);
						return [[C[0] + rad * nn[0], C[1] + rad * nn[1], C[2] + rad * nn[2]], nn];
					});
					const R = [];
					for (let i = 0; i <= m; i++) R.push(ring(a, r, -Math.PI / 2 + (Math.PI / 2) * (i / m)));
					for (let i = 0; i <= m; i++) R.push(ring(b, r2, (Math.PI / 2) * (i / m)));
					rings(X, ci(c), R);
					return P;
				},
				// shape turned about the upright axis through base: profile [[radius, height], ...] from bottom to top
				lathe(base, profile, c, o) {
					vec(base, "lathe base");
					if (!Array.isArray(profile) || profile.length < 2) throw new Error("lathe profile needs at least 2 [radius, height] points");
					const n = segs(o), X = place(base, o);
					const R = profile.map((p, i) => {
						const q = profile[Math.max(0, i - 1)], s = profile[Math.min(profile.length - 1, i + 1)];
						const nr = s[1] - q[1], ny = -(s[0] - q[0]), l = Math.hypot(nr, ny) || 1;
						return Array.from({ length: n }, (_, j) => {
							const th = (2 * Math.PI * j) / n;
							return [[base[0] + num(p[0], "lathe radius") * Math.cos(th), base[1] + num(p[1], "lathe height"), base[2] + p[0] * Math.sin(th)], [(nr / l) * Math.cos(th), ny / l, (nr / l) * Math.sin(th)]];
						});
					});
					rings(X, ci(c), R);
					return P;
				},
				// any flat polygons: points [[x, y, z], ...] and faces [[i, j, k, ...], ...] (indexes into points)
				mesh(points, faces, c, o) {
					points.forEach((p) => vec(p, "mesh point"));
					const X = o?.rot ? place(points.reduce((s, p) => s.map((x, i) => x + p[i] / points.length), [0, 0, 0]), o) : null, col = ci(c);
					for (const f of faces) {
						if (f.some((i) => !points[i])) throw new Error(`mesh face ${JSON.stringify(f)} names a missing point (${points.length} points)`);
						flat(X, col, f.map((i) => points[i]));
					}
					return P;
				},
				tri(a, b, c3, c) {
					return P.mesh([a, b, c3], [[0, 1, 2]], c);
				},
			};
			parts.push(P);
			return P;
		},
		anim: animMaker(anims, frames),
	};
	build(k);
	for (const p of parts) if (p.parent && !parts.some((q) => q.name === p.parent)) throw new Error(`parent part ${p.parent} of ${p.name} does not exist`);
	return { mesh: true, colors, parts: parts.map((p) => ({ name: p.name, pivot: p.pivot, parent: p.parent, tris: Float32Array.from(p.tris) })), anims, edits: [], skipped: [] };
}
// model.mjs for the file's 3D method
export const buildAny = (method, build, palette, edits, frames) => (method === "mesh" ? buildMesh(build, palette, frames) : buildModel(build, palette, edits, frames));

// Nearest triangle per sample (S × S samples per pixel) of the frame: part index, depth (same units as the voxel rays),
// color id and camera-space normal (facing the camera)
function rasterMesh(m, mats, cam, fr, scale, S, FAR) {
	const W = fr.w * S, H = fr.h * S, k = scale * S;
	const part = new Int16Array(W * H).fill(-1), t = new Float32Array(W * H).fill(Infinity), color = new Int16Array(W * H), n = new Float32Array(W * H * 3);
	const E = (a, b, x, y) => (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
	m.parts.forEach((p, gi) => {
		const M = mul(cam, mats.get(p.name)), T = p.tris;
		for (let o = 0; o < T.length; o += TRI) {
			const Q = [], N = [];
			for (let c = 0; c < 18; c += 6) {
				const q = ap(M, [T[o + c], T[o + c + 1], T[o + c + 2]]);
				Q.push([(q[0] - fr.u0) * k - 0.5, (fr.v0 - q[1]) * k - 0.5, FAR - q[2]]);
				N.push(av(M, [T[o + c + 3], T[o + c + 4], T[o + c + 5]]));
			}
			const [a, b, c] = Q, area = E(a, b, c[0], c[1]);
			if (Math.abs(area) < 1e-12) continue;
			// a triangle seen from behind shows its other side: turn its normals toward the camera
			const back = N[0][2] + N[1][2] + N[2][2] < 0 ? -1 : 1;
			const x0 = Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]))), x1 = Math.min(W - 1, Math.floor(Math.max(a[0], b[0], c[0])));
			const y0 = Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]))), y1 = Math.min(H - 1, Math.floor(Math.max(a[1], b[1], c[1])));
			for (let y = y0; y <= y1; y++)
				for (let x = x0; x <= x1; x++) {
					const w0 = E(b, c, x, y) / area, w1 = E(c, a, x, y) / area, w2 = 1 - w0 - w1;
					if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
					const z = w0 * a[2] + w1 * b[2] + w2 * c[2], i = y * W + x;
					if (z >= t[i]) continue;
					t[i] = z;
					part[i] = gi;
					color[i] = T[o + 18];
					const v = unit3([0, 1, 2].map((d) => back * (w0 * N[0][d] + w1 * N[1][d] + w2 * N[2][d])));
					n[i * 3] = v[0], n[i * 3 + 1] = v[1], n[i * 3 + 2] = v[2];
				}
		}
	});
	return { W, part, t, color, n };
}

// outward normal = sum of directions to empty cells within radius 3; cached per cell
const NR = 3;
function smoothNormal(G, c) {
	G.normals ??= new Map();
	const key = c[0] + G.n[0] * (c[1] + G.n[1] * c[2]);
	if (G.normals.has(key)) return G.normals.get(key);
	let x = 0, y = 0, z = 0, W = 0;
	for (let dz = -NR; dz <= NR; dz++)
		for (let dy = -NR; dy <= NR; dy++)
			for (let dx = -NR; dx <= NR; dx++) {
				if (!dx && !dy && !dz) continue;
				const a = c[0] + dx, b = c[1] + dy, e = c[2] + dz;
				const inside = a >= 0 && b >= 0 && e >= 0 && a < G.n[0] && b < G.n[1] && e < G.n[2];
				if (inside && G.g[a + G.n[0] * (b + G.n[1] * e)]) continue;
				const w = 1 / (dx * dx + dy * dy + dz * dz);
				(x += dx * w), (y += dy * w), (z += dz * w), (W += w);
			}
	const l = Math.hypot(x, y, z);
	// thin parts (strings · 1-cell shells) cancel out front/back, so fall back to the face normal
	const n = l > 0.25 * W ? [x / l, y / l, z / l] : null;
	G.normals.set(key, n);
	return n;
}

// direction angle → sheet tag name (multiples of 45° use compass names)
const COMPASS = ["s", "sw", "w", "nw", "n", "ne", "e", "se"];
export const dirKey = (a) => (((a % 360) + 360) % 360) % 45 === 0 ? COMPASS[(((a % 360) + 360) % 360) / 45] : `a${Math.round(((a % 360) + 360) % 360)}`;

// ---------- Fixed frame size ----------
// cell {w, h} (px): every frame of every direction is exactly this size. Each direction's frame puts the ground point under the
// rest pose's center at the same pixel: horizontally centered, cellFoot px above the bottom edge. A raised view draws the front
// of the footprint below that point, so the room below grows with the view angle
export const cellFoot = (cell, elev) => Math.min(Math.floor(cell.h / 2), Math.round((cell.w / 2) * Math.sin(Math.abs(elev) * RAD)));
// Ground point under the rest pose's center (model units)
function groundPoint(m) {
	const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
	if (m.mesh) {
		for (const p of m.parts) for (let o = 0; o < p.tris.length; o += TRI) for (let c = 0; c < 18; c += 6) for (let a = 0; a < 3; a++) (lo[a] = Math.min(lo[a], p.tris[o + c + a])), (hi[a] = Math.max(hi[a], p.tris[o + c + a]));
		return isFinite(lo[0]) ? [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2] : [0, 0, 0];
	}
	for (const p of m.parts) for (const v of p.voxels) for (let a = 0; a < 3; a++) (lo[a] = Math.min(lo[a], v[a])), (hi[a] = Math.max(hi[a], v[a] + 1));
	return isFinite(lo[0]) ? [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2] : [0, 0, 0];
}
function cellFrame(cam, g, scale, cell, foot) {
	const q = ap(cam, g);
	return { u0: q[0] - cell.w / 2 / scale, v0: q[1] + (cell.h - foot) / scale, w: cell.w, h: cell.h };
}
// Guide for the 3D view: the space whose every point is drawn inside the frame in every chosen direction.
// Returned as outlines (closed loops of [x, y, z] in model units) of its cross-section at each height
export function cellGuide(m, { angles, elev, height, cell }) {
	const scale = height / restHeight(m);
	const g = groundPoint(m);
	const foot = cellFoot(cell, elev);
	const span = (4 * Math.max(cell.w, cell.h)) / scale;
	// half-planes a·x + b·z <= c(y), from each direction's frame edges
	const planes = [];
	for (const a of angles.length ? angles : [0]) {
		const cam = camera(a, elev);
		const f = cellFrame(cam, g, scale, cell, foot);
		const R = [cam.slice(0, 3), cam.slice(4, 7)];
		planes.push([R[0], 1, f.u0 + f.w / scale], [R[0], -1, -f.u0], [R[1], 1, f.v0], [R[1], -1, -(f.v0 - f.h / scale)]);
	}
	const section = (y) => {
		let poly = [[g[0] - span, g[2] - span], [g[0] + span, g[2] - span], [g[0] + span, g[2] + span], [g[0] - span, g[2] + span]];
		for (const [r, sg, lim] of planes) {
			const A = sg * r[0], B = sg * r[2], C = lim * 1 - sg * r[1] * y;
			const inside = (p) => A * p[0] + B * p[1] <= C + 1e-9;
			const out = [];
			for (let i = 0; i < poly.length; i++) {
				const P = poly[i], Q = poly[(i + 1) % poly.length];
				if (inside(P)) out.push(P);
				if (inside(P) !== inside(Q)) {
					const t = (C - A * P[0] - B * P[1]) / (A * (Q[0] - P[0]) + B * (Q[1] - P[1]));
					out.push([P[0] + t * (Q[0] - P[0]), P[1] + t * (Q[1] - P[1])]);
				}
			}
			poly = out;
			if (poly.length < 3) return null;
		}
		return poly;
	};
	const loops = [];
	const step = Math.max(1, Math.round(restHeight(m) / 8));
	let last = null, y = g[1];
	for (; y <= g[1] + span; y += step) {
		const p = section(y);
		if (!p) break;
		loops.push(p.map(([x, z]) => [x, y, z]));
		last = y;
	}
	// close the top: the highest level that still has room (within one step)
	if (last != null) {
		let lo = last, hi = last + step;
		for (let i = 0; i < 12; i++) { const mid = (lo + hi) / 2; section(mid) ? (lo = mid) : (hi = mid); }
		const p = lo > last + 1e-3 ? section(lo) : null;
		if (p) loops.push(p.map(([x, z]) => [x, lo, z]));
	}
	return loops;
}
// Copy the w×h window at (x, y) out of a W-wide image with any number of channels
function cropTo(arr, W, H, x, y, w, h) {
	if (!arr) return arr;
	const ch = arr.length / (W * H);
	const out = new arr.constructor(w * h * ch);
	for (let r = 0; r < h; r++) out.set(arr.subarray(((r + y) * W + x) * ch, ((r + y) * W + x + w) * ch), r * w * ch);
	return out;
}

// Sprite sheet: direction × animation × frame in one row. All frames share one size (feet stay in place)
// empty anims: one rest-pose image per direction (tag idle_<dir>)
// firstFrame: only the first frame of each animation (preview). boxAnims: animations that define the frame box (fits every pose)
// cell: fixed frame size {w, h} (see cellFoot). Parts of a pose outside it are cut off and listed in meta.over
export function renderSheet(m, { angles, elev, height, anims, palette, outline, style = "app", maps = false, lightDir = null, firstFrame = false, boxAnims = null, cell = null }) {
	const scale = height / restHeight(m);
	const list = anims.length ? anims.filter((a) => m.anims[a]) : [];
	const jobs = [];
	for (const name of list.length ? list : ["idle"]) {
		const A = list.length ? m.anims[name] : { fps: 1, frames: [{}] };
		for (const a of angles) jobs.push({ name, a, A });
	}
	// one frame box: union of every pose and direction
	const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
	const boxList = boxAnims ? boxAnims.filter((a) => m.anims[a]) : null;
	const boxJobs = boxList?.length ? boxList.flatMap((name) => angles.map((a) => ({ a, A: m.anims[name] }))) : jobs;
	for (const j of boxJobs)
		for (const pose of j.A.frames) {
			const b = bounds(m, camera(j.a, elev), pose);
			lo[0] = Math.min(lo[0], b.lo[0]), lo[1] = Math.min(lo[1], b.lo[1]), hi[0] = Math.max(hi[0], b.hi[0]), hi[1] = Math.max(hi[1], b.hi[1]);
		}
	const pad = outline ? 1 : 0;
	const frame = { u0: lo[0] - pad / scale, v0: hi[1] + pad / scale, w: Math.ceil((hi[0] - lo[0]) * scale) + pad * 2, h: Math.ceil((hi[1] - lo[1]) * scale) + pad * 2 };
	const frames = [], albs = [], nmaps = [], ms = [], tags = [];
	const g = cell ? groundPoint(m) : null;
	const foot = cell ? cellFoot(cell, elev) : 0;
	const over = new Map();
	for (const j of jobs) {
		const from = frames.length;
		const tag = `${j.name}_${dirKey(j.a)}`;
		const cam = cell ? camera(j.a, elev) : null;
		const cf = cell ? cellFrame(cam, g, scale, cell, foot) : null;
		for (const pose of firstFrame ? j.A.frames.slice(0, 1) : j.A.frames) {
			let r;
			if (!cell) r = render(m, { angle: j.a, elev, pose, scale, palette, outline, frame, style, maps, lightDir });
			else {
				// Box corners are loose, so a pose that may stick out is drawn in a frame large enough to hold it, then cut to the cell
				const b = bounds(m, cam, pose);
				const pad = outline ? 1 : 0;
				const L = Math.max(0, Math.ceil((cf.u0 - b.lo[0]) * scale) + pad), T = Math.max(0, Math.ceil((b.hi[1] - cf.v0) * scale) + pad);
				const Rt = Math.max(0, Math.ceil((b.hi[0] - cf.u0) * scale) + pad - cell.w), Bt = Math.max(0, Math.ceil((cf.v0 - b.lo[1]) * scale) + pad - cell.h);
				if (!(L || T || Rt || Bt)) r = render(m, { angle: j.a, elev, pose, scale, palette, outline, frame: cf, style, maps, lightDir });
				else {
					const W = cell.w + L + Rt, H = cell.h + T + Bt;
					const big = render(m, { angle: j.a, elev, pose, scale, palette, outline, frame: { u0: cf.u0 - L / scale, v0: cf.v0 + T / scale, w: W, h: H }, style, maps, lightDir });
					// how far painted pixels reach past each edge
					let out = 0;
					for (let y = 0; y < H; y++)
						for (let x = 0; x < W; x++)
							if (big.data[(y * W + x) * 4 + 3]) out = Math.max(out, L - x, x - (L + cell.w - 1), T - y, y - (T + cell.h - 1));
					if (out > 0) {
						const o = over.get(tag) ?? { tag, frames: 0, px: 0 };
						o.frames++;
						o.px = Math.max(o.px, out);
						over.set(tag, o);
					}
					r = { data: cropTo(big.data, W, H, L, T, cell.w, cell.h), alb: cropTo(big.alb, W, H, L, T, cell.w, cell.h), nmap: cropTo(big.nmap, W, H, L, T, cell.w, cell.h) };
				}
			}
			frames.push(r.data);
			if (maps) albs.push(r.alb), nmaps.push(r.nmap);
			ms.push(Math.round(1000 / j.A.fps));
		}
		tags.push({ name: tag, from, to: frames.length - 1, angle: j.a });
	}
	if (cell) (frame.w = cell.w), (frame.h = cell.h);
	// box-corner bounds are loose at diagonal angles: crop all frames together to the painted area (feet stay put)
	let x0 = frame.w, y0 = frame.h, x1 = -1, y1 = -1;
	for (const f of frames)
		for (let y = 0; y < frame.h; y++)
			for (let x = 0; x < frame.w; x++)
				if (f[(y * frame.w + x) * 4 + 3]) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
	// first-frame previews can't know the crop, so keep the box (stable across animation changes). A fixed cell is never cropped
	if (x1 < 0 || firstFrame || cell) (x0 = y0 = 0), (x1 = frame.w - 1), (y1 = frame.h - 1);
	const fw = x1 - x0 + 1, fh = y1 - y0 + 1;
	const W = fw * frames.length;
	const strip = (list) => {
		const out = new Uint8ClampedArray(W * fh * 4);
		list.forEach((f, i) => {
			for (let y = 0; y < fh; y++) out.set(f.subarray(((y + y0) * frame.w + x0) * 4, ((y + y0) * frame.w + x0 + fw) * 4), (y * W + i * fw) * 4);
		});
		return out;
	};
	const data = strip(frames);
	const albedo = maps ? strip(albs) : null, normal = maps ? strip(nmaps) : null;
	frame.w = fw;
	frame.h = fh;
	const used = new Set();
	for (let i = 0; i < data.length; i += 4) if (data[i + 3]) used.add(rgbHex([data[i], data[i + 1], data[i + 2]]));
	return { width: W, height: frame.h, data, albedo, normal, meta: { w: frame.w, h: frame.h, frames: frames.length, ms, tags, palette: [...used], ...(cell ? { cell: true, over: [...over.values()] } : {}) } };
}

// ---------- Block the voxel editor writes at the end of model.mjs ----------
const EDITS_MARK = "// ---- Cells the user edited in the voxel editor (written by the app) ----";

// strip the app-written block (from the marker line or export const edits to the end of that array) and append a new one
export function withEdits(src, edits) {
	let i = src.indexOf(EDITS_MARK);
	if (i < 0) i = src.search(/^export const edits\b/m);
	let base = src;
	if (i >= 0) {
		const end = src.indexOf("\n];", i);
		base = src.slice(0, i) + (end < 0 ? "" : src.slice(end + 3));
	}
	base = base.replace(/\s+$/, "");
	if (!edits.length) return `${base}\n`;
	return `${base}\n\n${EDITS_MARK}\n// [part, x, y, z, color] · null color = removed cell. Applied in this order after build\nexport const edits = [\n${edits.map((e) => `\t${JSON.stringify(e)},`).join("\n")}\n];\n`;
}
