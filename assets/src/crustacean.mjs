// Crustacean warrior: wide plated carapace, six walking legs that arch above the body, a huge crusher claw on
// its right used as a shield, a bladed claw on its left, eye stalks and long antennae on spring bones.
// The default view shows it from the front (angle 340): it scuttles sideways along the screen and strikes toward
// screen right with the bladed claw.
//
// Clips are baked to one key per frame by `bake`. The bladed claw and the crusher claw are free bones placed
// from the posed shoulders; the arms and the legs follow by IK, and the leg tips stay on their ground targets.
import { createKit } from "../../src/engine/kit.mjs";

const k = createKit("crustacean", {
	desc: "Armored crab warrior with a huge shield claw, a bladed claw, eye stalks and antennae",
	size: 4.4, pivot: [0.5, 0.76], style: { angle: 340, elev: 16 },
});

// ---------- math (engine conventions: R = RX * RY * RZ, degrees, right-handed) ----------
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
const about = (j, R, pos = [0, 0, 0]) => ({ r: R, t: add(sub(j, app(R, j)), pos) });
const aapp = (a, p) => add(app(a.r, p), a.t);
const mir = (p) => [-p[0], p[1], p[2]];
// direction in the screen plane: a = 0 points to +x, 90 up; b tips it toward +z
const dir = (a, b) => [Math.cos(b * RAD) * Math.cos(a * RAD), Math.cos(b * RAD) * Math.sin(a * RAD), Math.sin(b * RAD)];
// blade orientation: canonical blade along +x, flat toward ±z, edge toward -y
const bladeM = ([a, b, roll]) => mul(mul(rz(a), ry(-b)), rx(roll));

// ---------- materials ----------
k.mat("shell", "chitin", "#3f6088", { shadow_hue: 280 });
k.mat("limb", "chitin", "#c44d2b");
k.mat("crusher", "chitin", "#e2702e", { shadow_hue: 350 });
k.mat("shellDark", "chitin", "#7a2b3c", { shadow_hue: 290 });
k.mat("belly", "matte", "#e8d2a2", { shadow_hue: 320 });
k.mat("tooth", "chitin", "#f1e3bd", { shadow_hue: 320 });
k.mat("blade", "metal", "#cfe0dc", { contrast: 0.9, shadow_hue: 220 });
k.mat("eye", "energy", "#ffd640", { emission: 0.6 });
k.mat("pupil", "flat", "#1a1423");
k.mat("mouth", "matte", "#3a1d2c");
k.mat("slash", "energy", "#fff1c4", { emission: 1 });
k.mat("spark", "energy", "#ffd27a", { emission: 1 });
k.mat("dust", "matte", "#b9ac92");
k.mat("rock", "stone", "#6d6672");

k.group("body", 0.05);
k.group("claw", 0.05);

// ---------- skeleton ----------
const JB = [0, 0.72, 0];
const SL = [0.44, 0.7, 0.36], SR = mir(SL);
const EL = [0.8, 0.96, 0.5], G0 = [1.0, 1.3, 0.44]; // blade arm: elbow, grip
const ER = [-0.95, 0.86, 0.55], C0 = [-0.95, 0.6, 0.9]; // crusher arm: elbow, wrist
const ARML = len(sub(EL, SL)) + len(sub(G0, EL)), ARMR = len(sub(ER, SR)) + len(sub(C0, ER));
const LEGS = [0, 1, 2].map((i) => ({
	hip: [0.5, 0.66, [0.24, -0.02, -0.26][i]],
	knee: [[0.84, 0.92, 0.84][i], [1.0, 1.08, 1.0][i], [0.52, -0.04, -0.58][i]],
	mid: [[1.16, 1.3, 1.16][i], 0.5, [0.72, -0.05, -0.8][i]],
	tip: [[1.1, 1.26, 1.1][i], 0, [0.8, -0.05, -0.88][i]],
}));

k.bone("root", [0, 0, 0]);
k.bone("body", JB, { parent: "root" });
for (const [s, f] of [["L", 1], ["R", -1]]) {
	const P = (p) => [p[0] * f, p[1], p[2]];
	LEGS.forEach((g, i) => {
		k.bone(`lu${i}${s}`, P(g.hip), { parent: "body", tip: P(g.knee) });
		k.bone(`ll${i}${s}`, P(g.knee), { parent: `lu${i}${s}`, tip: P(g.tip) });
		k.ik(`leg${i}${s}`, `lu${i}${s}`, `ll${i}${s}`, [0, 1, 0]);
	});
	k.bone(`eye${s}`, P([0.2, 0.9, 0.38]), { parent: "body", tip: P([0.27, 1.4, 0.48]), lod: [[32, 1.4], [64, 1.15], [128, 1]] });
	k.bone(`ant${s}1`, P([0.09, 0.9, 0.45]), { parent: "body", tip: P([0.3, 1.5, 0.62]) });
	k.bone(`ant${s}2`, P([0.3, 1.5, 0.62]), { parent: `ant${s}1`, tip: P([0.78, 1.92, 0.8]) });
	k.spring(`eye${s}`, { stiffness: 220, damping: 11, limit: 30 });
	k.spring(`ant${s}1`, { stiffness: 90, damping: 6, gravity: 1, limit: 50 });
	k.spring(`ant${s}2`, { stiffness: 60, damping: 5, gravity: 2, limit: 70 });
}
k.bone("armL1", SL, { parent: "body", tip: EL });
k.bone("armL2", EL, { parent: "armL1", tip: G0 });
k.bone("armR1", SR, { parent: "body", tip: ER });
k.bone("armR2", ER, { parent: "armR1", tip: C0 });
k.ik("armL", "armL1", "armL2", [0.3, 1, -0.3]).ik("armR", "armR1", "armR2", [-1, 0.6, 0]);
// bladed claw: free bone at the grip, blade pointing up and out in the rest pose
const A0 = 62;
const R0 = rz(A0);
const B = (s, u = 0, z = 0) => rnd(add(G0, app(R0, [s, u, z])));
k.bone("blade", G0);
const TIP = 1.24;
// crusher claw: free bone at the wrist, fingers pointing toward the center line; the upper finger opens
k.bone("claw", C0);
const PJ = add(C0, [0.5, 0.24, 0.06]);
k.bone("pincer", PJ, { parent: "claw", tip: add(C0, [1.2, 0.18, 0.06]) });

// ---------- shapes ----------
// carapace: wide blue dome with plate relief, side spikes, pale belly, dark mouth
k.shape("body", "shell", k.ell(0.8, 0.31, 0.52), { pos: [0, 0.8, -0.03], group: "body", pattern: { type: "plates", size: 0.3, amp: 0.024, axis: [0, 0.25, -1] } });
k.shape("body", "shell", k.ell(0.5, 0.22, 0.32), { pos: [0, 0.96, -0.13], group: "body" });
k.shape("body", "shell", k.cone(0.36, 0.13, 0.012, 0.01), { pos: [0.84, 0.84, 0.0], rot: [0, 0, -74], mirror: true, group: "body", blend: 0.03 });
k.shape("body", "shell", k.cone(0.26, 0.1, 0.012, 0.01), { pos: [0.66, 0.88, 0.32], rot: [50, 0, -55], mirror: true, group: "body", blend: 0.03 });
k.shape("body", "limb", k.ell(0.06, 0.04, 0.06), { pos: [0, 1.17, -0.1], group: "knobs", repeat: { type: "linear", n: 3, step: [0, -0.04, -0.17], scale: 0.85 }, lod: [48, 1e9] });
k.shape("body", "belly", k.ell(0.64, 0.2, 0.44), { pos: [0, 0.62, 0.02], group: "belly" });
k.shape("body", "shell", k.ell(0.32, 0.17, 0.2), { pos: [0, 0.68, -0.46], group: "tail", pattern: { type: "plates", size: 0.1, amp: 0.02, axis: [0, 1, 0] } });
k.shape("body", "mouth", k.box(0.16, 0.07, 0.04, 0.03), { pos: [0, 0.68, 0.465], group: "mouth" });
k.shape("body", "tooth", k.ell(0.05, 0.07, 0.03), { pos: [0.07, 0.65, 0.5], mirror: true, group: "mand", lod: [56, 1e9] });
// eye stalks and antennae
k.shape("eyeL", "limb", k.cap([0.2, 0.9, 0.38], [0.265, 1.34, 0.47], 0.045, 0.04), { mirror: true, group: "stalk" });
k.shape("eyeL", "eye", k.sphere(0.1), { pos: [0.27, 1.41, 0.48], mirror: true, group: "eyeball" });
k.shape("eyeL", "pupil", k.sphere(0.045), { pos: [0.275, 1.41, 0.57], mirror: true, group: "pupil", landmark: [1, 1], landmark_max: 100, priority: 3 });
k.shape("antL1", "limb", k.bez([0.09, 0.9, 0.45], [0.1, 1.3, 0.5], [0.3, 1.5, 0.62], 0.032, 0.024), { mirror: true, group: "ant", min_px: 1.2 });
k.shape("antL2", "limb", k.bez([0.3, 1.5, 0.62], [0.5, 1.72, 0.74], [0.78, 1.92, 0.8], 0.024, 0.01), { mirror: true, group: "ant", min_px: 1.2 });
// legs: plated upper segment arching up, lower segment, dark pointed tip
LEGS.forEach((g, i) => {
	const ax = sub(g.knee, g.hip);
	k.shape(`lu${i}L`, "limb", k.cap(g.hip, g.knee, 0.12, 0.1), { mirror: true, group: `leg${i}`, pattern: { type: "plates", size: 0.17, amp: 0.02, axis: ax } });
	k.shape(`ll${i}L`, "limb", k.cap(g.knee, g.mid, 0.1, 0.075), { mirror: true, group: `shin${i}` });
	k.shape(`ll${i}L`, "shellDark", k.cap(g.mid, g.tip, 0.07, 0.016), { mirror: true, group: `shin${i}`, blend: 0.02, min_px: 1.3 });
});
// bladed arm: two plated segments, a small fist, a heavy blade with a chitin back
k.shape("armL1", "limb", k.cap(SL, EL, 0.12, 0.1), { group: "armL1", pattern: { type: "plates", size: 0.16, amp: 0.02, axis: sub(EL, SL) } });
k.shape("armL2", "limb", k.cap(EL, G0, 0.105, 0.09), { group: "armL2" });
k.shape("blade", "shellDark", k.ell(0.17, 0.15, 0.13), { pos: B(0.02), rot: [0, 0, A0], group: "fist" });
const bladePts = [[0, 0.1], [0.66, 0.16], [1.2, 0.3], [1.06, -0.02], [0.64, -0.22], [0.18, -0.2], [0, -0.12]];
k.shape("blade", "blade", k.extrude(bladePts, 0.04, { bevel: 0.1 }), { pos: B(0.06), rot: [0, 0, A0], group: "edge", min_px: 1.6, priority: 1 });
k.shape("blade", "limb", k.bez(B(0.02, 0.12), B(0.6, 0.2), B(1.2, 0.36), 0.07, 0.022), { group: "back", min_px: 1.2 });
// crusher arm and claw: big palm with knuckle spikes, pale fingers
k.shape("armR1", "limb", k.cap(SR, ER, 0.14, 0.13), { group: "armR1", pattern: { type: "plates", size: 0.17, amp: 0.02, axis: sub(ER, SR) } });
k.shape("armR2", "limb", k.cap(ER, C0, 0.14, 0.13), { group: "armR2" });
const C = (x, y = 0, z = 0) => rnd(add(C0, [x, y, z]));
k.shape("claw", "crusher", k.ell(0.48, 0.4, 0.23), { pos: C(0.3, 0.08, 0.06), group: "claw", pattern: { type: "plates", size: 0.32, amp: 0.022, axis: [1, 0.2, 0] } });
k.shape("claw", "crusher", k.cone(0.2, 0.085, 0.012, 0.01), { pos: C(0.0, 0.44, 0.06), rot: [0, 0, 22], group: "claw", blend: 0.03, repeat: { type: "linear", n: 3, step: [0.23, 0.03, 0], scale: 0.86 } });
k.shape("claw", "tooth", k.bez(C(0.5, -0.18, 0.06), C(0.94, -0.36, 0.06), C(1.24, -0.02, 0.06), 0.17, 0.04), { group: "finger" });
k.shape("pincer", "tooth", k.bez(C(0.5, 0.24, 0.06), C(0.96, 0.44, 0.06), C(1.24, 0.1, 0.06), 0.15, 0.035), { group: "finger2" });

// ---------- clip baker ----------
const EASE = {
	linear: (u) => u, in: (u) => u * u, out: (u) => 1 - (1 - u) ** 2, in3: (u) => u ** 3, out3: (u) => 1 - (1 - u) ** 3,
	in5: (u) => u ** 5, out5: (u) => 1 - (1 - u) ** 5, inout: (u) => u * u * (3 - 2 * u),
	inout3: (u) => (u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2),
	back: (u) => 1 + 2.70158 * (u - 1) ** 3 + 1.70158 * (u - 1) ** 2,
	elastic: (u) => (u <= 0 || u >= 1 ? u : 2 ** (-10 * u) * Math.sin((u * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1),
};
// keys: [{ t, ease, <channel>: [numbers] }] → function t → { channel: [numbers] }
function sampler(keys) {
	const tracks = {};
	for (const key of keys) for (const [ch, v] of Object.entries(key)) if (ch !== "t" && ch !== "ease") (tracks[ch] ??= []).push({ t: key.t, v, ease: key.ease ?? "inout" });
	return (t) => {
		const out = {};
		for (const [ch, ks] of Object.entries(tracks)) {
			let i0 = 0;
			ks.forEach((q, i) => { if (q.t <= t + 1e-6) i0 = i; });
			const a = ks[i0], b = ks[Math.min(ks.length - 1, i0 + 1)];
			if (b.t - a.t < 1e-6) { out[ch] = a.v; continue; }
			const e = (EASE[b.ease] ?? EASE.inout)(Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))));
			out[ch] = a.v.map((x, c) => mix(x, b.v[c], e));
		}
		return out;
	};
}
// Channels of one pose:
//   body [rx, ry, rz, px, py, pz]
//   bl [reach, a, b]: blade grip from the left shoulder; bw [a, b, roll]: blade direction
//   cl [reach, a, b]: crusher wrist from the right shoulder (a measured from -x); cw [rx, ry, rz]: claw rotation
//   pin [deg]: upper finger opening; f0L .. f2R [x, y, z]: leg tips; "r:<bone>" [rx, ry, rz]
function solve(c) {
	const b = c.body ?? [0, 0, 0, 0, 0, 0];
	const Mb = about(JB, euler(b), [b[3], b[4], b[5]]);
	const grip = add(aapp(Mb, SL), mulS(dir(c.bl[1], c.bl[2]), Math.min(c.bl[0], ARML * 0.985)));
	const d = dir(c.cl[1], c.cl[2]);
	const wrist = add(aapp(Mb, SR), mulS([-d[0], d[1], d[2]], Math.min(c.cl[0], ARMR * 0.985)));
	return { Mb, grip, W: bladeM(c.bw), wrist };
}
// Slash arc: a tapered tube along the path of the outer blade between two frames, modeled far below the frame on
// a free bone and moved into place for the contact frame (thick) and the frames after it (thin). The engine
// trail is not used because it leaves a disc at its oldest end.
const FX_OFF = -40;
let fxCount = 0;
function slashArc(fn, from, to, R, fade) {
	const at = (t, s) => { const q = solve(fn(t)); return add(q.grip, app(q.W, [s, 0, 0])); };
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
	return { thick: make(TIP - 0.22, R, 0), thin: make(TIP - 0.08, R * 0.4, 0.3), to, fade };
}
const FEET = ["0L", "1L", "2L", "0R", "1R", "2R"];
function bake(name, o, fn) {
	const fx = o.fx ?? [];
	delete o.fx;
	const n = Math.round(o.duration * 60);
	const keys = [];
	let prev = null;
	const info = { tipY: 9, tipT: 0, reach: 0, top: 0 };
	for (let f = 0; f <= (o.loop === false ? n : n - 1); f++) {
		const t = f / 60;
		const c = fn(t);
		const q = solve(c);
		const pose = { body: { rot: rnd(c.body.slice(0, 3)), pos: rnd(c.body.slice(3)) } };
		const ik = {};
		let e = toEuler(mul(q.W, tr(R0)));
		if (prev) e = e.map((x, i) => x + 360 * Math.round((prev[i] - x) / 360));
		prev = e;
		pose.blade = { rot: rnd(e), pos: rnd(sub(q.grip, G0)) };
		ik.armL = { pos: rnd(q.grip), w: 1 };
		pose.claw = { rot: rnd(c.cw), pos: rnd(sub(q.wrist, C0)) };
		ik.armR = { pos: rnd(q.wrist), w: 1 };
		pose.pincer = { rot: [0, 0, Math.round((c.pin?.[0] ?? 0) * 100) / 100] };
		for (const s of FEET) ik[`leg${s}`] = { pos: rnd(c[`f${s}`]), w: 1 };
		for (const [ch, v] of Object.entries(c)) if (ch.startsWith("r:")) pose[ch.slice(2)] = { rot: rnd(v) };
		for (const a of fx) {
			pose[a.thick] = { pos: [0, f === a.to ? -FX_OFF : 0, 0] };
			pose[a.thin] = { pos: [0, f > a.to && f <= a.to + a.fade ? -FX_OFF : 0, 0] };
		}
		const tip = add(q.grip, app(q.W, [TIP, 0, 0]));
		if (tip[1] < info.tipY) { info.tipY = tip[1]; info.tipT = t; }
		info.reach = Math.max(info.reach, Math.abs(tip[0]));
		info.top = Math.max(info.top, tip[1]);
		keys.push(k.key(Math.round(t * 1e5) / 1e5, pose, { ease: "linear", ik }));
	}
	if (process.env.ZPX_WARN) console.error(`${name}: lowest blade tip ${info.tipY.toFixed(2)} at ${info.tipT.toFixed(2)}, tip reach ${info.reach.toFixed(2)}, tip top ${info.top.toFixed(2)}`);
	k.clip(name, o, keys);
}

// ---------- poses ----------
const footRest = (s) => { const g = LEGS[+s[0]]; return s[1] === "L" ? g.tip : mir(g.tip); };
const READY = {
	body: [0, 0, 0, 0, 0, 0], bl: [0.84, 46, 6], bw: [A0, 0, 0], cl: [0.78, -13, 44], cw: [0, 0, 0], pin: [0],
	"r:eyeL": [0, 0, 0], "r:eyeR": [0, 0, 0], "r:antL1": [0, 0, 0], "r:antR1": [0, 0, 0],
};
for (const s of FEET) READY[`f${s}`] = footRest(s);
const F = (n) => n / 60;

// walk: sideways scuttle toward +x. Two alternating leg sets with a small delay from front to back.
{
	const D = 0.66, STRIDE = 0.46, STANCE = 0.58;
	bake("walk", { duration: D, desc: "Sideways scuttle with alternating leg sets; claws bob, antennae trail",
		osc: [{ bone: "antL2", ch: "rot.x", amp: 8, freq: 2, phase: 0.1 }, { bone: "antR2", ch: "rot.x", amp: 8, freq: 2, phase: 0.45 }] }, (t) => {
		const p = t / D, w = 2 * Math.PI * p;
		const c = { ...READY };
		c.body = [1.5 * Math.sin(2 * w + 1), 2 * Math.sin(w), 3 * Math.sin(w + 0.6), 0, -0.03 + 0.028 * Math.cos(2 * w), 0];
		for (const s of FEET) {
			const i = +s[0], left = s[1] === "L";
			const setA = (i % 2 === 0) === left;
			const q = (((p + (setA ? 0 : 0.5) + i * 0.07) % 1) + 1) % 1;
			const r = footRest(s);
			let x, y = 0;
			if (q < STANCE) x = STRIDE * (0.5 - q / STANCE);
			else {
				const u = (q - STANCE) / (1 - STANCE), e = u * u * (3 - 2 * u);
				x = STRIDE * (e - 0.5);
				y = 0.24 * Math.sin(Math.PI * u) ** 0.9;
			}
			c[`f${s}`] = [r[0] + x, y, r[2]];
		}
		c.bl = [0.84, 46 + 5 * Math.sin(2 * w - 0.9), 6];
		c.bw = [A0 + 7 * Math.sin(2 * w - 1.6), 0, 0];
		c.cl = [0.78, -13 + 5 * Math.sin(2 * w - 0.7), 44];
		c.cw = [0, 0, 5 * Math.sin(2 * w - 1.4)];
		c.pin = [9 + 9 * Math.sin(w - 0.5)];
		c["r:eyeL"] = [0, 0, 7 * Math.sin(2 * w)];
		c["r:eyeR"] = [0, 0, 7 * Math.sin(2 * w + 1.2)];
		return c;
	});
}

// guard: dip, crusher claw raised in front of the face, brace, a blow lands on it, hold, return
{
	const UP = { body: [-5, 0, 2, -0.06, -0.15, -0.05], cl: [0.7, 10, 122], cw: [0, 0, 62], pin: [0], bl: [0.72, 96, -18], bw: [128, -8, 0], "r:eyeL": [-30, 0, 0], "r:eyeR": [-30, 0, 0] };
	const keys = [
		{ t: 0, ...READY },
		{ t: F(7), ease: "out", body: [3, 0, -2, 0.03, -0.06, 0], cl: [0.7, -24, 36], cw: [0, 0, -12], pin: [18], bl: [0.84, 40, 6], bw: [52, 0, 0], "r:eyeL": [0, 0, 0], "r:eyeR": [0, 0, 0] },
		{ t: F(15), ease: "in", ...UP, body: [-7, 0, 3, -0.07, -0.2, -0.06], cl: [0.7, 16, 126], cw: [0, 0, 70] },
		{ t: F(24), ease: "inout", ...UP },
		{ t: F(44), ease: "linear", ...UP, body: [-5, 0, 2, -0.06, -0.16, -0.05] },
		// a blow lands on the claw
		{ t: F(46), ease: "out", ...UP, body: [-9, 0, 6, -0.17, -0.2, -0.1], cl: [0.58, 12, 126], cw: [-8, 0, 68], bl: [0.72, 104, -18], bw: [138, -8, 0] },
		{ t: F(60), ease: "inout", ...UP },
		{ t: F(78), ease: "linear", ...UP, body: [-5, 0, 2, -0.06, -0.14, -0.05] },
		// return
		{ t: F(98), ease: "inout", ...READY, body: [1, 0, 0, 0, -0.03, 0], cl: [0.78, -18, 42], cw: [0, 0, -6] },
		{ t: F(110), ease: "inout", ...READY },
	];
	const fn = sampler(keys);
	// bracing tremble while the claw is up
	const tremble = (t) => {
		const c = fn(t), f = t * 60;
		if (f > 24 && f < 78) c.body = c.body.map((v, i) => v + (i === 4 ? 0.006 * Math.sin(f * 2.4) : i === 2 ? 0.5 * Math.sin(f * 1.9) : 0));
		return c;
	};
	bake("guard", { duration: F(110), loop: false, desc: "Raises the crusher claw as a shield, braces, takes a blow, returns",
		hitstops: [{ t: F(44), dur: F(4), shake: 2, flash: 1 }],
		bursts: [{ t: F(44), bone: "claw", pos: C(0.5, 0.05, 0.32), n: 10, dir: [0.3, 0.5, 1], speed: 2.6, spread: 0.8, gravity: 8, life: 0.3, size: 0.13, material: "spark", seed: 4 }] }, tremble);
}

// attack: long wind-up, two-frame overhead strike to +x, long hit stop, blade stuck, slow recovery
{
	const WIND = { body: [-4, -6, 20, -0.28, -0.14, 0], bl: [0.84, 112, 0], bw: [146, 0, 0], cl: [0.82, 8, 98], cw: [0, 0, 22], pin: [0], "r:eyeL": [0, 0, -20], "r:eyeR": [0, 0, -20], "r:antL1": [0, 0, -12], "r:antR1": [0, 0, -12] };
	const HIT = { body: [4, 6, -13, 0.02, -0.22, 0.02], bl: [0.5, 45, 8], bw: [-38, 4, 0], cl: [0.8, 2, 30], cw: [0, 0, -22], pin: [24], "r:eyeL": [10, 0, -22], "r:eyeR": [10, 0, -22], "r:antL1": [10, 0, -14], "r:antR1": [10, 0, -14] };
	const keys = [
		{ t: 0, ...READY },
		{ t: F(10), ease: "inout", body: [2, 2, -4, 0.06, -0.05, 0], bl: [0.84, 38, 6], bw: [48, 0, 0], cl: [0.78, -16, 44], cw: [0, 0, -5] },
		{ t: F(52), ease: "inout", ...WIND },
		{ t: F(70), ease: "linear", ...WIND, body: [-5, -7, 23, -0.31, -0.16, 0], bl: [0.84, 116, 0], bw: [154, 0, 0] },
		{ t: F(72), ease: "in3", ...HIT },
		{ t: F(80), ease: "out3", ...HIT, body: [5, 6, -15, 0.03, -0.27, 0.02], bw: [-36, 4, 0], cl: [0.8, -4, 30], cw: [0, 0, -28] },
		{ t: F(92), ease: "inout", ...HIT, body: [4, 6, -12, 0.02, -0.2, 0.02] },
		{ t: F(110), ease: "inout", ...HIT },
		// pulls the blade out of the ground
		{ t: F(120), ease: "in", ...HIT, body: [3, 5, -15, 0.06, -0.24, 0.02], bw: [-39, 4, 0] },
		{ t: F(128), ease: "out3", body: [0, 0, 5, -0.08, -0.04, 0], bl: [0.7, 40, 6], bw: [18, 0, 0], cl: [0.78, -20, 42], cw: [0, 0, -10], pin: [8], "r:eyeL": [0, 0, 0], "r:eyeR": [0, 0, 0], "r:antL1": [0, 0, 0], "r:antR1": [0, 0, 0] },
		{ t: F(160), ease: "inout", ...READY },
	];
	const fn = sampler(keys);
	const tense = (t) => {
		const c = fn(t), f = t * 60;
		if (f > 52 && f < 70) c.bw = [c.bw[0] + 1.2 * Math.sin(f * 2.6), c.bw[1], c.bw[2]];
		return c;
	};
	const HS = 12;
	bake("attack", { duration: F(160), loop: false, fx: [slashArc(fn, 70, 72, 0.3, 3)], desc: "Heavy overhead strike with the bladed claw: long wind-up, two-frame strike, long hit stop, slow recovery",
		hitstops: [{ t: F(72), dur: F(HS), shake: 3, flash: 1 }],
		bursts: [
			{ t: F(72), bone: "blade", pos: B(1.1, -0.05), n: 12, dir: [0.4, 1, 0.3], speed: 3.2, spread: 0.7, gravity: 9, life: 0.4, size: 0.14, material: "spark", seed: 3 },
			{ t: F(72 + HS), bone: "blade", pos: B(1.0, -0.1), n: 18, dir: [0, 0.6, 0.2], speed: 1.8, spread: 0.95, gravity: 0.8, life: 0.7, size: 0.34, material: "dust", seed: 11, drag: 3.5 },
			{ t: F(72 + HS), bone: "blade", pos: B(1.0, -0.1), n: 8, dir: [0.1, 1, 0.2], speed: 3.4, spread: 0.6, gravity: 9, life: 0.6, size: 0.12, material: "rock", seed: 7 },
			{ t: F(122 + HS), bone: "blade", pos: B(1.1, -0.05), n: 6, dir: [-0.3, 1, 0.2], speed: 1.4, spread: 0.8, gravity: 2, life: 0.4, size: 0.2, material: "dust", seed: 21, drag: 3 },
		] }, tense);
}

export default k.asset;
