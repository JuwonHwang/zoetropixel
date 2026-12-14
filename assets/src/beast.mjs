// Thornmane: horned saber-panther. Slate hide, pale belly, crimson mane, swept horns, long fangs, striped haunches.
import { createKit, r, m, rm, st } from "../../src/engine/kit.mjs";

const k = createKit("beast", { desc: "Horned saber-panther with a crimson mane, striped haunches and a tufted tail", size: 5.0, pivot: [0.5, 0.82], style: { angle: 285, elev: 10 } });

// materials
k.mat("hide", "skin", "#5a6f8f", { shadow_hue: 280, light_hue: 190 });
k.mat("belly", "skin", "#c9c3b0", { shadow_hue: 290 });
k.mat("stripe", "matte", "#2b3350");
k.mat("mane", "cloth", "#b8323f", { shadow_hue: 330, light_hue: 30 });
k.mat("bone", "matte", "#efe3c2", { shadow_hue: 30 });
k.mat("dark", "matte", "#22202e");
k.mat("mouth", "flat", "#7a1f2e");
k.mat("eye", "flat", "#ffb52e", { emission: 1 });
k.mat("dust", "matte", "#a89f94");

k.group("flesh", 0.11);
k.group("mane", 0.08);
k.group("horn", 0.02);
k.group("fang", 0.0);
k.group("claw", 0.0);

// ---------- skeleton ----------
const B = {};
const bone = (name, pos, o = {}) => { B[name] = { pos, ...o }; k.bone(name, pos, o); };
bone("root", [0, 1.1, -0.1]);
bone("loin", [0, 1.14, -0.12], { parent: "root", tip: [0, 1.12, -0.58] });
bone("pelvis", [0, 1.12, -0.58], { parent: "loin", tip: [0, 1.06, -1.0] });
bone("ribs", [0, 1.14, -0.02], { parent: "root", tip: [0, 1.15, 0.4] });
bone("chest", [0, 1.15, 0.4], { parent: "ribs", tip: [0, 1.3, 0.75] });
bone("neck", [0, 1.3, 0.72], { parent: "chest", tip: [0, 1.52, 1.06] });
bone("head", [0, 1.52, 1.06], { parent: "neck", tip: [0, 1.46, 1.6], lod: [[24, 1.4], [48, 1.25], [96, 1.15]] });
bone("jaw", [0, 1.44, 1.14], { parent: "head", tip: [0, 1.34, 1.54] });
for (const [s, x] of [["L", 1], ["R", -1]]) {
	bone(`ear${s}`, [0.16 * x, 1.68, 1.0], { parent: "head", tip: [0.32 * x, 1.9, 0.86] });
	bone(`scap${s}`, [0.2 * x, 1.42, 0.42], { parent: "chest", tip: [0.25 * x, 1.0, 0.66] });
	bone(`arm${s}`, [0.25 * x, 1.0, 0.66], { parent: `scap${s}`, tip: [0.26 * x, 0.7, 0.4] });
	bone(`fore${s}`, [0.26 * x, 0.7, 0.4], { parent: `arm${s}`, tip: [0.26 * x, 0.12, 0.5] });
	bone(`fpaw${s}`, [0.26 * x, 0.12, 0.5], { parent: `fore${s}` });
	bone(`thigh${s}`, [0.2 * x, 1.14, -0.78], { parent: "pelvis", tip: [0.24 * x, 0.74, -0.58] });
	bone(`shank${s}`, [0.24 * x, 0.74, -0.58], { parent: `thigh${s}`, tip: [0.24 * x, 0.42, -1.0] });
	bone(`hock${s}`, [0.24 * x, 0.42, -1.0], { parent: `shank${s}`, tip: [0.24 * x, 0.09, -0.92] });
	bone(`hpaw${s}`, [0.24 * x, 0.09, -0.92], { parent: `hock${s}` });
}
const TAIL = [[0, 1.12, -0.98], [0, 1.02, -1.28], [0, 1.06, -1.54], [0, 1.26, -1.72], [0, 1.52, -1.78]];
for (let i = 0; i < 4; i++) bone(`tail${i + 1}`, TAIL[i], { parent: i ? `tail${i}` : "pelvis", tip: TAIL[i + 1] });
for (let i = 1; i <= 4; i++) k.spring(`tail${i}`, { stiffness: 520 - i * 50, damping: 28, gravity: 2, limit: 38 });
k.spring("earL", { stiffness: 160, damping: 9, limit: 35 }).spring("earR", { stiffness: 160, damping: 9, limit: 35 });
k.ik("fl", "armL", "foreL", [0, 0, -1]).ik("fr", "armR", "foreR", [0, 0, -1]);
k.ik("hl", "shankL", "hockL", [0, 0, -1]).ik("hr", "shankR", "hockR", [0, 0, -1]);

// ---------- shapes ----------
const F = { group: "flesh" };
const under = (offset) => ({ material: "belly", type: "below", offset });
const stripes = { material: "stripe", type: "stripes", size: 0.24, axis: [0, 0.35, 1], threshold: 0.36, offset: 0.1 };
// trunk: deep chest, tucked waist, heavy haunch
k.shape("pelvis", "hide", k.ell(0.3, 0.33, 0.36), { pos: [0, 1.15, -0.72], ...F, region: stripes });
k.shape("loin", "hide", k.ell(0.25, 0.27, 0.4), { pos: [0, 1.17, -0.32], ...F, region: under(-0.13) });
k.shape("ribs", "hide", k.ell(0.32, 0.38, 0.4), { pos: [0, 1.1, 0.12], ...F, region: under(-0.2) });
k.shape("chest", "hide", k.ell(0.35, 0.46, 0.36), { pos: [0, 1.1, 0.5], ...F, region: under(-0.24) });
k.shape("chest", "hide", k.ell(0.24, 0.24, 0.22), { pos: [0, 1.0, 0.8], ...F, region: under(-0.04) });
// shoulder and haunch muscle
k.shape("scapL", "hide", k.ell(0.17, 0.34, 0.26), { pos: [0.27, 1.2, 0.54], rot: [-25, 0, 0], ...F, mirror: true });
k.shape("thighL", "hide", k.ell(0.19, 0.38, 0.3), { pos: [0.22, 1.02, -0.7], rot: [-25, 0, 0], ...F, mirror: true, region: stripes });
// hind leg
const sock = (offset) => ({ material: "stripe", type: "below", offset });
k.shape("thighL", "hide", k.cap([0.2, 1.08, -0.76], [0.24, 0.74, -0.58], 0.19, 0.14), { ...F, mirror: true });
k.shape("shankL", "hide", k.cap([0.24, 0.74, -0.58], [0.24, 0.42, -1.0], 0.135, 0.085), { ...F, mirror: true, region: sock(0.52), min_px: 1.6 });
k.shape("hockL", "stripe", k.cap([0.24, 0.42, -1.0], [0.24, 0.13, -0.93], 0.082, 0.08), { ...F, mirror: true, min_px: 1.6 });
k.shape("hpawL", "stripe", k.ell(0.12, 0.09, 0.18), { pos: [0.24, 0.09, -0.84], ...F, mirror: true, blend: 0.05 });
// fore leg
k.shape("armL", "hide", k.cap([0.25, 1.0, 0.66], [0.26, 0.7, 0.4], 0.17, 0.135), { ...F, mirror: true });
k.shape("foreL", "hide", k.cap([0.26, 0.7, 0.4], [0.26, 0.16, 0.5], 0.125, 0.09), { ...F, mirror: true, region: sock(0.42), min_px: 1.6 });
k.shape("fpawL", "stripe", k.ell(0.13, 0.095, 0.19), { pos: [0.26, 0.095, 0.6], ...F, mirror: true, blend: 0.05 });
// claws
k.shape("fpawL", "bone", k.cone(0.08, 0.026, 0.004), { pos: [0.3, 0.05, 0.8], rot: [100, 0, 0], group: "claw", mirror: true, repeat: { type: "linear", n: 2, step: [-0.1, 0, -0.01] }, lod: [72, 1e9] });
k.shape("hpawL", "bone", k.cone(0.07, 0.024, 0.004), { pos: [0.28, 0.05, -0.65], rot: [100, 0, 0], group: "claw", mirror: true, repeat: { type: "linear", n: 2, step: [-0.09, 0, -0.01] }, lod: [72, 1e9] });
// neck and head: wedge skull, heavy brow, deep muzzle
k.shape("neck", "hide", k.cap([0, 1.28, 0.7], [0, 1.52, 1.04], 0.27, 0.22), { ...F, region: under(-0.12) });
k.shape("head", "hide", k.ell(0.24, 0.22, 0.25), { pos: [0, 1.58, 1.16], ...F });
k.shape("head", "hide", k.cap([0, 1.54, 1.3], [0, 1.5, 1.56], 0.16, 0.125), { ...F });
k.shape("head", "hide", k.ell(0.11, 0.06, 0.13), { pos: [0.12, 1.7, 1.27], rot: [18, 0, 0], mirror: true, ...F, blend: 0.05 });
k.shape("jaw", "belly", k.cap([0, 1.4, 1.16], [0, 1.37, 1.54], 0.115, 0.085), { group: "jaw" });
k.shape("jaw", "mouth", k.ell(0.08, 0.035, 0.19), { pos: [0, 1.475, 1.36], group: "maw" });
k.shape("jaw", "bone", k.cone(0.1, 0.03, 0.005), { pos: [0.075, 1.48, 1.56], group: "fang", mirror: true, lod: [56, 1e9] });
k.shape("head", "dark", k.ell(0.07, 0.05, 0.05), { pos: [0, 1.54, 1.68], group: "nose", lod: [40, 1e9] });
k.shape("head", "dark", k.ell(0.05, 0.06, 0.085), { pos: [0.19, 1.635, 1.3], rot: [20, 0, 0], mirror: true, group: "socket", lod: [80, 1e9] });
k.shape("head", "eye", k.ell(0.04, 0.04, 0.055), { pos: [0.215, 1.63, 1.31], mirror: true, group: "eyes", landmark: [1, 1], landmark_max: 56, priority: 4 });
// saber fangs
k.shape("head", "bone", k.cone(0.3, 0.006, 0.045), { pos: [0.1, 1.3, 1.52], rot: [-10, 0, 0], group: "fang", mirror: true, min_px: 1.0, priority: 2 });
// horns: sweep back over the skull
k.shape("head", "bone", k.bez([0.14, 1.72, 1.12], [0.3, 2.12, 1.04], [0.24, 2.02, 0.5], 0.085, 0.015), { group: "horn", mirror: true, min_px: 0.8 });
// ears
k.shape("earL", "hide", k.ell(0.055, 0.17, 0.1), { pos: [0.25, 1.78, 0.94], rot: [30, 0, -42], group: "ear", mirror: true, region: { material: "mane", type: "front", offset: 0.02 } });
// mane: crest from the skull down the neck and over the shoulders, ridge along the back
const fur = (size, amp) => ({ type: "fur", size, amp, axis: [0, 0.5, 1] });
k.shape("neck", "mane", k.ell(0.26, 0.26, 0.36), { pos: [0, 1.52, 0.76], rot: [-33, 0, 0], group: "mane", pattern: fur(0.12, 0.05) });
k.shape("chest", "mane", k.ell(0.3, 0.3, 0.3), { pos: [0, 1.42, 0.44], rot: [-15, 0, 0], group: "mane", pattern: fur(0.12, 0.05) });
k.shape("ribs", "mane", k.ell(0.11, 0.1, 0.36), { pos: [0, 1.46, 0.02], rot: [5, 0, 0], group: "mane", pattern: fur(0.1, 0.04) });
k.shape("loin", "mane", k.ell(0.07, 0.07, 0.3), { pos: [0, 1.42, -0.4], rot: [-3, 0, 0], group: "mane", pattern: fur(0.1, 0.04) });
// tail with a tuft
for (let i = 0; i < 4; i++) k.shape(`tail${i + 1}`, "hide", k.cap(TAIL[i], TAIL[i + 1], 0.115 - i * 0.016, 0.1 - i * 0.016), { ...F, blend: 0.06 });
k.shape("tail4", "mane", k.ell(0.13, 0.24, 0.14), { pos: [0, 1.65, -1.79], rot: [-6, 0, 0], group: "mane", pattern: fur(0.1, 0.04) });

// ---------- animation ----------
// Sagittal solver: the clips give the body pose and the four paw targets; it derives the thigh swing, the scapula
// swing and the paw rotations that keep the paws level (it repeats the engine's two-bone IK in the y-z plane).
const D2R = Math.PI / 180;
const rot2 = (a, [y, z]) => [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
const yz = (name, tip) => { const v = tip ? B[name].tip : B[name].pos; return [v[1], v[2]]; };
const add = (a, b) => [a[0] + b[0], a[1] + b[1]], sub = (a, b) => [a[0] - b[0], a[1] - b[1]], mul = (a, s) => [a[0] * s, a[1] * s];
const len = (a) => Math.hypot(a[0], a[1]), dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const ang = (v) => Math.atan2(v[1], v[0]);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
function xf(names, pose) {
	let T = { a: 0, o: [0, 0] };
	for (const n of names) {
		const th = (pose[n]?.rot?.[0] ?? 0) * D2R, j = yz(n), mv = pose[n]?.pos ?? [0, 0, 0];
		const local = add(sub(j, rot2(th, j)), [mv[1], mv[2]]);
		T = { a: T.a + th, o: add(rot2(T.a, local), T.o) };
	}
	return T;
}
const app = (T, p) => add(rot2(T.a, p), T.o);
// two-bone IK as the engine does it; returns the total rotation of the lower bone
function ik2(T, upper, lower, target) {
	const a = app(T, yz(upper)), b = app(T, yz(lower)), e = app(T, yz(lower, true));
	const la = len(sub(b, a)), lb = len(sub(e, b));
	const to = sub(target, a), d = clamp(len(to), Math.abs(la - lb) + 1e-3, la + lb - 1e-3), dir = mul(to, 1 / len(to));
	const hint = rot2(T.a, [0, -1]);
	let perp = sub(hint, mul(dir, dot(hint, dir)));
	perp = mul(perp, 1 / len(perp));
	const ca = clamp((la * la + d * d - lb * lb) / (2 * la * d), -1, 1);
	const b2 = add(add(a, mul(dir, la * ca)), mul(perp, la * Math.sqrt(1 - ca * ca)));
	const end = add(a, mul(dir, d));
	return wrap(ang(sub(end, b2)) - ang(sub(yz(lower, true), yz(lower))));
}
const REST = { fl: [0.12, 0.5], fr: [0.12, 0.5], hl: [0.09, -0.92], hr: [0.09, -0.92] };
// feet: { fl, fr, hl, hr } as [y, z] of the paw joint; pitch: toes-down angle per paw; scap: extra scapula swing
function solve(pose, feet = {}, pitch = {}, scap = {}) {
	const ik = {};
	for (const [s, x] of [["L", 1], ["R", -1]]) {
		const hk = `h${s.toLowerCase()}`, fk = `f${s.toLowerCase()}`;
		// hind: thigh leads the hip-to-paw line, more when the leg is folded
		const P = feet[hk] ?? REST[hk];
		let T = xf(["root", "loin", "pelvis"], pose);
		const H = app(T, yz(`thigh${s}`)), hp = sub(P, H);
		const la = len(sub(yz(`shank${s}`), yz(`thigh${s}`)));
		const beta = Math.atan2(hp[1], -hp[0]), alpha = (5 + clamp(1 - len(hp) / 1.385, 0, 0.75) * 127) * D2R;
		const vr = sub(yz(`shank${s}`), yz(`thigh${s}`)), betaRest = Math.atan2(vr[1], -vr[0]);
		const th = -(beta + alpha - betaRest) - T.a;
		pose[`thigh${s}`] = r(th / D2R, 0, 0);
		T = xf(["root", "loin", "pelvis", `thigh${s}`], pose);
		pose[`hpaw${s}`] = r((pitch[hk] ?? 0) - ik2(T, `shank${s}`, `hock${s}`, P) / D2R, 0, 0);
		ik[hk] = { pos: [0.24 * x, P[0], P[1]], w: 1 };
		// fore: scapula follows the reach
		const Q = feet[fk] ?? REST[fk];
		T = xf(["root", "ribs", "chest"], pose);
		const S = app(T, yz(`scap${s}`)), sq = sub(Q, S);
		const reach = Math.atan2(sq[1], -sq[0]) - T.a - 0.06;
		pose[`scap${s}`] = r(clamp(-reach / D2R * 0.3, -26, 22) + (scap[fk] ?? 0), 0, 0);
		T = xf(["root", "ribs", "chest", `scap${s}`], pose);
		pose[`fpaw${s}`] = r((pitch[fk] ?? 0) - ik2(T, `arm${s}`, `fore${s}`, Q) / D2R, 0, 0);
		ik[fk] = { pos: [0.26 * x, Q[0], Q[1]], w: 1 };
	}
	return ik;
}
// body pose from a few numbers: y, z = root offset; pitch = root pitch (positive = nose down);
// flex = spine curl (positive = gathered, back arched up; negative = hollow, extended)
function body(o) {
	const f = o.flex ?? 0, fe = f > 0 ? f : f * 0.6;
	const tail = o.tail ?? [0, 0, 0, 0];
	const p = {
		root: rm([o.pitch ?? 0, o.yaw ?? 0, o.roll ?? 0], [0, o.y ?? 0, o.z ?? 0]),
		loin: r(-10 * fe + (o.loin ?? 0), 0, 0), pelvis: r(-14 * fe + (o.pelvis ?? 0), 0, 0),
		ribs: { rot: [8 * fe + (o.ribs ?? 0), 0, 0], scale: o.breath ? [1 + o.breath, 1 + o.breath * 0.7, 1] : [1, 1, 1] }, chest: r(8 * fe + (o.chest ?? 0), 0, 0),
		neck: r(o.neck ?? 0, o.neckY ?? 0, 0), head: r(o.head ?? 0, o.headY ?? 0, o.headZ ?? 0), jaw: r(o.jaw ?? 0, 0, 0),
		earL: r(o.ears ?? 0, 0, o.earL ?? 0), earR: r(o.ears ?? 0, 0, -(o.earR ?? 0)),
	};
	for (let i = 0; i < 4; i++) p[`tail${i + 1}`] = r(tail[i], o.tailY ? o.tailY[i] : 0, 0);
	if (o.long) p.root.scale = [1 / Math.sqrt(o.long), 1 / Math.sqrt(o.long), o.long];
	return p;
}
const K = (t, o, ease) => { const p = body(o); const ik = solve(p, o.feet, o.toes, o.scap); return k.key(t, p, { ease, ik }); };

// idle: slow breath, tail sway, one ear flick, a glance
const idleBase = { y: -0.03, neck: 4, head: 2, tail: [0, 0, 0, 0] };
k.clip("idle", { duration: 2.4, desc: "Standing watch: slow breath, swaying tail, an ear flick",
	osc: [
		{ bone: "tail1", ch: "rot.y", amp: 14, freq: 1, phase: 0 }, { bone: "tail2", ch: "rot.y", amp: 16, freq: 1, phase: -0.15 },
		{ bone: "tail3", ch: "rot.y", amp: 18, freq: 1, phase: -0.3 }, { bone: "tail2", ch: "rot.x", amp: 7, freq: 2, phase: 0.1 }, { bone: "tail4", ch: "rot.x", amp: 12, freq: 2, phase: -0.2 },
	] }, [
	K(0, idleBase),
	K(1.0, { ...idleBase, y: -0.06, breath: 0.045, chest: 1.5, neck: 1.5, head: 4, jaw: 3 }),
	K(1.5, { ...idleBase, y: -0.05, breath: 0.03, chest: 1, neck: 2, head: 3, jaw: 2, earL: 0, earR: 0 }),
	K(1.58, { ...idleBase, y: -0.045, breath: 0.025, neck: 2.5, head: 3, earL: -45, earR: -30, ears: 30 }, "in3"),
	K(1.7, { ...idleBase, y: -0.04, breath: 0.015, neck: 3, head: 2.5, earL: 0, earR: 0 }, "out"),
]);

// gallop: hind pair lands, extended suspension, fore pair lands, gathered suspension
const spline = (pts, q) => {
	// Catmull-Rom through [q, z, y] control points
	let i = 0;
	while (i < pts.length - 2 && q > pts[i + 1][0]) i++;
	const p0 = pts[Math.max(i - 1, 0)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(i + 2, pts.length - 1)];
	const u = clamp((q - p1[0]) / (p2[0] - p1[0]), 0, 1);
	const cr = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (-a + 3 * b - 3 * c + d) * u * u * u);
	return [cr(p0[2], p1[2], p2[2], p3[2]), cr(p0[1], p1[1], p2[1], p3[1])];
};
const fr1 = (x) => ((x % 1) + 1) % 1;
const HSW = [[0.24, -1.36, 0.09], [0.34, -1.72, 0.42], [0.48, -1.78, 0.74], [0.66, -1.2, 0.6], [0.84, -0.5, 0.4], [0.94, -0.3, 0.26], [1.0, -0.36, 0.09]];
const FSW = [[0.22, 0.183, 0.12], [0.32, -0.2, 0.42], [0.48, -0.05, 0.78], [0.68, 0.85, 0.8], [0.86, 1.5, 0.66], [0.95, 1.36, 0.36], [1.0, 1.1, 0.12]];
const hindFoot = (q) => (q < 0.24 ? [0.09, -0.36 - (q / 0.24) * 1.0] : spline(HSW, q));
const foreFoot = (q) => (q < 0.22 ? [0.12, 1.1 - (q / 0.22) * (0.22 / 0.24)] : spline(FSW, q));
const toeHind = (q) => (q < 0.2 ? 0 : q < 0.5 ? 55 * Math.sin(((q - 0.2) / 0.3) * Math.PI * 0.5) : 55 * (1 - (q - 0.5) / 0.5));
const toeFore = (q) => (q < 0.18 ? 0 : q < 0.5 ? 70 * Math.sin(((q - 0.18) / 0.32) * Math.PI * 0.5) : 70 * Math.max(0, 1 - (q - 0.5) / 0.4));
const GN = 30, GT = 0.5;
k.clip("gallop", { duration: GT, desc: "Rotary gallop in place: hind pair, extended suspension, fore pair, gathered suspension" },
	Array.from({ length: GN }, (_, i) => {
		const p = i / GN, c = (ph) => Math.cos(2 * Math.PI * (p - ph));
		const flex = c(0.92), pitch = -8 * c(0.15);
		const q = { hl: fr1(p), hr: fr1(p - 0.07), fl: fr1(p - 0.5), fr: fr1(p - 0.57) };
		return K(p * GT, {
			y: -0.06 + 0.08 * Math.cos(4 * Math.PI * (p - 0.4)), z: 0.05 * c(0.45), pitch, flex,
			neck: -pitch * 0.7 - 7 * flex + 8, head: -pitch * 0.5 + 3 * flex - 2, jaw: 7 + 4 * c(0.4), ears: -35,
			tail: [8 + 9 * c(0.1), 2 + 11 * c(0.25), -22 + 13 * c(0.4), -34 + 15 * c(0.55)],
			feet: { hl: hindFoot(q.hl), hr: hindFoot(q.hr), fl: foreFoot(q.fl), fr: foreFoot(q.fr) },
			toes: { hl: toeHind(q.hl), hr: toeHind(q.hr), fl: toeFore(q.fl), fr: toeFore(q.fr) },
		}, "linear");
	}));

// leap, in place: crouch, launch, the poses of the arc, landing squash, recovery. The game carries the sprite along the arc;
// in the air the body only rises and reaches forward as far as a pose may (4% of the frame)
const LEAP = 0;
const lerp = (a, b, u) => a + (b - a) * u;
const off = (o, f) => Object.fromEntries(Object.entries(f).map(([n, v]) => [n, [v[0] + (o.y ?? 0), v[1] + (o.z ?? 0)]]));
const land = { fl: [0.12, 0.5 + LEAP], fr: [0.12, 0.5 + LEAP], hl: [0.09, -0.92 + LEAP], hr: [0.09, -0.92 + LEAP] };
const air = (u) => {
	// u 0..1 from lift-off to the fore paws touching down
	const o = { y: lerp(0.14, 0.04, u), z: lerp(0.12, -0.04, u), pitch: lerp(-30, 26, Math.pow(u, 0.8)), flex: lerp(-1, 0.3, u * u), long: lerp(1.1, 1.0, u),
		neck: lerp(14, -18, u), head: lerp(4, -2, u), jaw: lerp(16, 28, u), ears: -35, tail: [lerp(14, -6, u), 4, -18, -26] };
	// paws relative to the body: fore pair reaches ahead, then down for the ground; hind pair trails straight behind, then gathers
	const tuck = Math.sin(u * Math.PI), g = u * u;
	o.feet = off(o, { fl: [lerp(0.95, 0.28, g), lerp(1.75, 0.74, g)], fr: [lerp(0.8, 0.34, g), lerp(1.62, 0.6, g)],
		hl: [lerp(0.3, 0.42, u), lerp(-1.95, -0.75, g)], hr: [lerp(0.42, 0.5, u), lerp(-1.85, -0.6, g)] });
	o.toes = { fl: 30 * tuck, fr: 30 * tuck, hl: 60 * (1 - u), hr: 60 * (1 - u) };
	return o;
};
const crouch = { y: -0.3, z: -0.22, pitch: 9, flex: 0.55, neck: -22, head: 8, ears: -30, tail: [-12, -8, 12, 20] };
const AIR0 = 0.56, AIRT = 0.46, TD = AIR0 + AIRT;
k.clip("leap", { duration: 1.6, loop: false, desc: "Pounce in place: crouch, launch, the poses of the arc, landing squash, recovery",
	bursts: [{ t: 0.55, pos: [0, 0.05, -0.95], n: 7, dir: [0, 1, -1], speed: 1.6, spread: 0.35, gravity: 3, life: 0.3, size: 0.12, material: "dust", seed: 5 },
		{ t: TD + 0.02, pos: [0, 0.05, 0.6 + LEAP], n: 9, dir: [0, 1, 0.5], speed: 1.7, spread: 0.4, gravity: 3, life: 0.3, size: 0.13, material: "dust", seed: 9 }] }, [
	K(0, idleBase),
	K(0.3, crouch, "out"),
	K(0.44, { ...crouch, y: -0.38, z: -0.3, pitch: 12, flex: 0.75, neck: -28, tail: [-18, -10, 16, 26] }, "inout"),
	K(0.52, { y: 0.2, z: 0.3, pitch: -28, flex: -0.9, long: 1.1, neck: 14, head: 4, jaw: 14, ears: -35, tail: [14, 4, -14, -20], feet: { fl: [0.95, 1.5], fr: [0.8, 1.36] }, toes: { hl: 35, hr: 35, fl: 20, fr: 20 } }, "in3"),
	...[0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9].map((u) => K(AIR0 + u * AIRT, air(u), "linear")),
	K(TD, { ...air(1), feet: { ...air(1).feet, fl: land.fl, fr: land.fr } }, "linear"),
	K(TD + 0.08, { y: -0.3, z: LEAP + 0.07, pitch: 5, flex: 0.85, neck: -14, head: 10, jaw: 8, ears: -30, tail: [16, 10, -8, -12], feet: land }, "out"),
	K(TD + 0.18, { y: -0.37, z: LEAP + 0.1, pitch: 6, flex: 0.9, neck: -10, head: 12, jaw: 4, ears: -20, tail: [-8, -6, 6, 10], feet: land }, "out"),
	K(TD + 0.42, { ...idleBase, y: 0.0, z: LEAP, feet: land }, "inout"),
	K(1.6, { ...idleBase, z: LEAP, feet: land }, "inout"),
]);

// bite: coil back, lunge with the jaw open, snap (hit stop), tear, settle
const coil = { y: -0.2, z: -0.34, pitch: -10, flex: 0.65, neck: -34, head: 26, ears: -30, tail: [14, 10, 0, 0] };
const SNAP = 0.46;
k.clip("bite", { duration: 1.05, loop: false, desc: "Lunging bite: coil back, lunge with open jaws, snap, tear, settle. Feet stay planted",
	hitstops: [{ t: SNAP, dur: 0.1, shake: 2, flash: 1 }] }, [
	K(0, idleBase),
	K(0.22, coil, "out"),
	K(0.31, { ...coil, y: -0.24, z: -0.38, neck: -38, head: 14, jaw: 30 }, "inout"),
	K(0.37, { y: -0.2, z: 0.16, pitch: 7, flex: -1, long: 1.1, neck: 20, head: -40, jaw: 62, ears: -40, tail: [20, 10, -10, -20] }, "in"),
	K(0.43, { y: -0.2, z: 0.36, pitch: 9, flex: -1, long: 1.1, neck: 30, head: -36, jaw: 64, ears: -40, tail: [24, 12, -14, -24] }, "out"),
	K(SNAP, { y: -0.2, z: 0.38, pitch: 10, flex: -0.9, long: 1.05, neck: 34, head: -4, jaw: -2, ears: -40, tail: [24, 12, -14, -24] }, "in3"),
	K(SNAP + 0.09, { y: -0.12, z: 0.26, pitch: 4, flex: -0.3, neck: 12, head: 6, headZ: 20, jaw: 2, ears: -30 }, "out"),
	K(SNAP + 0.18, { y: -0.08, z: 0.18, pitch: 2, flex: 0, neck: 2, head: 4, headZ: -16, jaw: 2, ears: -25 }, "inout"),
	K(SNAP + 0.28, { y: -0.05, z: 0.08, neck: 0, head: 2, headZ: 7, jaw: 6 }, "inout"),
	K(1.05, idleBase, "inout"),
]);

export default k.asset;
