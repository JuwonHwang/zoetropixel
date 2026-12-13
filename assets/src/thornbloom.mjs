// Thornbloom: a carnivorous bloom. Bark bulb with roots, a striped stem on a four-bone chain, a toothed pod head
// in a ring of six petals, three leaves on springs, a thorned whip vine and a curled tendril.
import { createKit, r } from "../../src/engine/kit.mjs";

const k = createKit("thornbloom", {
	desc: "Carnivorous bloom: bark bulb with roots, bending striped stem, toothed pod head ringed by spotted petals, whip vine with a thorn club",
	size: 4.0, pivot: [0.5, 0.9], style: { angle: 300, elev: 12 },
});

// ---------- math helpers: rotations as [x, y, z] degrees for the engine's RX * RY * RZ order ----------
const RAD = Math.PI / 180;
const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((c) => c / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const mid = (a, b, off = [0, 0, 0]) => [(a[0] + b[0]) / 2 + off[0], (a[1] + b[1]) / 2 + off[1], (a[2] + b[2]) / 2 + off[2]];
const euler = (M) => [Math.atan2(-M[1][2], M[2][2]) / RAD, Math.asin(Math.max(-1, Math.min(1, M[0][2]))) / RAD, Math.atan2(-M[0][1], M[0][0]) / RAD];
// rotation that takes local +y to d and local +z as close to n as possible
const frame = (d, n) => {
	const y = norm(d);
	let z = add(n, y, -dot(n, y));
	if (Math.hypot(...z) < 1e-4) z = [1, 0, 0];
	z = norm(z);
	const x = cross(y, z);
	return euler([[x[0], y[0], z[0]], [x[1], y[1], z[1]], [x[2], y[2], z[2]]]);
};
const aim = (d) => frame(d, Math.abs(norm(d)[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]);
const axisAngle = (ax, deg) => {
	const [x, y, z] = norm(ax), c = Math.cos(deg * RAD), s = Math.sin(deg * RAD), t = 1 - c;
	return euler([[t * x * x + c, t * x * y - s * z, t * x * z + s * y], [t * x * y + s * z, t * y * y + c, t * y * z - s * x], [t * x * z - s * y, t * y * z + s * x, t * z * z + c]]);
};
// point p turned about the x axis through h by deg (positive tips +y toward +z)
const hinge = (p, h, deg) => {
	const c = Math.cos(deg * RAD), s = Math.sin(deg * RAD), y = p[1] - h[1], z = p[2] - h[2];
	return [p[0], h[1] + y * c - z * s, h[2] + y * s + z * c];
};

// ---------- materials ----------
k.mat("bark", "wood", "#7a5236", { shadow_hue: 300 });
k.mat("stem", "matte", "#4c8f3c", { shadow_hue: 200 });
k.mat("stemDark", "matte", "#2f6b3d", { shadow_hue: 220 });
k.mat("vine", "wood", "#9a6238", { shadow_hue: 320 });
k.mat("leaf", "cloth", "#8fd043", { shadow_hue: 170, light_hue: 95 });
k.mat("petal", "cloth", "#e8503a", { shadow_hue: 340, light_hue: 50 });
k.mat("spot", "flat", "#ffd65a");
k.mat("pod", "chitin", "#6a2f7c", { shadow_hue: 280 });
k.mat("mouth", "skin", "#f27f92", { shadow_hue: 340 });
k.mat("tooth", "matte", "#f3ead0", { shadow_hue: 300 });
k.mat("tongue", "liquid", "#c8365f");
k.mat("lash", "energy", "#d9ff7a", { emission: 1, ramp: ["#5fae2f", "#a6e04a", "#d9ff7a", "#f1ffb8", "#ffffff"], base: 2 });
k.mat("dust", "matte", "#b79d77");
k.mat("pollen", "energy", "#ffe27a", { emission: 0.6, ramp: ["#e0a030", "#ffc94a", "#ffe27a", "#fff0b0", "#fff8dc"], base: 2 });

k.group("stem", 0.06);
k.group("bulb", 0.08);
k.group("vineR", 0.05);
k.group("vineL", 0.05);
k.group("calyx", 0.05);

// ---------- skeleton ----------
const P = [[0, 0.66, -0.05], [0, 1.12, -0.35], [0, 1.58, -0.45], [0, 2.0, -0.3], [0, 2.2, -0.02]];
const H = [0, 2.24, 0.12]; // jaw hinge and petal ring center
k.bone("root", [0, 0, 0]);
k.bone("bulb", [0, 0, 0], { parent: "root" });
for (let i = 0; i < 4; i++) k.bone(`stem${i + 1}`, P[i], { parent: i ? `stem${i}` : "bulb", tip: P[i + 1] });
k.bone("head", P[4], { parent: "stem4", lod: [[16, 1.2], [32, 1.1], [64, 1.0]] });
k.bone("jawTop", H, { parent: "head" });
k.bone("jawBot", H, { parent: "head" });
const TG = [[0, 2.19, 0.24], [0, 2.3, 0.52], [0, 2.17, 0.78]].map((p) => hinge(p, H, 12));
k.bone("tongue", TG[0], { parent: "jawBot", tip: TG[2] });
const PET = [0, 1, 2, 3, 4, 5].map((i) => {
	const th = (90 + i * 60) * RAD, rad = [Math.cos(th), Math.sin(th), 0];
	const base = [H[0] + rad[0] * 0.2, H[1] + rad[1] * 0.2, H[2] - 0.06];
	const d = norm([rad[0] * Math.cos(32 * RAD), rad[1] * Math.cos(32 * RAD), -Math.sin(32 * RAD)]);
	return { name: `petal${i + 1}`, base, d, tan: [-rad[1], rad[0], 0] };
});
for (const p of PET) k.bone(p.name, p.base, { parent: "head" });
const LEAF = [
	{ name: "leafA", parent: "stem1", at: [-0.05, 1.08, -0.34], d: norm([-0.55, 0.45, -0.8]), len: 0.85, w: 1 },
	{ name: "leafB", parent: "stem2", at: [0.05, 1.52, -0.45], d: norm([0.5, 0.42, 0.75]), len: 0.8, w: 0.95 },
	{ name: "leafC", parent: "stem3", at: [-0.03, 1.82, -0.38], d: norm([-0.3, 0.55, -0.8]), len: 0.6, w: 0.8 },
];
for (const l of LEAF) k.bone(l.name, l.at, { parent: l.parent, tip: add(l.at, l.d, l.len) });
const VR = [[-0.42, 0.5, 0.1], [-0.85, 0.8, -0.1], [-1.12, 1.1, -0.26], [-1.25, 1.42, -0.34], [-1.22, 1.7, -0.26]];
for (let i = 0; i < 4; i++) k.bone(`vR${i + 1}`, VR[i], { parent: i ? `vR${i}` : "bulb", tip: VR[i + 1] });
const VL = [[0.42, 0.5, 0.15], [0.76, 0.8, 0.35], [0.92, 1.12, 0.5], [0.86, 1.4, 0.66]];
for (let i = 0; i < 3; i++) k.bone(`vL${i + 1}`, VL[i], { parent: i ? `vL${i}` : "bulb", tip: VL[i + 1] });

for (const l of LEAF) k.spring(l.name, { stiffness: 55, damping: 5, gravity: 2, limit: 40 });
k.spring("vL2", { stiffness: 60, damping: 6, limit: 40 }).spring("vL3", { stiffness: 45, damping: 5, limit: 55 });
k.spring("tongue", { stiffness: 80, damping: 6, gravity: 3, limit: 40 });

// ---------- shapes ----------
// bulb, roots, sepals
k.shape("bulb", "bark", k.lathe([[0, 0.0], [0.46, 0.0], [0.64, 0.22], [0.56, 0.5], [0.3, 0.72], [0.14, 0.8], [0, 0.8]], { smooth: 3 }), { group: "bulb", pattern: { type: "ridges", size: 0.2, amp: 0.025, axis: [1, 0, 0] } });
k.shape("bulb", "bark", k.bez([0.0, 0.16, 0.42], [0.05, 0.3, 0.85], [0.12, 0.02, 1.12], 0.15, 0.035), { group: "bulb", repeat: { type: "radial", n: 5, axis: "y", center: [0, 0, 0] }, min_px: 1 });
const SEP = [[0, 0], [0.14, 0.1], [0.19, 0.3], [0.09, 0.5], [0, 0.62], [-0.09, 0.5], [-0.19, 0.3], [-0.14, 0.1]];
k.shape("bulb", "leaf", k.extrude(SEP, 0.03, { bevel: 0.08, smooth: 2 }), { pos: [0, 0.8, 0.14], rot: frame([0, -0.3, 1], [0, 1, 0.3]), group: "sepal", repeat: { type: "radial", n: 5, axis: "y", center: [0, 0, 0], angle: 360 } });
// stem: one tube per bone, striped
const BOW = [[0, 0, -0.04], [0, 0, -0.06], [0, 0.04, -0.06], [0, 0.07, -0.02]];
const SR = [0.15, 0.135, 0.125, 0.115, 0.11];
for (let i = 0; i < 4; i++) {
	k.shape(`stem${i + 1}`, "stem", k.bez(P[i], mid(P[i], P[i + 1], BOW[i]), P[i + 1], SR[i], SR[i + 1]), { group: "stem", region: { material: "stemDark", type: "stripes", size: 0.17, axis: [0, 1, 0], threshold: 0.4 } });
}
const thorn = (bone, at, d, h = 0.2, rr = 0.05, extra = {}) => k.shape(bone, "tooth", k.cone(h, rr, 0.004, 0.004), { pos: add(at, norm(d), h / 2), rot: aim(d), group: `thorn_${bone}`, min_px: 1, ...extra });
thorn("stem1", [0.1, 0.9, -0.2], [1, 0.35, 0.1]);
thorn("stem2", [-0.1, 1.34, -0.42], [-1, 0.3, -0.2]);
thorn("stem2", [0, 1.46, -0.56], [0, 0.3, -1]);
thorn("stem3", [0.09, 1.8, -0.4], [1, 0.3, -0.3]);
// leaves on springs
const LEAFP = [[0, 0], [0.13, 0.08], [0.27, 0.32], [0.2, 0.62], [0, 1], [-0.2, 0.62], [-0.27, 0.32], [-0.13, 0.08]];
for (const l of LEAF) {
	const pts = LEAFP.map(([x, y]) => [x * l.w, y * l.len]);
	k.shape(l.name, "leaf", k.extrude(pts, 0.028, { bevel: 0.09, smooth: 2 }), { pos: l.at, rot: frame(l.d, [0, 1, 0]), group: l.name, bend: l.d[0] > 0 ? 0 : 0, region: { material: "stem", type: "stripes", size: 1, offset: 0.022, axis: [1, 0, 0], threshold: 0.044 }, min_px: 1 });
}
// head: calyx, two jaws cut flat at the mouth plane (rest pose: open), teeth, tongue
const TOP = -16, BOT = 12;
k.shape("head", "stem", k.sphere(0.25), { pos: H, group: "calyx" });
k.shape("head", "stem", k.cap(P[4], H, 0.12, 0.2), { group: "calyx" });
const jaw = (bone, ang, c, rad, keepUp, reg) => {
	const boxC = [c[0], c[1] + (keepUp ? 0.6 : -0.6), c[2]];
	k.shape(bone, "pod", k.ell(...rad), { pos: hinge(c, H, ang), rot: [ang, 0, 0], group: bone, region: { material: "mouth", type: reg, axis: [0, 1, 0], offset: keepUp ? 0.035 : -0.035 } });
	k.shape(bone, "pod", k.box(0.8, 0.6, 0.8), { pos: hinge(boxC, H, ang), rot: [ang, 0, 0], group: bone, op: "int" });
};
const CT = [0, 2.24, 0.52], RT = [0.34, 0.3, 0.44], CB = [0, 2.24, 0.48], RB = [0.3, 0.23, 0.39];
jaw("jawTop", TOP, CT, RT, true, "below");
jaw("jawBot", BOT, CB, RB, false, "above");
const tooth = (bone, ang, c, rad, phi, up, h) => {
	for (const sx of phi === 0 ? [1] : [1, -1]) {
		const p = [c[0] + rad[0] * Math.sin(phi * RAD) * sx * 0.95, c[1] + (up ? h * 0.42 : -h * 0.42), c[2] + rad[2] * Math.cos(phi * RAD) * 0.95];
		k.shape(bone, "tooth", k.cone(h, up ? 0.05 : 0.004, up ? 0.004 : 0.05, 0.004), { pos: hinge(p, H, ang), rot: [ang, 0, 0], group: `teeth_${bone}`, min_px: 1, priority: 1 });
	}
};
for (const [phi, h] of [[0, 0.22], [40, 0.19], [76, 0.16]]) tooth("jawTop", TOP, CT, RT, phi, false, h);
for (const [phi, h] of [[20, 0.17], [58, 0.15]]) tooth("jawBot", BOT, CB, RB, phi, true, h);
k.shape("tongue", "tongue", k.bez(TG[0], TG[1], TG[2], 0.075, 0.035), { group: "tongue", lod: [40, 1e9] });
k.shape("jawTop", "petal", k.sphere(0.055), { pos: hinge([0.14, 2.48, 0.44], H, TOP), group: "wart", mirror: true, lod: [56, 1e9] });
k.shape("jawTop", "petal", k.sphere(0.065), { pos: hinge([0, 2.5, 0.64], H, TOP), group: "wart", lod: [56, 1e9] });
// petals: one bone each so the flower can close and open
const PETP = [[0, 0], [0.13, 0.1], [0.2, 0.3], [0.15, 0.5], [0, 0.66], [-0.15, 0.5], [-0.2, 0.3], [-0.13, 0.1]];
for (const p of PET) {
	k.shape(p.name, "petal", k.extrude(PETP, 0.03, { bevel: 0.1, smooth: 2 }), { pos: p.base, rot: frame(p.d, [0, 0, 1]), group: p.name, region: { material: "spot", type: "spots", size: 0.16, threshold: 0.3 } });
}
// whip vine (near side) with a thorn club
const VRR = [0.105, 0.09, 0.075, 0.06, 0.05];
for (let i = 0; i < 4; i++) k.shape(`vR${i + 1}`, "vine", k.bez(VR[i], mid(VR[i], VR[i + 1], [i < 2 ? -0.04 : 0, 0, i > 1 ? -0.03 : 0]), VR[i + 1], VRR[i], VRR[i + 1]), { group: "vineR", min_px: 1.2 });
const TIPD = norm([VR[4][0] - VR[3][0], VR[4][1] - VR[3][1], VR[4][2] - VR[3][2]]);
const CLUB = add(VR[4], TIPD, 0.1);
k.shape("vR4", "pod", k.ell(0.13, 0.17, 0.13), { pos: CLUB, rot: aim(TIPD), group: "club" });
thorn("vR4", add(CLUB, TIPD, 0.12), TIPD, 0.22, 0.06, { group: "clubthorn", priority: 1 });
for (const s of [[1, 0, 0], [-1, 0, 0], [0, 0.6, -0.8], [0, -0.6, 0.8]]) thorn("vR4", add(CLUB, norm(s), 0.09), add(s, TIPD, 0.5), 0.17, 0.045, { group: "clubthorn" });
thorn("vR2", [-1.04, 0.94, -0.2], [-1, -0.3, -0.3], 0.15, 0.04);
thorn("vR3", [-1.24, 1.26, -0.32], [-1, -0.2, -0.5], 0.14, 0.035);
// tendril (far side), curled tip
const VLR = [0.095, 0.075, 0.055, 0.035];
for (let i = 0; i < 3; i++) k.shape(`vL${i + 1}`, "vine", k.bez(VL[i], mid(VL[i], VL[i + 1], [0.05, 0, 0]), VL[i + 1], VLR[i], VLR[i + 1]), { group: "vineL", min_px: 1.2 });
k.shape("vL3", "vine", k.bez(VL[3], [0.78, 1.58, 0.76], [0.64, 1.4, 0.76], 0.035, 0.022), { group: "vineL", min_px: 1.2 });
k.shape("vL3", "vine", k.bez([0.64, 1.4, 0.76], [0.58, 1.27, 0.76], [0.72, 1.28, 0.74], 0.022, 0.012), { group: "vineL", min_px: 1 });

// ---------- animation ----------
const sc = (s, y = s, z = s) => ({ scale: [s, y, z] });
// petals folded toward the front by deg (positive closes the flower), optionally per petal
const fold = (deg, per = () => 0) => Object.fromEntries(PET.map((p, i) => [p.name, { rot: axisAngle(p.tan, -(deg + per(i))) }]));
const jaws = (open) => ({ jawTop: r(-open * 0.55, 0, 0), jawBot: r(open * 0.45, 0, 0) });

k.clip("idle", {
	duration: 3.0, desc: "Stem sways with the leaves trailing; petals breathe; the head looks around; the whip vine weaves",
	osc: [
		{ bone: "bulb", ch: "stretch", amp: 0.025, freq: 1 },
		{ bone: "stem1", ch: "rot.z", amp: 4, freq: 1 }, { bone: "stem2", ch: "rot.z", amp: 5, freq: 1, phase: -0.1 }, { bone: "stem3", ch: "rot.z", amp: 5, freq: 1, phase: -0.2 }, { bone: "stem4", ch: "rot.z", amp: 4, freq: 1, phase: -0.3 },
		{ bone: "stem1", ch: "rot.x", amp: 3, freq: 2, phase: 0.1 }, { bone: "stem3", ch: "rot.x", amp: 4, freq: 2, phase: -0.1 },
		{ bone: "head", ch: "rot.z", amp: 5, freq: 1, phase: -0.42 },
		{ bone: "jawTop", ch: "rot.x", amp: 5, freq: 2, phase: 0.2 }, { bone: "jawBot", ch: "rot.x", amp: -5, freq: 2, phase: 0.25 },
		{ bone: "vR1", ch: "rot.x", amp: 6, freq: 1, phase: 0.3 }, { bone: "vR2", ch: "rot.x", amp: 9, freq: 1, phase: 0.15 }, { bone: "vR3", ch: "rot.x", amp: 12, freq: 1, phase: 0.0 }, { bone: "vR4", ch: "rot.x", amp: 16, freq: 1, phase: -0.15 },
		{ bone: "vR1", ch: "rot.z", amp: 4, freq: 2, phase: 0.1 }, { bone: "vR3", ch: "rot.z", amp: 6, freq: 2, phase: -0.1 },
		{ bone: "vL1", ch: "rot.z", amp: 5, freq: 1, phase: 0.5 }, { bone: "vL2", ch: "rot.x", amp: 7, freq: 1, phase: 0.3 },
		{ bone: "leafA", ch: "rot.z", amp: 5, freq: 1, phase: 0.6 }, { bone: "leafB", ch: "rot.z", amp: 5, freq: 1, phase: 0.2 }, { bone: "leafC", ch: "rot.x", amp: 5, freq: 2, phase: 0.4 },
	],
	bursts: [{ t: 0, bone: "head", pos: [0, 2.24, 0.5], n: 6, dir: [0, 1, 0.3], speed: 0.35, spread: 0.8, gravity: 0.3, life: 1.2, size: 0.06, material: "pollen", seed: 3, span: 3.0, drag: 1 }],
}, [
	k.key(0, { head: r(0, 0, 0), ...fold(0) }),
	k.key(0.7, { head: r(4, 22, 0) }, { ease: "inout" }),
	k.key(1.3, { head: r(2, 20, 0) }, { ease: "inout" }),
	k.key(1.5, { ...fold(14) }, { ease: "inout" }),
	k.key(2.0, { head: r(-4, -16, 0) }, { ease: "inout" }),
	k.key(2.6, { head: r(-2, -12, 0) }, { ease: "inout" }),
]);


// grow: a bud on the ground swells and pops into the bulb, the stem uncurls segment by segment with overshoot,
// the leaves pop out one after another, the vines sprout, the petals open last and the jaws gape, then it settles
{
	const hid = sc(0.05), CLOSED = -29;
	const seq = (bone, t0, d, curl) => [
		k.key(0, { [bone]: { ...hid, rot: [curl, 0, 0] } }),
		k.key(t0, { [bone]: { ...hid, rot: [curl, 0, 0] } }),
		k.key(t0 + d, { [bone]: { scale: [0.95, 1.28, 0.95], rot: [curl * 0.35, 0, 0] } }, { ease: "out3" }),
		k.key(t0 + d * 2, { [bone]: { scale: [1.04, 0.96, 1.04], rot: [-curl * 0.14, 0, 0] } }, { ease: "inout" }),
		k.key(t0 + d * 3.2, { [bone]: { scale: [1, 1, 1], rot: [0, 0, 0] } }, { ease: "inout" }),
	];
	const pop = (bone, t0) => [k.key(0, { [bone]: hid }), k.key(t0, { [bone]: hid }), k.key(t0 + 0.4, { [bone]: sc(1) }, { ease: "elastic" })];
	const petals = PET.flatMap((p, i) => {
		const t0 = 1.62 + i * 0.045, one = (deg) => ({ [p.name]: { rot: axisAngle(p.tan, -deg) } });
		return [k.key(0, one(98)), k.key(t0, one(98)), k.key(t0 + 0.2, one(-16), { ease: "out3" }), k.key(t0 + 0.38, one(5), { ease: "inout" }), k.key(t0 + 0.55, one(0), { ease: "inout" })];
	});
	k.clip("grow", {
		duration: 2.7, loop: false, desc: "Sprouts from a bud on the ground: bulb pops, stem uncurls with overshoot, leaves pop out in sequence, vines sprout, the flower opens last and gapes, then settles",
		bursts: [
			{ t: 0.4, pos: [0, 0.05, 0], n: 14, dir: [0, 1, 0], speed: 2.2, spread: 0.85, gravity: 7, life: 0.5, size: 0.1, material: "dust", seed: 5, drag: 1 },
			{ t: 1.9, bone: "head", pos: [0, 2.24, 0.45], n: 14, dir: [0, 0.4, 1], speed: 1.4, spread: 0.9, gravity: 1, life: 0.7, size: 0.07, material: "pollen", seed: 8, drag: 2 },
		],
	}, [
		k.key(0, { bulb: sc(0.2), head: { rot: [30, 0, 0], scale: [0.8, 0.8, 0.8] }, ...jaws(CLOSED) }),
		k.key(0.12, { bulb: sc(0.3, 0.2, 0.3) }),
		k.key(0.24, { bulb: sc(0.24, 0.36, 0.24) }),
		k.key(0.38, { bulb: sc(0.46, 0.26, 0.46) }),
		k.key(0.52, { bulb: sc(0.96, 1.16, 0.96) }, { ease: "out3" }),
		k.key(0.66, { bulb: sc(1.06, 0.94, 1.06) }),
		k.key(0.82, { bulb: sc(1, 1, 1) }),
		...seq("stem1", 0.4, 0.14, 35), ...seq("stem2", 0.52, 0.14, 75), ...seq("stem3", 0.64, 0.14, 85), ...seq("stem4", 0.76, 0.14, 70),
		...pop("leafA", 0.84), ...pop("leafB", 1.0), ...pop("leafC", 1.16),
		...seq("vR1", 1.0, 0.1, -30), ...seq("vR2", 1.1, 0.1, -60), ...seq("vR3", 1.2, 0.1, -70), ...seq("vR4", 1.3, 0.1, -70),
		...seq("vL1", 1.1, 0.1, -30), ...seq("vL2", 1.2, 0.1, -50), ...seq("vL3", 1.3, 0.1, -60),
		k.key(1.2, { head: { rot: [30, 0, 0], scale: [0.8, 0.8, 0.8] } }),
		k.key(1.6, { head: { rot: [8, 0, 0], scale: [1, 1, 1] } }, { ease: "inout" }),
		...petals,
		k.key(1.82, { ...jaws(CLOSED) }),
		k.key(2.02, { ...jaws(42), head: { rot: [-16, 0, 0], scale: [1.08, 1.08, 1.08] } }, { ease: "back" }),
		k.key(2.3, { ...jaws(36), head: { rot: [-13, 0, 0], scale: [1.05, 1.05, 1.05] } }),
		k.key(2.7, { ...jaws(0), head: { rot: [0, 0, 0], scale: [1, 1, 1] } }, { ease: "inout" }),
	]);
}

// whip: the vine coils back while the head rears and gapes, lashes forward segment after segment with a trail
// and smear, snaps at full extension (hit stop, flash), the jaws snap shut in the lunge, then recoil and return
{
	const TIP = add(CLUB, TIPD, 0.34);
	const body = (lean, turn, st, open, pf) => ({ bulb: { rot: [lean * 0.4, turn, 0], stretch: st }, stem1: r(lean * 0.5, turn * 0.4, 0), stem2: r(lean * 0.9, 0, 0), stem3: r(lean * 0.8, 0, 0), stem4: r(lean * 0.5, 0, 0), head: r(lean, turn * 0.8, 0), ...jaws(open), ...fold(pf) });
	const vine = (a, b, c, d, z = 0) => ({ vR1: { rot: [a, 0, z], stretch: 1 }, vR2: { rot: [b, 0, 0], stretch: 1 }, vR3: { rot: [c, 0, 0], stretch: 1 }, vR4: { rot: [d, 0, 0], stretch: 1 } });
	k.clip("whip", {
		duration: 1.5, loop: false, desc: "Vine coils back, lashes forward in an arc with a trail, snaps at full extension with a hit stop while the jaws snap shut, recoils and returns",
		hitstops: [{ t: 0.63, dur: 0.09, shake: 2, flash: 1 }],
		smears: [{ bone: "vR1", from: 0.53, to: 0.625, span: 0.03, samples: 3 }],
		bursts: [
			// arc of the lash drawn with particles left along the tip's path (the engine trail leaves a ball at its old end)
			{ t: 0.535, bone: "vR4", pos: TIP, n: 46, dir: [0, 1, 0], speed: 0.15, spread: 1, life: 0.17, size: 0.2, material: "lash", seed: 12, span: 0.095 },
			{ t: 0.63, bone: "vR4", pos: TIP, n: 12, dir: [0, 0.5, 1], speed: 2.6, spread: 0.75, gravity: 6, life: 0.35, size: 0.1, material: "lash", seed: 2, drag: 1.5 },
			{ t: 0.63, bone: "vR4", pos: TIP, n: 6, dir: [0, 1, 0.2], speed: 1.6, spread: 0.8, gravity: 5, life: 0.5, size: 0.09, material: "dust", seed: 6 },
		],
	}, [
		k.key(0, { ...body(0, 0, 1, 0, 0), ...vine(0, 0, 0, 0) }),
		k.key(0.38, { ...body(9, -10, 0.94, -22, 20), ...vine(-20, -46, -58, -70, -6) }, { ease: "inout" }),
		k.key(0.5, { ...body(11, -12, 0.93, -26, 24), ...vine(-23, -50, -62, -74, -7) }, { ease: "linear" }),
		k.key(0.58, { vR1: { rot: [84, 0, -24], stretch: 1 } }, { ease: "in3" }),
		k.key(0.6, { vR2: { rot: [8, 0, -14], stretch: 1.12 }, ...body(-13, 8, 1.06, 44, -18) }, { ease: "in3" }),
		k.key(0.62, { vR3: { rot: [2, 0, -8], stretch: 1.15 } }, { ease: "in3" }),
		k.key(0.63, { vR4: { rot: [-4, 0, 0], stretch: 1.12 } }, { ease: "in3" }),
		k.key(0.74, { ...body(-10, 6, 1.03, 40, -14) }, { ease: "out" }),
		k.key(0.82, { ...vine(44, -24, -30, -36), ...body(3, 3, 1.0, -29, 12) }, { ease: "out3" }),
		k.key(1.12, { ...vine(-9, -7, -5, -9), ...body(-2, -2, 0.99, 8, -4) }, { ease: "inout" }),
		k.key(1.5, { ...vine(0, 0, 0, 0), ...body(0, 0, 1, 0, 0) }, { ease: "inout" }),
	]);
}

export default k.asset;
