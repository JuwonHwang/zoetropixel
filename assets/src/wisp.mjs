// Lantern wisp: a horned bone mask in a violet cowl, a mantle open at the chest around a teal core,
// a flame tail under a tattered hem, two sashes on spring chains and three rune shards on a tilted orbit.
import { createKit, r } from "../../src/engine/kit.mjs";

const k = createKit("wisp", {
	desc: "Floating lantern spirit: horned bone mask, violet cowl and mantle around an amber core, teal flame body, three orbiting rune shards",
	size: 3.0, pivot: [0.5, 0.92], style: { angle: 330, elev: 10 },
});

// materials
k.mat("bone", "stone", "#eadfc4", { shadow_hue: 300, contrast: 0.8 });
k.mat("robe", "cloth", "#4b3a80", { shadow_hue: 285 });
k.mat("sash", "cloth", "#c8415a", { shadow_hue: 320 });
k.mat("horn", "stone", "#3b3149", { shadow_hue: 270 });
k.mat("void", "flat", "#1d1533");
k.mat("gold", "metal", "#dba441", { shadow_hue: 20 });
k.mat("rune", "stone", "#6f7dab", { shadow_hue: 265 });
k.mat("flame", "energy", "#2fdcc4", { emission: 1, ramp: ["#125a7c", "#149c9f", "#2fdcc4", "#93f7dc", "#e6fff4"], base: 2 });
k.mat("eye", "energy", "#7dfbe6", { emission: 1, ramp: ["#149c9f", "#2fdcc4", "#4ff0d8", "#7dfbe6", "#b9fff0"], base: 2 });
k.mat("core", "energy", "#ffb53c", { emission: 1, ramp: ["#b23c1c", "#ee7a22", "#ffb53c", "#ffd66e", "#fff0b0"], base: 2 });
k.mat("ember", "energy", "#7dfbe6", { emission: 1, ramp: ["#149c9f", "#2fdcc4", "#7dfbe6", "#c8fff2", "#ffffff"], base: 2 });
k.mat("spark", "energy", "#ffd66e", { emission: 1, ramp: ["#ee7a22", "#ffb53c", "#ffd66e", "#fff0b0", "#ffffff"], base: 2 });

k.group("mask", 0.05);
k.group("hood", 0.08);
k.group("robe", 0.05);
k.group("flame", 0.08);
k.group("sashL", 0.03);
k.group("sashR", 0.03);

// skeleton
const C = [0, 1.24, 0.3]; // core center
k.bone("root", [0, 1.25, 0]);
k.bone("body", [0, 1.05, 0], { parent: "root" });
k.bone("head", [0, 1.55, 0.02], { parent: "body", lod: [[16, 1.25], [32, 1.12], [64, 1.0]] });
k.bone("hoodtail", [0, 2.14, -0.26], { parent: "head", tip: [0, 1.98, -0.82] });
const TAIL = [[0, 1.08, 0], [0.03, 0.78, -0.05], [-0.04, 0.48, -0.17], [0.08, 0.14, -0.46]];
for (let i = 0; i < 3; i++) k.bone(`tail${i + 1}`, TAIL[i], { parent: i ? `tail${i}` : "root", tip: TAIL[i + 1] });
const SASH = [[0.42, 1.43, -0.08], [0.66, 1.2, -0.18], [0.76, 0.9, -0.28], [0.74, 0.58, -0.4]];
for (const [s, x] of [["L", 1], ["R", -1]]) {
	for (let i = 0; i < 3; i++) {
		const a = SASH[i], b = SASH[i + 1];
		k.bone(`sash${i + 1}${s}`, [a[0] * x, a[1], a[2]], { parent: i ? `sash${i}${s}` : "body", tip: [b[0] * x, b[1], b[2]] });
	}
}
k.bone("core", C);
k.bone("cage", C, { parent: "core" });
k.bone("fxA", C);
k.bone("fxB", C);
const OC = [0, 1.3, 0];
k.bone("tilt", OC);
k.bone("orbit", OC, { parent: "tilt" });
const OR = 1.0;
const SH = [0, 1, 2].map((i) => {
	const a = ((75 + i * 120) * Math.PI) / 180;
	return { name: `shard${i + 1}`, dir: [Math.cos(a), 0, Math.sin(a)], pos: [OR * Math.cos(a), OC[1], OR * Math.sin(a)] };
});
for (const s of SH) k.bone(s.name, s.pos, { parent: "orbit", lod: [[16, 1.4], [32, 1.2], [64, 1.0]] });

for (const b of ["tail2", "tail3"]) k.spring(b, { stiffness: 60, damping: 6, gravity: 0, limit: 60 });
k.spring("hoodtail", { stiffness: 70, damping: 7, gravity: 2, limit: 45 });
for (const s of ["L", "R"]) for (let i = 1; i <= 3; i++) k.spring(`sash${i}${s}`, { stiffness: 84 - i * 10, damping: 7, gravity: 4, limit: 50 });

// mask: bone face with a long painted chin, slanted glowing eyes, gold crest
k.shape("head", "bone", k.ell(0.27, 0.29, 0.17), { pos: [0, 1.9, 0.16], group: "mask" });
k.shape("head", "bone", k.cone(0.4, 0.015, 0.19, 0.03), { pos: [0, 1.68, 0.24], rot: [-14, 0, 0], group: "mask", blend: 0.1, region: { material: "sash", type: "below", axis: [0, 1, 0], offset: -0.11 } });
k.shape("head", "bone", k.ell(0.105, 0.062, 0.09), { pos: [0.122, 1.9, 0.31], rot: [0, 0, 22], group: "mask", op: "sub", blend: 0.01, mirror: true, lod: [41, 1e9] });
k.shape("head", "void", k.ell(0.105, 0.062, 0.03), { pos: [0.122, 1.9, 0.268], rot: [0, 0, 22], group: "socket", mirror: true, lod: [41, 1e9], priority: 2 });
k.shape("head", "eye", k.ell(0.062, 0.036, 0.03), { pos: [0.118, 1.895, 0.286], rot: [0, 0, 22], group: "eyes", mirror: true, landmark: [1, 1], landmark_max: 40, priority: 3 });
k.shape("head", "gold", k.extrude([[0, -0.1], [0.05, 0], [0, 0.13], [-0.05, 0]], 0.025, { bevel: 0.03 }), { pos: [0, 2.09, 0.28], rot: [-24, 0, 0], group: "crest", lod: [40, 1e9], priority: 1 });
// cowl and its trailing point
k.shape("head", "robe", k.ell(0.35, 0.36, 0.34), { pos: [0, 1.93, -0.06], group: "hood" });
k.shape("hoodtail", "robe", k.bez([0, 2.14, -0.2], [0, 2.3, -0.56], [0, 1.98, -0.82], 0.17, 0.03), { group: "hood" });
// horns
k.shape("head", "horn", k.bez([0.24, 2.06, 0.0], [0.62, 2.08, 0.0], [0.48, 2.58, 0.06], 0.09, 0.015), { group: "horn", mirror: true, min_px: 1 });
k.shape("head", "gold", k.torus(0.075, 0.025), { pos: [0.44, 2.14, 0.0], rot: [0, 0, -60], group: "hornring", mirror: true, lod: [56, 1e9] });
// mantle, open at the chest, with a tattered hem
k.shape("body", "robe", k.lathe([[0, 1.5], [0.24, 1.5], [0.5, 1.37], [0.47, 1.2], [0.36, 1.06], [0, 0.98]], { smooth: 3 }), { group: "robe", region: { material: "sash", type: "below", axis: [0, 1, 0], offset: 1.12 } });
k.shape("body", "robe", k.ell(0.2, 0.2, 0.26), { pos: [0, 1.24, 0.46], group: "robe", op: "sub", blend: 0.03 });
k.shape("body", "gold", k.torus(0.23, 0.04), { pos: [0, 1.5, -0.02], group: "collar" });
k.shape("body", "gold", k.sphere(0.075), { pos: [0.43, 1.44, -0.05], group: "clasp", mirror: true, lod: [40, 1e9] });
k.shape("tail1", "robe", k.extrude([[-0.13, 0.06], [0.13, 0.06], [0.02, -0.4]], 0.03, { bevel: 0.05 }), { pos: [0, 1.1, 0.33], rot: [10, 0, 0], group: "tatter", repeat: { type: "radial", n: 6, axis: "y", center: [0, 1.1, 0], angle: 360 }, min_px: 1 });
// flame body
k.shape("tail1", "flame", k.bez(TAIL[0], [0.06, 0.95, 0], TAIL[1], 0.27, 0.24), { group: "flame" });
k.shape("tail2", "flame", k.bez(TAIL[1], [0.02, 0.62, -0.06], TAIL[2], 0.24, 0.15), { group: "flame" });
k.shape("tail3", "flame", k.bez(TAIL[2], [-0.1, 0.3, -0.28], TAIL[3], 0.15, 0.012), { group: "flame", min_px: 1 });
// sashes: flat strips on spring chains, gold weights
const sheet = (a, b, w0, w1) => {
	const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...d);
	const az = (Math.asin(d[0] / L) * 180) / Math.PI, ax = (Math.atan2(-d[2], -d[1]) * 180) / Math.PI;
	return { prim: k.extrude([[-w0, 0.03], [w0, 0.03], [w1, -L - 0.03], [-w1, -L - 0.03]], 0.02, { round: 0.004 }), rot: [ax, 0, az] };
};
for (const [s, x] of [["L", 1], ["R", -1]]) {
	for (let i = 0; i < 3; i++) {
		const a = [SASH[i][0] * x, SASH[i][1], SASH[i][2]], b = [SASH[i + 1][0] * x, SASH[i + 1][1], SASH[i + 1][2]];
		const sh = sheet(a, b, 0.1 - i * 0.01, 0.09 - i * 0.01);
		if (i === 2) {
			const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
			sh.prim = k.extrude([[-0.08, 0.03], [0.08, 0.03], [0.15, -L - 0.12], [0, -L + 0.04], [-0.15, -L - 0.12]], 0.02, { round: 0.004 });
		}
		k.shape(`sash${i + 1}${s}`, "sash", sh.prim, { pos: a, rot: sh.rot, group: `sash${s}`, min_px: 1.2 });
	}
}
// core and its cage ring
k.shape("core", "core", k.sphere(0.135), { pos: C, group: "core" });
k.shape("cage", "gold", k.torus(0.18, 0.024), { pos: C, rot: [90, 0, 0], group: "cage", lod: [48, 1e9], min_px: 1 });
// effect rings: authored tiny inside the core, scaled up by clips
k.shape("fxA", "core", k.torus(0.02, 0.0028), { pos: C, group: "fxA" });
k.shape("fxB", "spark", k.torus(0.02, 0.0012), { pos: C, group: "fxB" });
// rune shards
for (const s of SH) {
	k.shape(s.name, "rune", k.lathe([[0, 0.3], [0.12, 0.06], [0.1, -0.06], [0, -0.34]]), { pos: s.pos, group: s.name, region: { material: "core", type: "stripes", size: 1, offset: 0.04, axis: [0, 1, 0], threshold: 0.08 } });
}

// ---------- animation ----------
const sc = (s, y = s, z = s) => ({ scale: [s, y, z] });
const hidden = sc(0.05);
const TILT = { tilt: r(9, 0, 7) };
// shards moved along their orbit radius by f (negative = toward the body), spread vertically by lift
const pull = (f, lift = 0, spin = 0) => Object.fromEntries(SH.map((s, i) => [s.name, { pos: [s.dir[0] * f, lift * (i - 1), s.dir[2] * f], rot: [0, 0, spin * (i % 2 ? -1 : 1)] }]));
const sash = (z1, x1 = 0, z2 = 0) => ({ sash1L: r(x1, 0, z1), sash1R: r(x1, 0, -z1), sash2L: r(0, 0, z2), sash2R: r(0, 0, -z2) });
const tail = (a, b = a, c = b) => ({ tail1: r(a, 0, 0), tail2: r(b, 0, 0), tail3: r(c, 0, 0) });

{
	const D = 2.4, e = 1 / 60;
	k.clip("float", {
		duration: D, desc: "Hover bob; shards ride a tilted orbit; flame body flickers; embers drift up",
		osc: [
			{ bone: "root", ch: "pos.y", amp: 0.06, freq: 1 }, { bone: "core", ch: "pos.y", amp: 0.06, freq: 1, phase: -0.04 },
			{ bone: "fxA", ch: "pos.y", amp: 0.06, freq: 1, phase: -0.04 }, { bone: "fxB", ch: "pos.y", amp: 0.06, freq: 1, phase: -0.04 },
			{ bone: "root", ch: "rot.z", amp: 2.5, freq: 1, phase: 0.2 }, { bone: "root", ch: "rot.x", amp: 3, freq: 1, phase: 0.45 },
			{ bone: "head", ch: "rot.x", amp: 3.5, freq: 1, phase: 0.62 }, { bone: "head", ch: "rot.z", amp: 2.5, freq: 1, phase: 0.05 },
			{ bone: "hoodtail", ch: "rot.x", amp: 5, freq: 1, phase: 0.8 },
			{ bone: "tail1", ch: "rot.z", amp: 6, freq: 1, phase: 0.3 }, { bone: "tail2", ch: "rot.z", amp: 12, freq: 2, phase: 0.1 },
			{ bone: "tail3", ch: "rot.x", amp: 16, freq: 3, phase: 0.4 }, { bone: "tail3", ch: "stretch", amp: 0.14, freq: 4 }, { bone: "tail2", ch: "stretch", amp: 0.07, freq: 3, phase: 0.3 },
			{ bone: "sash1L", ch: "rot.z", amp: 7, freq: 1, phase: 0.15 }, { bone: "sash1R", ch: "rot.z", amp: 7, freq: 1, phase: 0.6 },
			{ bone: "sash1L", ch: "rot.x", amp: 6, freq: 1, phase: 0.4 }, { bone: "sash1R", ch: "rot.x", amp: 6, freq: 1, phase: 0.9 },
			{ bone: "core", ch: "stretch", amp: 0.07, freq: 2 },
		],
		bursts: [
			{ t: 0, bone: "tail3", pos: [0, 0.34, -0.26], n: 16, dir: [0, 1, -0.5], speed: 0.5, spread: 0.6, gravity: -0.9, life: 1.0, size: 0.075, material: "ember", seed: 11, span: D, drag: 1.2 },
			{ t: 0, bone: "core", pos: C, n: 6, dir: [0, 1, 0.6], speed: 0.6, spread: 0.8, gravity: -0.6, life: 0.8, size: 0.06, material: "spark", seed: 4, span: D, drag: 1.5 },
		],
	}, [
		k.key(0, { ...TILT, orbit: r(0, 0, 0), cage: r(0, 0, 0) }),
		k.key(D - e, { orbit: r(0, -120 * (1 - e / D), 0), cage: r(0, 180 * (1 - e / D), 0) }, { ease: "linear" }),
	]);
}

// cast: gather (shards pull in, core swells, tail curls under) → held charge → the core is fired as a bolt
// with a ring and a flash → recoil → a new core kindles while the body settles
k.clip("cast", {
	duration: 1.7, loop: false, desc: "Gathers the shards and swells the core, holds the charge, fires the core as a bolt with a shock ring, recoils, rekindles",
	hitstops: [{ t: 0.7, dur: 0.12, shake: 1, flash: 0 }, { t: 0.785, dur: 0.05, shake: 2, flash: 2 }],
	trails: [{ bone: "core", a: [C[0], C[1] - 0.11, C[2]], b: [C[0], C[1] + 0.11, C[2]], from: 0.75, to: 0.95, life: 0.14, material: "spark", width: 0.07 }],
	bursts: [
		{ t: 0.1, pos: [0.95, 2.0, 0.4], n: 6, dir: [-0.95, -0.76, -0.1], speed: 2.0, spread: 0.12, life: 0.4, size: 0.07, material: "spark", seed: 1, span: 0.5 },
		{ t: 0.1, pos: [-0.95, 1.7, 0.5], n: 6, dir: [0.95, -0.46, -0.2], speed: 2.0, spread: 0.12, life: 0.4, size: 0.07, material: "spark", seed: 2, span: 0.5 },
		{ t: 0.1, pos: [0.3, 0.3, 0.8], n: 6, dir: [-0.3, 0.94, -0.5], speed: 2.0, spread: 0.12, life: 0.4, size: 0.07, material: "spark", seed: 3, span: 0.5 },
		{ t: 0.785, pos: [0, C[1], 0.6], n: 14, dir: [0, 0.1, 1], speed: 2.8, spread: 0.5, gravity: 1, life: 0.4, size: 0.09, material: "spark", seed: 7, drag: 2.5 },
		{ t: 1.02, bone: "core", pos: C, n: 8, dir: [0, 1, 0.2], speed: 0.9, spread: 0.8, gravity: -0.6, life: 0.5, size: 0.06, material: "ember", seed: 9, span: 0.3, drag: 2 },
	],
}, [
	k.key(0, { ...TILT, root: { rot: [0, 0, 0], pos: [0.0, 0.0, 0.0], stretch: 1 }, head: r(0, 0, 0), ...sash(0), ...tail(0), ...pull(0), orbit: r(0, 0, 0), core: { pos: [0, 0, 0], scale: [1, 1, 1] }, fxA: { ...hidden, rot: [90, 0, 0], pos: [0, 0, 0.3] }, fxB: { ...hidden, rot: [90, 0, 0], pos: [0, 0, 0.3] } }),
	k.key(0.5, { root: { rot: [-18, 0, 0], pos: [0.0, 0.032, -0.08], stretch: 1.08 }, head: r(-10, 0, 0), ...sash(62, -14, 30), ...tail(-30, -26, -22), ...pull(-0.52, -0.12), orbit: r(0, -150, 0), core: { pos: [0, 0.01, 0.02], scale: [1.9, 1.9, 1.9] } }, { ease: "inout" }),
	k.key(0.7, { root: { rot: [-22, 0, 0], pos: [0.0, 0.04, -0.1], stretch: 1.12 }, head: r(-12, 0, 0), ...sash(72, -16, 36), ...tail(-34, -30, -26), ...pull(-0.58, -0.14), orbit: r(0, -290, 0), core: { pos: [0, 0.01, 0.03], scale: [2.25, 2.25, 2.25] } }, { ease: "linear" }),
	k.key(0.785, { root: { rot: [20, 0, 0], pos: [0.0, -0.016, 0.08], stretch: 0.9 }, head: r(12, 0, 0), ...sash(-6, 18, 0), ...tail(26, 30, 34), ...pull(0.22, 0.1), orbit: r(0, -330, 0), core: { pos: [0, 0, 0.45], scale: [1.7, 1.7, 3.0] } }, { ease: "in3" }),
	k.key(0.95, { root: { rot: [-16, 0, 0], pos: [0.0, 0.016, -0.096], stretch: 1.04 }, head: r(-8, 0, 0), ...sash(8, -8, 0), ...tail(-16, -12, -8), ...pull(0.3, 0.12), orbit: r(0, -380, 0), core: { pos: [0, 0, 0.92], scale: [1.2, 1.2, 2.2] } }, { ease: "out3" }),
	k.key(1.0, { core: { pos: [0, 0, 1.0], scale: [0.05, 0.05, 0.05] } }, { ease: "in" }),
	k.key(1.02, { core: { pos: [0, 0, 0], scale: [0.05, 0.05, 0.05] } }, { ease: "hold" }),
	k.key(1.3, { root: { rot: [5, 0, 0], pos: [0.0, -0.008, 0.012], stretch: 0.98 }, head: r(4, 0, 0), ...sash(-3, 3, 0), ...tail(6, 8, 8), ...pull(-0.08, 0), orbit: r(0, -440, 0), core: { pos: [0, 0, 0], scale: [1.3, 1.3, 1.3] } }, { ease: "inout" }),
	k.key(1.7, { root: { rot: [0, 0, 0], pos: [0.0, 0.0, 0.0], stretch: 1 }, head: r(0, 0, 0), ...sash(0), ...tail(0), ...pull(0), orbit: r(0, -480, 0), core: { pos: [0, 0, 0], scale: [1, 1, 1] } }, { ease: "inout" }),
	// shock ring: thick ring first, then the thin one continues outward
	k.key(0.77, { fxA: hidden }),
	k.key(0.785, { fxA: sc(9) }, { ease: "hold" }),
	k.key(0.93, { fxA: sc(30), fxB: hidden }, { ease: "out" }),
	k.key(0.945, { fxA: hidden, fxB: sc(32) }, { ease: "hold" }),
	k.key(1.1, { fxB: sc(46) }, { ease: "out" }),
	k.key(1.115, { fxB: hidden }, { ease: "hold" }),
]);

// burst: swells with squash and stretch and a growing shake, implodes into the core, explodes (flash, two rings,
// particles, shards thrown out), then the core rekindles, the shards return and the body regrows: it reforms
{
	const shake = [];
	for (let i = 0; i < 12; i++) {
		const t = 0.3 + i * 0.04, a = 0.02 + i * 0.005;
		shake.push(k.key(t, { root: { pos: [i % 2 ? a : -a, i % 3 ? 0.01 : -0.015, 0] } }, { ease: "linear" }));
	}
	k.clip("burst", {
		duration: 2.6, loop: false, desc: "Swells and shakes, implodes into the core and explodes in a flash with rings and embers; shards scatter; then it reforms from the rekindled core",
		hitstops: [{ t: 0.84, dur: 0.1, shake: 3, flash: 2 }],
		bursts: [
			{ t: 0.84, pos: C, n: 30, dir: [0, 0, 0], speed: 3.4, spread: 1, gravity: 1.2, life: 0.85, size: 0.12, material: "ember", seed: 21, drag: 2.6 },
			{ t: 0.84, pos: C, n: 16, dir: [0, 1, 0], speed: 2.4, spread: 0.85, gravity: 2.5, life: 0.65, size: 0.09, material: "spark", seed: 22, drag: 1.8 },
			{ t: 0.9, pos: [0, 0.9, 0], n: 10, dir: [0, -1, 0], speed: 1.2, spread: 0.7, gravity: -1.2, life: 1.0, size: 0.1, material: "flame", seed: 23, span: 0.25, drag: 1.5 },
			{ t: 1.5, pos: C, n: 8, dir: [0, 1, 0], speed: 0.7, spread: 0.9, gravity: -0.8, life: 0.6, size: 0.06, material: "spark", seed: 24, span: 0.5, drag: 1.5 },
			{ t: 2.02, pos: [0, 1.3, 0], n: 12, dir: [0, 0, 0], speed: 1.6, spread: 1, life: 0.35, size: 0.07, material: "ember", seed: 25, drag: 3 },
		],
	}, [
		k.key(0, { ...TILT, root: { rot: [0, 0, 0], pos: [0, 0, 0], scale: [1, 1, 1] }, head: r(0, 0, 0), ...sash(0), ...tail(0), ...pull(0), orbit: r(0, 0, 0), core: { scale: [1, 1, 1] }, cage: sc(1), fxA: { ...hidden, rot: [14, 0, 8] }, fxB: { ...hidden, rot: [14, 0, 8] } }),
		k.key(0.18, { root: { scale: [1.12, 0.92, 1.12] } }),
		k.key(0.3, { root: { pos: [0, 0, 0] } }),
		k.key(0.34, { root: { scale: [0.98, 1.16, 0.98] } }),
		k.key(0.5, { root: { scale: [1.24, 0.98, 1.24], rot: [-5, 0, 0] }, head: r(-8, 0, 0), ...sash(26, 0, 12), ...tail(-10), ...pull(-0.45), orbit: r(0, -110, 0), core: { scale: [1.9, 1.9, 1.9] } }),
		k.key(0.64, { root: { scale: [1.1, 1.32, 1.1] } }),
		k.key(0.78, { root: { scale: [1.46, 1.08, 1.46], rot: [-8, 0, 0] }, head: r(-16, 0, 0), ...sash(55, -10, 30), ...tail(-22), ...pull(-0.66), orbit: r(0, -290, 0), core: { scale: [2.7, 2.7, 2.7] }, cage: sc(1) }, { ease: "in" }),
		...shake,
		k.key(0.84, { root: { ...hidden, pos: [0, 0, 0], rot: [0, 0, 0] }, cage: hidden, core: { scale: [5.6, 5.6, 5.6] }, ...pull(-0.3), orbit: r(0, -330, 0) }, { ease: "in3" }),
		k.key(0.96, { core: { scale: [3.2, 3.2, 3.2] } }, { ease: "out" }),
		k.key(1.1, { core: hidden, ...pull(0.24, 0.4, 150), orbit: r(0, -410, 0) }, { ease: "out3" }),
		k.key(1.5, { ...pull(0.27, 0.44, 215), orbit: r(0, -450, 0), head: r(0, 0, 0), ...sash(0), ...tail(0) }, { ease: "linear" }),
		k.key(1.45, { core: hidden, cage: hidden }),
		k.key(1.7, { cage: sc(1), core: { scale: [0.9, 0.9, 0.9] }, root: { ...hidden, stretch: 1 } }, { ease: "back" }),
		k.key(2.05, { root: { scale: [1.1, 1.1, 1.1], stretch: 1.22 }, core: { scale: [1.5, 1.5, 1.5] }, ...pull(-0.14, 0, 360), orbit: r(0, -570, 0) }, { ease: "inout" }),
		k.key(2.25, { root: { scale: [1, 1, 1], stretch: 0.9 } }, { ease: "inout" }),
		k.key(2.6, { root: { scale: [1, 1, 1], stretch: 1 }, core: { scale: [1, 1, 1] }, ...pull(0, 0, 360), orbit: r(0, -600, 0) }, { ease: "inout" }),
		// rings: thick, then thin
		k.key(0.83, { fxA: hidden }),
		k.key(0.84, { fxA: sc(10) }, { ease: "hold" }),
		k.key(1.0, { fxA: sc(36), fxB: hidden }, { ease: "out" }),
		k.key(1.015, { fxA: hidden, fxB: sc(38) }, { ease: "hold" }),
		k.key(1.25, { fxB: sc(62) }, { ease: "out" }),
		k.key(1.265, { fxB: hidden }, { ease: "hold" }),
	]);
}

export default k.asset;
