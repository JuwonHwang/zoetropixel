// Wandering swordsman: wide straw hat, red scarf with two tails on spring bones, one layered pauldron on the
// sword arm, wide trousers with wrapped shins, an oversized single-edged blade.
//
// The clips are baked to one key per frame by `bake` below. The sword and the feet are free bones (no parent):
// the sword is placed from the posed shoulder (reach, pitch, yaw) and its own direction angles, the arms and
// legs follow by IK. This keeps the blade direction independent of the arm chain.
import { createKit } from "../../src/engine/kit.mjs";

const k = createKit("swordsman", {
	desc: "Wandering swordsman with a straw hat, a red scarf, one pauldron and an oversized single-edged blade",
	size: 4.2, pivot: [0.5, 0.85], style: { angle: 300, elev: 10 },
});

// ---------- math (same conventions as the engine: R = RX * RY * RZ, degrees, right-handed) ----------
const RAD = Math.PI / 180;
const mul = (a, b) => a.map((_, i) => b[0].map((_, j) => a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j]));
const app = (m, v) => m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);
const tr = (m) => m[0].map((_, j) => m.map((row) => row[j]));
const rx = (a) => { const c = Math.cos(a * RAD), s = Math.sin(a * RAD); return [[1, 0, 0], [0, c, -s], [0, s, c]]; };
const ry = (a) => { const c = Math.cos(a * RAD), s = Math.sin(a * RAD); return [[c, 0, s], [0, 1, 0], [-s, 0, c]]; };
const rz = (a) => { const c = Math.cos(a * RAD), s = Math.sin(a * RAD); return [[c, -s, 0], [s, c, 0], [0, 0, 1]]; };
const euler = ([x, y, z]) => mul(mul(rx(x), ry(y)), rz(z));
const toEuler = (m) => [Math.atan2(-m[1][2], m[2][2]) / RAD, Math.asin(Math.max(-1, Math.min(1, m[0][2]))) / RAD, Math.atan2(-m[0][1], m[0][0]) / RAD];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mulS = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const mix = (a, b, u) => a + (b - a) * u;
const rnd = (v) => v.map((x) => Math.round(x * 1000) / 1000);
// affine { r, t }; about(j, R) rotates about the point j
const ID = { r: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] };
const amul = (a, b) => ({ r: mul(a.r, b.r), t: add(app(a.r, b.t), a.t) });
const about = (j, R, pos = [0, 0, 0]) => ({ r: R, t: add(sub(j, app(R, j)), pos) });
const aapp = (a, p) => add(app(a.r, p), a.t);
// direction from pitch a (0 = forward, 90 = up, 180 = back, -90 = down) and yaw b (toward +x)
const dir = (a, b) => [Math.sin(b * RAD), Math.cos(b * RAD) * Math.sin(a * RAD), Math.cos(b * RAD) * Math.cos(a * RAD)];

// ---------- materials ----------
k.mat("skin", "skin", "#e2a67e");
k.mat("hair", "matte", "#2a2433");
k.mat("straw", "matte", "#dbb66c", { shadow_hue: 30 });
k.mat("gi", "cloth", "#46588f");
k.mat("hakama", "cloth", "#3a4263");
k.mat("wrap", "cloth", "#d8cba6", { shadow_hue: 300 });
k.mat("sandal", "matte", "#5a3b2c");
k.mat("scarf", "cloth", "#d6442f", { shadow_hue: 335 });
k.mat("steel", "metal", "#6f7c98");
k.mat("gold", "metal", "#dba640", { shadow_hue: 20 });
k.mat("blade", "metal", "#d6dfec", { contrast: 0.9 });
k.mat("grip", "matte", "#5b2b34");
k.mat("eye", "flat", "#1a1423");
k.mat("slash", "energy", "#aeeaff", { emission: 1 });
k.mat("spark", "energy", "#ffd27a", { emission: 1 });
k.mat("dust", "matte", "#b3a892");

k.group("cloth", 0.05);
k.group("pants", 0.04);
k.group("armor", 0.015);
k.group("scarf", 0.06);

// ---------- skeleton ----------
const J = {
	hips: [0, 0.95, 0], spine: [0, 1.06, 0], chest: [0, 1.2, 0], head: [0, 1.47, 0.01],
	shR: [-0.27, 1.4, 0], elR: [-0.37, 1.13, -0.03], wrR: [-0.33, 1.0, 0.22],
	shL: [0.27, 1.4, 0], elL: [0.36, 1.12, -0.04], wrL: [0.4, 0.85, 0.06],
	hipL: [0.12, 0.9, 0], kneeL: [0.17, 0.5, 0.04], ankL: [0.2, 0.1, 0],
};
const mir = (p) => [-p[0], p[1], p[2]];
J.hipR = mir(J.hipL); J.kneeR = mir(J.kneeL); J.ankR = mir(J.ankL);
const ARM = len(sub(J.elR, J.shR)) + len(sub(J.wrR, J.elR));
const LEG = len(sub(J.kneeL, J.hipL)) + len(sub(J.ankL, J.kneeL));

k.bone("root", [0, 0, 0]);
k.bone("hips", J.hips, { parent: "root" });
k.bone("spine", J.spine, { parent: "hips" });
k.bone("chest", J.chest, { parent: "spine" });
k.bone("head", J.head, { parent: "chest", lod: [[32, 1.35], [64, 1.2], [128, 1.0]] });
for (const s of ["L", "R"]) {
	k.bone(`arm${s}`, J[`sh${s}`], { parent: "chest", tip: J[`el${s}`] });
	k.bone(`fore${s}`, J[`el${s}`], { parent: `arm${s}`, tip: J[`wr${s}`] });
	k.bone(`hand${s}`, J[`wr${s}`], { parent: `fore${s}` });
	k.bone(`thigh${s}`, J[`hip${s}`], { parent: "hips", tip: J[`knee${s}`] });
	k.bone(`shin${s}`, J[`knee${s}`], { parent: `thigh${s}`, tip: J[`ank${s}`] });
	k.bone(`foot${s}`, J[`ank${s}`]); // free: placed by the clip, the shin reaches it by IK
}
// sword: free bone at the right wrist. Canonical frame: blade along +z, flat faces ±x, edge toward -y.
const TH0 = 32;
const R0 = euler([-TH0, 0, 0]);
const G0 = J.wrR;
const S = (s, u = 0, x = 0) => rnd(add(G0, app(R0, [x, u, s])));
k.bone("sword", G0);
const BLADE0 = 0.1, TIP = 1.32, HAND2 = -0.2;

const SA = [[0.03, 1.48, -0.15], [0.08, 1.36, -0.46], [0.1, 1.12, -0.72], [0.1, 0.8, -0.86]];
const SB = [[-0.06, 1.46, -0.15], [-0.12, 1.28, -0.4], [-0.14, 1.02, -0.54]];
k.bone("scarfA1", SA[0], { parent: "chest", tip: SA[1] });
k.bone("scarfA2", SA[1], { parent: "scarfA1", tip: SA[2] });
k.bone("scarfA3", SA[2], { parent: "scarfA2", tip: SA[3] });
k.bone("scarfB1", SB[0], { parent: "chest", tip: SB[1] });
k.bone("scarfB2", SB[1], { parent: "scarfB1", tip: SB[2] });
k.bone("skirt", [0, 0.98, -0.02], { parent: "hips", tip: [0, 0.62, -0.06] });
for (const b of ["scarfA1", "scarfA2", "scarfA3"]) k.spring(b, { stiffness: 60, damping: 6, gravity: 4, limit: 75 });
for (const b of ["scarfB1", "scarfB2"]) k.spring(b, { stiffness: 80, damping: 7, gravity: 4, limit: 70 });
k.spring("skirt", { stiffness: 110, damping: 10, limit: 30 });
k.ik("legL", "thighL", "shinL", [0.25, 0, 1]).ik("legR", "thighR", "shinR", [-0.25, 0, 1]);
k.ik("armL", "armL", "foreL", [0.6, -0.6, -0.6]).ik("armR", "armR", "foreR", [-0.6, -0.6, -0.6]);

// ---------- shapes ----------
// torso: broad chest, narrow waist
k.shape("hips", "gi", k.ell(0.2, 0.14, 0.155), { pos: [0, 0.96, 0], group: "cloth" });
k.shape("spine", "gi", k.ell(0.17, 0.16, 0.135), { pos: [0, 1.12, 0], group: "cloth" });
k.shape("chest", "gi", k.ell(0.27, 0.17, 0.17), { pos: [0, 1.33, 0], group: "cloth" });
k.shape("hips", "wrap", k.torus(0.175, 0.05), { pos: [0, 1.03, 0], group: "sash", part: "sash" });
k.shape("skirt", "gi", k.lathe([[0.19, 0], [0.26, -0.14], [0.29, -0.27], [0.25, -0.3], [0.0, -0.2]], { smooth: 3 }), { pos: [0, 0.99, 0], group: "cloth" });
// legs: wide trousers to the middle of the shin, wrapped shins, sandals
k.shape("thighL", "hakama", k.cap(J.hipL, J.kneeL, 0.12, 0.135), { mirror: true, group: "pants" });
k.shape("shinL", "hakama", k.cap(J.kneeL, [0.185, 0.33, 0.02], 0.135, 0.125), { mirror: true, group: "pants" });
k.shape("shinL", "wrap", k.cap([0.19, 0.3, 0.015], [0.2, 0.13, 0], 0.07, 0.062), { mirror: true, group: "wraps" });
k.shape("footL", "sandal", k.ell(0.085, 0.06, 0.16), { pos: [0.2, 0.06, 0.055], mirror: true, group: "feet" });
// arms: wide sleeve to the elbow, wrapped forearm, large hand
k.shape("armR", "gi", k.cap(J.shR, J.elR, 0.09, 0.1), { group: "sleeveR" });
k.shape("foreR", "wrap", k.cap(J.elR, J.wrR, 0.068, 0.058), { group: "wrapR" });
k.shape("handR", "skin", k.sphere(0.075), { pos: J.wrR, group: "handR" });
k.shape("armL", "gi", k.cap(J.shL, J.elL, 0.09, 0.1), { group: "sleeveL" });
k.shape("foreL", "wrap", k.cap(J.elL, J.wrL, 0.068, 0.058), { group: "wrapL" });
k.shape("handL", "skin", k.sphere(0.075), { pos: J.wrL, group: "handL" });
// pauldron on the sword arm: dome on the shoulder, one plate on the upper arm, gold rim
k.shape("chest", "steel", k.box(0.135, 0.04, 0.15, 0.035), { pos: [-0.33, 1.49, 0], rot: [0, 0, 26], group: "armor" });
k.shape("armR", "steel", k.box(0.11, 0.035, 0.14, 0.03), { pos: [-0.415, 1.385, -0.005], rot: [0, 0, 52], group: "armor2", part: "armor2" });
k.shape("chest", "gold", k.box(0.02, 0.05, 0.155, 0.015), { pos: [-0.455, 1.435, 0], rot: [0, 0, 26], group: "armor3", part: "armor3", lod: [48, 1e9] });
// head: face, hair at the back, wide straw hat tipped forward
k.shape("head", "skin", k.ell(0.165, 0.17, 0.165), { pos: [0, 1.62, 0.03], group: "face" });
k.shape("head", "hair", k.ell(0.155, 0.15, 0.13), { pos: [0, 1.67, -0.09], group: "hair" });
k.shape("head", "hair", k.cap([0, 1.6, -0.18], [0, 1.44, -0.27], 0.06, 0.025), { group: "hair", blend: 0.04 });
k.shape("head", "eye", k.ell(0.028, 0.04, 0.02), { pos: [0.07, 1.585, 0.18], mirror: true, group: "eyes", landmark: [1, 1], landmark_max: 100, priority: 3 });
k.shape("head", "straw", k.lathe([[0, 0.23], [0.1, 0.17], [0.38, 0.0], [0.36, -0.04], [0.0, 0.09]]), { pos: [0, 1.8, -0.015], rot: [3, 0, 0], group: "hat", pattern: { type: "ridges", size: 0.07, amp: 0.012, axis: [0, 1, 0] } });
k.shape("head", "grip", k.sphere(0.035), { pos: [0, 2.03, -0.03], group: "hat2", lod: [56, 1e9] });
// scarf: thick ring, one long and one short tail
k.shape("chest", "scarf", k.torus(0.15, 0.068), { pos: [0, 1.44, 0.015], rot: [10, 0, 0], group: "scarf" });
k.shape("scarfA1", "scarf", k.cap(SA[0], SA[1], 0.075, 0.085), { group: "scarf" });
k.shape("scarfA2", "scarf", k.cap(SA[1], SA[2], 0.085, 0.08), { group: "scarf" });
k.shape("scarfA3", "scarf", k.cap(SA[2], SA[3], 0.08, 0.035), { group: "scarf" });
k.shape("scarfB1", "scarf", k.cap(SB[0], SB[1], 0.065, 0.07), { group: "scarf" });
k.shape("scarfB2", "scarf", k.cap(SB[1], SB[2], 0.07, 0.03), { group: "scarf" });
// sword: outline x = along the blade, y = width (edge at -y), extruded across the flat
const bladePts = [[0, 0.07], [0.85, 0.09], [1.22, 0.17], [1.1, -0.06], [0.8, -0.15], [0.3, -0.13], [0, -0.09]];
k.shape("sword", "blade", k.extrude(bladePts, 0.028, { bevel: 0.06 }), { pos: S(BLADE0), rot: [-TH0, -90, 0], group: "blade", min_px: 1.6, priority: 1 });
k.shape("sword", "gold", k.ell(0.05, 0.12, 0.035), { pos: S(BLADE0 - 0.015), rot: [-TH0, 0, 0], group: "hilt", min_px: 1.4 });
k.shape("sword", "grip", k.cap(S(0.06), S(-0.3), 0.034), { group: "hilt" });
k.shape("sword", "gold", k.sphere(0.05), { pos: S(-0.33), group: "hilt", lod: [40, 1e9] });

// ---------- clip baker ----------
const EASE = {
	linear: (u) => u, hold: (u) => (u >= 1 ? 1 : 0), in: (u) => u * u, out: (u) => 1 - (1 - u) ** 2, in3: (u) => u ** 3, out3: (u) => 1 - (1 - u) ** 3,
	in5: (u) => u ** 5, out5: (u) => 1 - (1 - u) ** 5, inout: (u) => u * u * (3 - 2 * u),
	inout3: (u) => (u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2),
	back: (u) => 1 + 2.70158 * (u - 1) ** 3 + 1.70158 * (u - 1) ** 2,
};
// keys: [{ t, ease, <channel>: [numbers] }] → function t → { channel: [numbers] }. A channel missing from a key
// is interpolated between the keys that have it.
function sampler(keys, dur, loop) {
	const tracks = {};
	for (const key of keys) for (const [ch, v] of Object.entries(key)) if (ch !== "t" && ch !== "ease") (tracks[ch] ??= []).push({ t: key.t, v, ease: key.ease ?? "inout" });
	return (t) => {
		const out = {};
		for (const [ch, ks] of Object.entries(tracks)) {
			const n = ks.length;
			let i0 = -1;
			ks.forEach((q, i) => { if (q.t <= t + 1e-6) i0 = i; });
			const get = (i) => (loop ? { ...ks[((i % n) + n) % n], t: ks[((i % n) + n) % n].t + Math.floor(i / n) * dur } : ks[Math.max(0, Math.min(n - 1, i))]);
			const a = get(i0), b = get(i0 + 1);
			if (b.t - a.t < 1e-6) { out[ch] = a.v; continue; }
			const u = Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t)));
			if (b.ease === "smooth") {
				const p = get(i0 - 1), q = get(i0 + 2);
				out[ch] = a.v.map((_, c) => 0.5 * (2 * a.v[c] + (-p.v[c] + b.v[c]) * u + (2 * p.v[c] - 5 * a.v[c] + 4 * b.v[c] - q.v[c]) * u * u + (-p.v[c] + 3 * a.v[c] - 3 * b.v[c] + q.v[c]) * u ** 3));
			} else {
				const e = (EASE[b.ease] ?? EASE.inout)(u);
				out[ch] = a.v.map((x, c) => mix(x, b.v[c], e));
			}
		}
		return out;
	};
}
// Channels of one pose:
//   hips [rx, ry, rz, px, py, pz], spine / chest / head [rx, ry, rz]
//   aR, aL [reach, pitch, yaw]: hand from its shoulder (yaw > 0 = toward the center line)
//   sw [th, ph, roll]: blade pitch (0 forward, 90 up), yaw toward +x, roll (180 = edge up when pointing forward)
//   two [w]: left hand on the grip; fL, fR [x, sole height, z, pitch (toe down), yaw]
//   "r:<bone>" [rx, ry, rz]: rotation of any other bone
// Sword grip and orientation for one sampled pose
function swordAt(c) {
	const h = c.hips ?? [0, 0, 0, 0, 0, 0];
	const Mh = about(J.hips, euler(h), [h[3], h[4], h[5]]);
	const Mc = amul(amul(Mh, about(J.spine, euler(c.spine ?? [0, 0, 0]))), about(J.chest, euler(c.chest ?? [0, 0, 0])));
	const grip = add(aapp(Mc, J.shR), mulS(dir(c.aR[1], c.aR[2]), Math.min(c.aR[0], ARM * 0.985)));
	return { grip, W: euler([-c.sw[0], c.sw[1], c.sw[2]]) };
}
// Slash arcs: the engine trail leaves a disc at its oldest end, so each strike gets its own crescent, a tapered
// tube along the path of the outer blade between the frames `from` and `to`. It is modeled far below the frame
// on a free bone and moved into place for the contact frame (thick) and the frames after it (thin).
const FX_OFF = -40;
let fxCount = 0;
function slashArc(fn, from, to, R, fade) {
	const at = (t, s) => { const q = swordAt(fn(t)); return add(q.grip, app(q.W, [0, 0, s])); };
	const make = (s, R, tail) => {
		const N = 96, pts = [], acc = [0];
		for (let i = 0; i <= N; i++) pts.push(at(mix(from, to, i / N) / 60, s));
		for (let i = 1; i <= N; i++) acc.push(acc[i - 1] + len(sub(pts[i], pts[i - 1])));
		const pick = (u) => { const d = mix(tail, 1, u) * acc[N]; let i = 1; while (i < N && acc[i] < d) i++; const w = (d - acc[i - 1]) / Math.max(1e-9, acc[i] - acc[i - 1]); return pts[i - 1].map((x, c) => mix(x, pts[i][c], w)); };
		const [p0, p1, p2, p3, p4] = [0, 0.25, 0.5, 0.75, 1].map(pick);
		const ctrl = (a, m, b) => a.map((_, c) => 2 * m[c] - (a[c] + b[c]) / 2);
		const bone = `fx${fxCount++}`;
		k.bone(bone, [0, FX_OFF, 0]);
		const off = (q) => rnd([q[0], q[1] + FX_OFF, q[2]]);
		k.shape(bone, "slash", k.bez(off(p0), off(ctrl(p0, p1, p2)), off(p2), 0.006, R * 0.42), { group: bone });
		k.shape(bone, "slash", k.bez(off(p2), off(ctrl(p2, p3, p4)), off(p4), R * 0.42, R), { group: bone });
		return bone;
	};
	return { thick: make(TIP - 0.24, R, 0), thin: make(TIP - 0.1, R * 0.4, 0.3), to, fade };
}
function bake(name, o, fn) {
	const fx = o.fx ?? [];
	delete o.fx;
	const n = Math.round(o.duration * 60);
	const keys = [];
	let prev = null;
	const warn = { arm: 0, leg: 0, tipY: 1, tipT: 0, ext: [0, 0, 0], topT: 0 };
	for (let f = 0; f <= (o.loop === false ? n : n - 1); f++) {
		const t = f / 60;
		const c = fn(t);
		const h = c.hips ?? [0, 0, 0, 0, 0, 0];
		const Mh = about(J.hips, euler(h), [h[3], h[4], h[5]]);
		const Ms = amul(Mh, about(J.spine, euler(c.spine ?? [0, 0, 0])));
		const Mc = amul(Ms, about(J.chest, euler(c.chest ?? [0, 0, 0])));
		const pose = { hips: { rot: rnd(h.slice(0, 3)), pos: rnd(h.slice(3)) }, spine: { rot: rnd(c.spine ?? [0, 0, 0]) }, chest: { rot: rnd(c.chest ?? [0, 0, 0]) }, head: { rot: rnd(c.head ?? [0, 0, 0]) } };
		const ik = {};
		// sword hand
		const [rr, ra, rb] = c.aR;
		const sR = aapp(Mc, J.shR);
		const grip = add(sR, mulS(dir(ra, rb), Math.min(rr, ARM * 0.985)));
		if (rr > ARM) warn.arm = Math.max(warn.arm, rr - ARM);
		const W = euler([-c.sw[0], c.sw[1], c.sw[2]]);
		let e = toEuler(mul(W, tr(R0)));
		if (prev) e = e.map((x, i) => x + 360 * Math.round((prev[i] - x) / 360));
		prev = e;
		pose.sword = { rot: rnd(e), pos: rnd(sub(grip, G0)) };
		ik.armR = { pos: rnd(grip), w: 1 };
		const tip = add(grip, app(W, [0, 0, TIP]));
		if (tip[1] < warn.tipY) { warn.tipY = tip[1]; warn.tipT = t; }
		if (tip[1] > warn.ext[1]) { warn.ext[1] = tip[1]; warn.topT = t; }
		warn.ext[0] = Math.max(warn.ext[0], Math.abs(tip[2]), Math.abs(tip[0]));
		// off hand: free, or on the grip
		const [lr, la, lb] = c.aL;
		const sL = aapp(Mc, J.shL);
		const free = add(sL, mulS(dir(la, -lb), Math.min(lr, ARM * 0.985)));
		const onGrip = add(grip, app(W, [0, 0, HAND2]));
		const w2 = c.two?.[0] ?? 0;
		let lh = free.map((x, i) => mix(x, onGrip[i], w2));
		const dl = sub(lh, sL);
		if (len(dl) > ARM * 0.985) lh = add(sL, mulS(dl, (ARM * 0.985) / len(dl)));
		ik.armL = { pos: rnd(lh), w: 1 };
		// feet
		for (const s of ["L", "R"]) {
			const [x, y, z, pitch = 0, yaw = 0] = c[`f${s}`];
			const ank = [x, y + 0.1, z];
			const d = len(sub(ank, aapp(Mh, J[`hip${s}`])));
			if (d > LEG) warn.leg = Math.max(warn.leg, d - LEG);
			pose[`foot${s}`] = { rot: rnd([pitch, yaw, 0]), pos: rnd(sub(ank, J[`ank${s}`])) };
			ik[`leg${s}`] = { pos: rnd(ank), w: 1 };
		}
		for (const [ch, v] of Object.entries(c)) if (ch.startsWith("r:")) pose[ch.slice(2)] = { rot: rnd(v) };
		for (const a of fx) {
			pose[a.thick] = { pos: [0, f === a.to ? -FX_OFF : 0, 0] };
			pose[a.thin] = { pos: [0, f > a.to && f <= a.to + a.fade ? -FX_OFF : 0, 0] };
		}
		keys.push(k.key(Math.round(t * 1e5) / 1e5, pose, { ease: "linear", ik }));
	}
	if (process.env.ZPX_WARN) console.error(`${name}: arm over ${warn.arm.toFixed(3)}, leg over ${warn.leg.toFixed(3)}, lowest tip ${warn.tipY.toFixed(2)} at ${warn.tipT.toFixed(2)}, tip reach ${warn.ext[0].toFixed(2)}, tip top ${warn.ext[1].toFixed(2)} at ${warn.topT.toFixed(2)}`);
	k.clip(name, o, keys);
}

// ---------- poses ----------
// guard: far foot forward, hips opened toward the viewer, both hands on the grip, blade up and forward
const GUARD = {
	hips: [6, -12, 0, 0, -0.12, 0], spine: [3, 2, 0], chest: [3, 4, 0], head: [-6, 6, 0],
	aR: [0.4, -62, 32], aL: [0.4, -60, 20], sw: [34, -6, 0], two: [1],
	fL: [0.13, 0, 0.32, 0, -5], fR: [-0.15, 0, -0.36, 0, -22],
	"r:scarfA1": [0, 0, 0], "r:scarfA2": [0, 0, 0], "r:scarfB1": [0, 0, 0],
};
const P = (base, over) => ({ ...base, ...over });

{
	const s = sampler([
		{ t: 0, ...GUARD },
		{ t: 1.0, ...P(GUARD, { hips: [7, -12, 0, 0, -0.155, 0], spine: [5, 2, 0], chest: [1, 4, 0], head: [-5, 6, 0], aR: [0.4, -66, 32], sw: [30, -6, 0] }) },
	], 2.0, true);
	bake("idle", { duration: 2.0, desc: "Breathing in a middle guard, blade up and forward; the scarf drifts",
		osc: [{ bone: "scarfA2", ch: "rot.z", amp: 5, freq: 2, phase: 0.2 }, { bone: "scarfB1", ch: "rot.x", amp: 4, freq: 1, phase: 0.6 }] }, s);
}

// run: leaning sprint, blade trailing low behind on the near side, off arm pumping, scarf streaming
{
	const foot = (q, x) => {
		q = ((q % 1) + 1) % 1;
		let z, pitch, extra = 0;
		if (q < 0.4) {
			const u = q / 0.4;
			z = 0.5 - 1.06 * u;
			pitch = u < 0.25 ? mix(-18, 0, u / 0.25) : u < 0.6 ? 0 : mix(0, 38, (u - 0.6) / 0.4);
		} else {
			const u = (q - 0.4) / 0.6;
			z = -0.56 + 1.06 * (u * u * (3 - 2 * u));
			pitch = mix(38, -18, u) + 50 * Math.sin(Math.PI * u) * (1 - u);
			extra = 0.36 * Math.sin(Math.PI * Math.min(1, u * 1.15)) ** 1.2;
		}
		const lift = Math.max(0.19 * Math.sin(pitch * RAD), 0.07 * Math.sin(-pitch * RAD));
		return [x, lift + extra, z, pitch, 0];
	};
	const D = 0.6;
	bake("run", { duration: D, desc: "Leaning sprint with the blade trailing low behind",
		osc: [{ bone: "scarfA2", ch: "rot.x", amp: 9, freq: 2, phase: 0.1 }, { bone: "scarfA3", ch: "rot.x", amp: 12, freq: 2, phase: 0.35 }, { bone: "scarfB2", ch: "rot.x", amp: 12, freq: 2, phase: 0.6 }] }, (t) => {
		const p = t / D, c = Math.cos(2 * Math.PI * p), s = Math.sin(2 * Math.PI * p);
		const bob = Math.cos(4 * Math.PI * (p - 0.09));
		return {
			hips: [22, -10 * c, 3 * s, 0, -0.17 - 0.045 * bob, 0], spine: [6, 8 * c, 0], chest: [4, 12 * c, 0], head: [-20, -8 * c, 0],
			aR: [0.5, -128 + 10 * c, -12], sw: [-170 + 5 * bob, -10, 180], two: [0],
			aL: [0.4, -88 - 48 * c, 8],
			fL: foot(p, 0.14), fR: foot(p + 0.5, -0.14),
			"r:scarfA1": [26 + 6 * bob, 0, 0], "r:scarfA2": [14, 0, 0], "r:scarfB1": [22 - 6 * bob, 0, 0], "r:skirt": [-14, 0, 0],
		};
	});
}

// attack: rising cut, descending cut, leaping two-handed slam. Times are frames at 60 fps.
// Each strike takes two frames; the slash arc appears on the contact frame and stays through the hit stop.
{
	const F = (n) => n / 60;
	const FT = [0.13, 0, 0.32, 0, -5], BK = [-0.15, 0, -0.36, 0, -22];
	const keys = [
		{ t: 0, ...GUARD },
		// 1 anticipation: coil down, blade drawn back low around the near side
		{ t: F(5), ease: "in", sw: [-70, -70, 90], aR: [0.42, -50, 5] },
		{ t: F(12), ease: "out", hips: [12, -50, 0, 0, -0.26, -0.1], spine: [8, -10, 0], chest: [8, -20, 0], head: [-12, 60, 0],
			aR: [0.5, -128, -12], aL: [0.46, -30, 15], sw: [-152, -48, 180], two: [0], fL: FT, fR: BK, "r:scarfA1": [0, 0, 0] },
		{ t: F(15), ease: "linear", hips: [13, -53, 0, 0, -0.28, -0.11], aR: [0.5, -132, -12], sw: [-156, -48, 180] },
		// 1 strike: rising cut around the near side, far foot lunges
		{ t: F(16), ease: "in", sw: [-84, -66, 180], aR: [0.5, -40, 0], fL: [0.13, 0.05, 0.4, -10, -5] },
		{ t: F(17), ease: "linear", hips: [-2, 12, 0, 0, -0.15, 0.0], spine: [-2, 8, 0], chest: [-4, 22, 0], head: [-2, -28, 0],
			aR: [0.585, 10, 8], aL: [0.5, -150, -15], sw: [26, 0, 180], fL: [0.13, 0, 0.44, 0, -5], fR: [-0.15, 0, -0.36, 20, -20] },
		{ t: F(22), ease: "out3", hips: [-6, 16, 0, 0, -0.12, 0.02], chest: [-8, 24, 0], aR: [0.52, 50, 6], sw: [78, 4, 180], aL: [0.5, -160, -15] },
		// 2 anticipation: blade carried over the head, rear foot gathers, both hands
		{ t: F(31), ease: "inout", hips: [-8, -8, 0, 0, -0.08, 0.02], spine: [-5, 0, 0], chest: [-8, -6, 0], head: [6, 4, 0],
			aR: [0.5, 96, 14], aL: [0.4, 60, 20], sw: [148, 0, 0], two: [1], fL: [0.13, 0, 0.44, 0, -5], fR: [-0.15, 0, -0.14, 0, -20] },
		{ t: F(33), ease: "linear", hips: [-9, -8, 0, 0, -0.07, 0.01], aR: [0.5, 98, 14], sw: [152, 0, 0] },
		// 2 strike: descending cut
		{ t: F(35), ease: "in3", hips: [20, 6, 0, 0, -0.24, 0.05], spine: [8, 4, 0], chest: [10, 8, 0], head: [-18, -8, 0],
			aR: [0.57, -18, 14], sw: [-26, 0, 0], fL: [0.13, 0, 0.44, 0, -5], fR: [-0.15, 0, -0.2, 25, -20] },
		{ t: F(41), ease: "out3", hips: [22, 6, 0, 0, -0.27, 0.05], aR: [0.52, -36, 14], sw: [-32, 0, 0] },
		// 3 anticipation: crouch, then leap with the blade swung up over the head
		{ t: F(49), ease: "inout", hips: [18, -6, 0, 0, -0.32, 0.02], spine: [8, 0, 0], chest: [8, 0, 0], head: [-14, 0, 0], aR: [0.42, -50, 16], sw: [10, 0, 0],
			fL: [0.13, 0, 0.44, 0, -5], fR: [-0.15, 0, -0.2, 0, -20] },
		{ t: F(53), ease: "in", hips: [4, 0, 0, 0, -0.06, 0.02], aR: [0.45, 30, 16], sw: [95, 0, 0], fL: [0.13, 0.03, 0.44, 30, -5], fR: [-0.15, 0.03, -0.2, 35, -20] },
		{ t: F(61), ease: "out", hips: [-14, 0, 0, 0, 0.4, 0.0], spine: [-8, 0, 0], chest: [-10, 0, 0], head: [10, 0, 0],
			aR: [0.5, 104, 16], sw: [146, 0, 0], fL: [0.13, 0.8, 0.34, 20, 0], fR: [-0.15, 0.74, -0.56, 70, -10], "r:scarfA1": [0, 0, 0], "r:skirt": [0, 0, 0] },
		{ t: F(66), ease: "in", hips: [-12, 0, 0, 0, 0.16, 0.02], aR: [0.5, 106, 16], sw: [154, 0, 0], fL: [0.13, 0.42, 0.44, -10, 0], fR: [-0.15, 0.52, -0.48, 60, -10] },
		// 3 strike: slam
		{ t: F(68), ease: "in3", hips: [30, 0, 0, 0, -0.36, 0.04], spine: [12, 0, 0], chest: [12, 0, 0], head: [-26, 0, 0],
			aR: [0.56, -44, 16], sw: [-24, 0, 0], fL: [0.13, 0, 0.46, 0, -5], fR: [-0.15, 0, -0.26, 30, -20] },
		{ t: F(74), ease: "out3", hips: [33, 0, 0, 0, -0.41, 0.04], aR: [0.54, -46, 16], sw: [-21, 0, 0] },
		{ t: F(86), ease: "inout", hips: [28, 0, 0, 0, -0.36, 0.03], aR: [0.54, -46, 16], sw: [-22, 0, 0], fL: [0.13, 0, 0.46, 0, -5], fR: [-0.15, 0, -0.26, 30, -20] },
		// recovery: step back into the guard
		{ t: F(97), ease: "inout", fL: [0.13, 0.08, 0.38, -5, -5], fR: BK, sw: [10, -4, 0] },
		{ t: F(108), ease: "inout", ...GUARD },
	];
	const H1 = 4, H2 = 5, H3 = 8; // hit stop lengths in frames
	const fn = sampler(keys, F(108), false);
	bake("attack", { duration: F(108), loop: false, fx: [slashArc(fn, 15, 17, 0.2, 2), slashArc(fn, 33, 35, 0.2, 2), slashArc(fn, 66, 68, 0.24, 3)], desc: "Three hits: rising cut, descending cut, leaping two-handed slam",
		hitstops: [{ t: F(17), dur: F(H1), shake: 1, flash: 0 }, { t: F(35), dur: F(H2), shake: 1, flash: 0 }, { t: F(68), dur: F(H3), shake: 2, flash: 1 }],
		bursts: [
			{ t: F(17), bone: "sword", pos: S(1.0), n: 6, dir: [0, 0.6, 1], speed: 2.4, spread: 0.6, gravity: 8, life: 0.22, size: 0.13, material: "spark", seed: 5 },
			{ t: F(35 + H1), bone: "sword", pos: S(1.1), n: 6, dir: [0, 0.3, 1], speed: 2.2, spread: 0.7, gravity: 8, life: 0.22, size: 0.13, material: "spark", seed: 9 },
			{ t: F(68 + H1 + H2), bone: "sword", pos: S(1.25), n: 12, dir: [0, 1, 0.1], speed: 3.0, spread: 0.8, gravity: 9, life: 0.36, size: 0.14, material: "spark", seed: 3 },
			{ t: F(68 + H1 + H2), bone: "sword", pos: S(1.05), n: 14, dir: [0, 0.6, -0.5], speed: 1.6, spread: 0.8, gravity: 1, life: 0.5, size: 0.24, material: "dust", seed: 11, drag: 4 },
		] }, fn);
}

export default k.asset;
