// Siege walker "Bulwark": squat hull on reverse-knee legs, arm cannon on its left, tower shield on its right,
// one sensor eye in a visor slot, whip antenna, exhaust stacks.
import { createKit, r, m, rm } from "../../src/engine/kit.mjs";

const k = createKit("mech", { desc: "Squat bipedal siege walker with reverse-knee legs, an arm cannon, a hazard-striped tower shield and a single sensor eye", size: 3.5, pivot: [0.37, 0.9], style: { angle: 310, elev: 14 } });

// materials: painted plating (glossy) against worn metal joints and a dark frame
k.mat("paint", "chitin", "#d9d2bc", { shadow_hue: 255 });
k.mat("red", "chitin", "#c2452f", { shadow_hue: 330 });
k.mat("steel", "metal", "#8792a6");
k.mat("frame", "matte", "#3b4052", { shadow_hue: 270 });
k.mat("hazard", "matte", "#f2b52c", { shadow_hue: 25 });
k.mat("black", "matte", "#23242e");
k.mat("visor", "chitin", "#181b28");
k.mat("eye", "energy", "#4fe6ff", { emission: 1 });
k.mat("lamp", "energy", "#ff5a3c", { emission: 0.8 });
k.mat("flash", "energy", "#ffcf5a", { emission: 1 });
k.mat("dust", "flat", "#cdbfa6");
k.mat("steam", "flat", "#e6ebf2");
k.mat("brass", "metal", "#d9a441");

// skeleton
const HIP = [1.0, 0.02], KNEE = [0.66, -0.3], ANK = [0.2, 0.04]; // [y, z] of the leg joints at rest
const LX = 0.46;
k.bone("root", [0, 0, 0]);
k.bone("hips", [0, 1.0, 0], { parent: "root" });
k.bone("hull", [0, 1.18, 0], { parent: "hips" });
for (const [s, x] of [["L", 1], ["R", -1]]) {
	k.bone(`thigh${s}`, [0.42 * x, HIP[0], HIP[1]], { parent: "hips", tip: [0.44 * x, KNEE[0], KNEE[1]] });
	k.bone(`shin${s}`, [0.44 * x, KNEE[0], KNEE[1]], { parent: `thigh${s}`, tip: [LX * x, ANK[0], ANK[1]] });
	k.bone(`foot${s}`, [LX * x, ANK[0], ANK[1]], { parent: `shin${s}` });
}
k.ik("legL", "thighL", "shinL", [0, 0, -1]).ik("legR", "thighR", "shinR", [0, 0, -1]);
k.bone("eye", [0.13, 1.66, 0.62], { parent: "hull", lod: [[16, 1.6], [32, 1.3], [64, 1.0]] });
k.bone("cannon", [0.58, 1.72, 0], { parent: "hull" });
k.bone("barrel", [0.74, 1.62, 0.45], { parent: "cannon" });
// muzzle effects are modeled at 1/10 size inside the bore and scaled up by the clips
k.bone("flash", [0.74, 1.62, 1.29], { parent: "barrel" });
k.bone("charge", [0.74, 1.62, 1.29], { parent: "barrel" });
k.bone("shield", [-0.58, 1.72, 0], { parent: "hull" });
k.bone("antenna", [0.24, 2.04, -0.32], { parent: "hull", tip: [0.28, 2.74, -0.42] });
k.spring("antenna", { stiffness: 55, damping: 3.5, limit: 38 });

// side profile helper: points [z, y] of an outline seen from the side, for an extrude turned to run along x
const side = (pts) => pts.map(([z, y]) => [-z, y]);
const SIDE = [0, 90, 0];

// ---- hull ----
k.shape("hull", "paint", k.extrude(side([[-0.5, 1.36], [-0.56, 1.82], [-0.36, 2.04], [0.18, 2.04], [0.58, 1.8], [0.6, 1.56], [0.34, 1.3], [-0.34, 1.28]]), 0.4, { round: 0.03 }), { rot: SIDE, group: "hull" });
k.shape("hull", "frame", k.box(0.3, 0.09, 0.3, 0.03), { pos: [0, 1.25, 0], group: "belly" });
k.shape("hull", "steel", k.cone(0.1, 0.25, 0.22), { pos: [0, 1.15, 0], group: "ring" });
// visor slot with the sensor eye, brow plate above it
k.shape("hull", "visor", k.box(0.31, 0.085, 0.05, 0.02), { pos: [0, 1.66, 0.575], group: "visor" });
k.shape("hull", "red", k.box(0.36, 0.035, 0.09, 0.015), { pos: [0, 1.79, 0.56], rot: [12, 0, 0], group: "brow" });
k.shape("eye", "eye", k.sphere(0.075), { pos: [0.13, 1.66, 0.62], group: "eye", landmark: [2, 2], landmark_max: 36, priority: 4 });
k.shape("hull", "steel", k.torus(0.09, 0.022), { pos: [0.13, 1.66, 0.625], rot: [90, 0, 0], group: "eyering", lod: [56, 1e9] });
k.shape("hull", "lamp", k.sphere(0.035), { pos: [-0.16, 1.66, 0.625], group: "lens", lod: [64, 1e9], priority: 2 });
// side skirts
k.shape("hull", "frame", k.extrude(side([[-0.42, 1.42], [-0.47, 1.8], [0.16, 1.88], [0.42, 1.62], [0.26, 1.4]]), 0.035, { round: 0.01 }), { pos: [0.42, 0, 0], rot: SIDE, group: "skirt", mirror: true });
k.shape("hull", "steel", k.sphere(0.024), { pos: [0.465, 1.76, -0.34], group: "rivet", mirror: true, lod: [96, 1e9], repeat: { type: "linear", n: 3, step: [0, 0.02, 0.18] } });
// lower glacis grille
k.shape("hull", "frame", k.box(0.3, 0.14, 0.03, 0.02), { pos: [0, 1.43, 0.485], rot: [45, 0, 0], group: "chin" });
k.shape("hull", "black", k.box(0.24, 0.02, 0.03), { pos: [0, 1.49, 0.56], rot: [45, 0, 0], group: "grille", lod: [48, 1e9], repeat: { type: "linear", n: 3, step: [0, -0.06, -0.06] } });
k.shape("hull", "black", k.box(0.4, 0.006, 0.012), { pos: [0, 2.043, -0.16], group: "seam", lod: [96, 1e9] });
// top: hatch, exhaust stacks, antenna
k.shape("hull", "steel", k.cone(0.05, 0.15, 0.13, 0.01), { pos: [-0.08, 2.06, 0.0], group: "hatch" });
k.shape("hull", "frame", k.cone(0.36, 0.065, 0.075, 0.01), { pos: [0.2, 2.12, -0.44], rot: [-14, 0, 0], group: "stack", mirror: true });
k.shape("antenna", "steel", k.cap([0.24, 2.02, -0.32], [0.28, 2.72, -0.42], 0.014, 0.01), { group: "antenna", min_px: 1 });
k.shape("antenna", "lamp", k.sphere(0.04), { pos: [0.28, 2.74, -0.42], group: "antip", lod: [40, 1e9], priority: 2 });

// ---- pelvis and legs ----
k.shape("hips", "frame", k.box(0.27, 0.11, 0.2, 0.03), { pos: [0, 1.02, 0], group: "pelvis" });
k.shape("hips", "steel", k.cone(0.16, 0.13, 0.13, 0.015), { pos: [0.4, HIP[0], HIP[1]], rot: [0, 0, 90], group: "hipjoint", mirror: true });
k.shape("thighL", "frame", k.cap([0.43, HIP[0], HIP[1]], [0.44, KNEE[0], KNEE[1]], 0.09), { group: "strut", mirror: true });
k.shape("thighL", "paint", k.box(0.13, 0.23, 0.17, 0.035), { pos: [0.52, 0.84, -0.13], rot: [43, 0, 0], group: "thighArmor", mirror: true });
k.shape("thighL", "steel", k.cone(0.3, 0.12, 0.12, 0.015), { pos: [0.45, KNEE[0], KNEE[1]], rot: [0, 0, 90], group: "knee", mirror: true });
k.shape("shinL", "frame", k.cap([0.44, KNEE[0], KNEE[1]], [LX, ANK[0], ANK[1]], 0.085), { group: "strut2", mirror: true });
k.shape("shinL", "red", k.box(0.145, 0.23, 0.16, 0.035), { pos: [0.48, 0.4, -0.07], rot: [-36.5, 0, 0], group: "greave", mirror: true });
// piston across the hollow of the knee: sleeve on the thigh, rod on the shin
k.shape("thighL", "frame", k.cap([0.44, 0.98, -0.1], [0.44, 0.72, -0.13], 0.05), { group: "sleeve", mirror: true });
k.shape("shinL", "steel", k.cap([0.44, 0.46, -0.16], [0.44, 0.85, -0.115], 0.026), { group: "rod", mirror: true, min_px: 1 });
k.shape("shinL", "steel", k.sphere(0.1), { pos: [LX, ANK[0], ANK[1]], group: "ankle", mirror: true });
k.shape("footL", "paint", k.box(0.18, 0.07, 0.23, 0.03), { pos: [LX, 0.08, 0.08], group: "foot", mirror: true });
k.shape("footL", "steel", k.box(0.15, 0.05, 0.1, 0.02), { pos: [LX, 0.06, 0.38], group: "toe", mirror: true });
k.shape("footL", "steel", k.box(0.09, 0.045, 0.08, 0.02), { pos: [LX, 0.055, -0.2], group: "heel", mirror: true });

// ---- arm cannon (left, the far side in the default view) ----
k.shape("hull", "steel", k.sphere(0.13), { pos: [0.54, 1.72, 0], group: "shoulderL" });
k.shape("cannon", "red", k.box(0.15, 0.17, 0.3, 0.03), { pos: [0.74, 1.64, 0.02], group: "housing" });
k.shape("cannon", "hazard", k.box(0.156, 0.176, 0.05, 0.01), { pos: [0.74, 1.64, 0.22], group: "band", region: { material: "black", type: "stripes", size: 0.11, axis: [1, 1, 0] } });
k.shape("cannon", "frame", k.cone(0.3, 0.125, 0.125, 0.01), { pos: [0.74, 1.62, 0.46], rot: [90, 0, 0], group: "cradle" });
k.shape("cannon", "frame", k.cone(0.2, 0.11, 0.11, 0.015), { pos: [0.74, 1.45, -0.06], rot: [0, 0, 90], group: "drum" });
k.shape("barrel", "steel", k.lathe([[0, 0], [0.078, 0], [0.078, 0.56], [0.118, 0.58], [0.118, 0.67], [0.085, 0.69], [0.085, 0.73], [0.118, 0.75], [0.118, 0.86], [0, 0.86]]), { pos: [0.74, 1.62, 0.45], rot: [90, 0, 0], group: "barrel" });
k.shape("barrel", "black", k.sphere(0.07), { pos: [0.74, 1.62, 1.3], group: "bore" });
k.shape("flash", "flash", k.cone(0.05, 0.02, 0.0), { pos: [0.74, 1.62, 1.315], rot: [90, 0, 0], group: "flash" });
k.shape("flash", "flash", k.cone(0.036, 0.0, 0.007), { pos: [0.74, 1.638, 1.293], group: "flash", repeat: { type: "radial", n: 4, axis: "z", center: [0.74, 1.62, 1.293] } });
k.shape("charge", "eye", k.sphere(0.014), { pos: [0.74, 1.62, 1.295], group: "charge" });

// ---- tower shield (right, the near side in the default view) ----
k.shape("hull", "steel", k.sphere(0.13), { pos: [-0.54, 1.72, 0], group: "shoulderR" });
k.shape("shield", "frame", k.cap([-0.6, 1.72, 0], [-0.78, 1.5, 0.1], 0.07), { group: "shieldArm" });
k.shape("shield", "red", k.extrude(side([[-0.36, 2.12], [0.3, 2.22], [0.52, 1.9], [0.5, 1.28], [0.22, 0.98], [-0.28, 1.04], [-0.42, 1.5]]), 0.04, { bevel: 0.04 }), { pos: [-0.86, 0, 0], rot: SIDE, group: "plate", region: { material: "paint", type: "below", offset: 1.24 } });
k.shape("shield", "black", k.extrude(side([[-0.34, 1.94], [0.46, 2.0], [0.46, 2.025], [-0.34, 1.965]]), 0.046), { pos: [-0.86, 0, 0], rot: SIDE, group: "seam", lod: [96, 1e9] });
k.shape("shield", "hazard", k.extrude(side([[-0.4, 1.46], [0.5, 1.6], [0.5, 1.8], [-0.4, 1.66]]), 0.05), { pos: [-0.86, 0, 0], rot: SIDE, group: "stripe", region: { material: "black", type: "stripes", size: 0.17, axis: [1, 0.35, 0] } });
k.shape("shield", "steel", k.sphere(0.035), { pos: [-0.9, 2.02, -0.2], group: "bolt", lod: [64, 1e9], repeat: { type: "linear", n: 3, step: [0, 0.03, 0.22] } });

// ---------- animation ----------
// Legs: the engine IK plants the ankles; the same two-bone solve is repeated here only to find how far the shin
// turned, so the foot can be counter-rotated and stay flat on the ground.
const DEG = 180 / Math.PI;
const ang = (y, z) => Math.atan2(z, y) * DEG;
const LA = Math.hypot(KNEE[0] - HIP[0], KNEE[1] - HIP[1]), LB = Math.hypot(ANK[0] - KNEE[0], ANK[1] - KNEE[1]);
const SHIN0 = ang(ANK[0] - KNEE[0], ANK[1] - KNEE[1]);
function shinTurn(hy, hz, ay, az) {
	const H = [HIP[0] + hy, HIP[1] + hz];
	let dy = ay - H[0], dz = az - H[1];
	const d0 = Math.hypot(dy, dz), d = Math.min(Math.max(d0, Math.abs(LA - LB) + 1e-3), LA + LB - 1e-3);
	dy /= d0; dz /= d0;
	const ca = (LA * LA + d * d - LB * LB) / (2 * LA * d), sa = Math.sqrt(Math.max(0, 1 - ca * ca));
	// the knee is on the side with the smaller z (reverse knee)
	let py = -dz, pz = dy;
	if (pz > 0) { py = -py; pz = -pz; }
	const K = [H[0] + dy * LA * ca + py * LA * sa, H[1] + dz * LA * ca + pz * LA * sa];
	const A = [H[0] + dy * d, H[1] + dz * d];
	let t = ang(A[0] - K[0], A[1] - K[1]) - SHIN0;
	while (t > 180) t -= 360;
	while (t < -180) t += 360;
	return t;
}
// One pose of the whole machine. o: hips offset [x, y, z], fl / fr: ankle [y, z] of the left / right foot,
// tl / tr: extra toe pitch, hull / can / shd: rotations, bar: barrel slide, eye / chg / fla: scales
const REST = { hips: [0, -0.07, 0], fl: [ANK[0], 0.1], fr: [ANK[0], -0.04], tl: 0, tr: 0, hull: [0, 0, 0], can: [4, 0, 0], shd: [0, 0, 0], bar: 0, eye: 1, chg: 0.01, fla: 0.01, ant: [0, 0, 0] };
function pose(o = {}) {
	const q = { ...REST, ...o };
	const s3 = (v) => [v, v, v];
	return {
		pose: {
			hips: m(...q.hips), hull: r(...q.hull), cannon: r(...q.can), shield: r(...q.shd), barrel: m(0, 0, q.bar), antenna: r(...q.ant),
			eye: { scale: s3(q.eye) }, charge: { scale: s3(q.chg) }, flash: { scale: Array.isArray(q.fla) ? q.fla : s3(q.fla) },
			footL: r(-shinTurn(q.hips[1], q.hips[2], q.fl[0], q.fl[1]) + q.tl, 0, 0), footR: r(-shinTurn(q.hips[1], q.hips[2], q.fr[0], q.fr[1]) + q.tr, 0, 0),
		},
		ik: { legL: { pos: [LX, q.fl[0], q.fl[1]], w: 1 }, legR: { pos: [-LX, q.fr[0], q.fr[1]], w: 1 } },
	};
}
const key = (t, o, ease) => { const p = pose(o); return k.key(t, p.pose, { ease, ik: p.ik }); };
const dustAt = (t, x, z, o = {}) => ({ t, pos: [x, 0.04, z], n: 9, dir: [0, 0.5, 0], speed: 1.1, spread: 0.85, gravity: 1.0, drag: 4, life: 0.5, size: 0.26, material: "dust", seed: 3, ...o });
const steamAt = (t, pos, o = {}) => ({ t, bone: "hull", pos, n: 8, dir: [0, 1, -0.2], speed: 1.1, spread: 0.35, gravity: -0.8, drag: 2.5, life: 0.5, size: 0.16, material: "steam", seed: 11, span: 0.3, ...o });
const STACKS = [[0.2, 2.34, -0.48], [-0.2, 2.34, -0.48]];

// ---- walk: slow stomp. Stance takes 62 % of a step cycle, the foot hangs in the air and slams down ----
const WT = 1.7, STRIDE = 0.32, ST = 0.6, LIFT = 0.3;
const sm = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
const frac = (x) => x - Math.floor(x);
function footAt(q) {
	q = frac(q);
	if (q < ST) return { p: [ANK[0], 0.03 + STRIDE - 2 * STRIDE * (q / ST)], toe: 0 };
	const u = (q - ST) / (1 - ST);
	// heel leaves first (toes down), toes come up before the slam
	return { p: [ANK[0] + LIFT * Math.sin(Math.PI * Math.pow(u, 1.5)), 0.03 - STRIDE + 2 * STRIDE * sm(u * 1.08)], toe: 16 * Math.sin(Math.PI * Math.min(1, u * 1.6)) * (1 - u) - 9 * sm((u - 0.55) / 0.3) * (1 - sm((u - 0.9) / 0.1)) };
}
// drop after each footfall: fast down, slow recovery
const dip = (q) => { q = frac(q); return q < 0.11 ? 1 - Math.pow(1 - q / 0.11, 2) : 1 - sm((q - 0.11) / 0.6); };
const walkKeys = [];
const WN = 34;
for (let i = 0; i < WN; i++) {
	const p = i / WN, w = Math.sin(2 * Math.PI * (p - 0.06)), fL = footAt(p), fR = footAt(p + 0.5), q2 = 2 * p;
	walkKeys.push(key(p * WT, {
		hips: [0.05 * w, -0.04 - 0.13 * dip(q2) + 0.03 * sm((frac(q2) - 0.7) / 0.25), 0.01 * Math.cos(4 * Math.PI * p)],
		fl: fL.p, fr: fR.p, tl: fL.toe, tr: fR.toe,
		hull: [1.5 + 4.5 * dip(q2 - 0.05), 4 * Math.sin(2 * Math.PI * p), -3.6 * w],
		can: [3 + 5 * dip(q2 - 0.12), 0, 0], shd: [2 + 4 * dip(q2 - 0.16), 0, -2 - 2.5 * dip(q2 - 0.16)],
		bar: -0.03 * dip(q2 - 0.1),
	}, "linear"));
}
k.clip("walk", { duration: WT, desc: "Slow heavy stomp: the hull drops on each footfall, pistons work, the antenna whips, dust at the feet",
	hitstops: [{ t: 0.012, dur: 0.034, shake: 1, flash: 0 }, { t: WT / 2 + 0.012, dur: 0.034, shake: 1, flash: 0 }],
	bursts: [dustAt(0, LX, 0.4), dustAt(WT / 2, -LX, 0.4, { seed: 8 })] }, walkKeys);

// ---- fire: step back and brace, charge, shot with recoil, vent, recover ----
const BR = { hips: [0, -0.17, -0.02], fl: [ANK[0], 0.16], fr: [ANK[0], -0.34] };
const chargeKeys = [];
for (let i = 0; i <= 10; i++) {
	const u = i / 10, t = 0.55 + 0.5 * u;
	chargeKeys.push(key(t, { ...BR, hips: [0, -0.17 - 0.03 * u, -0.02 + 0.07 * u], hull: [5 + 5 * u, -4, 0], can: [-5 + (i % 2 ? 0.8 : -0.8) * u, 0, 0], shd: [-16, 0, -6], bar: 0.05 * u, eye: 1 + 0.5 * u, chg: (1 + 9 * u * u) * (i % 2 ? 1 : 0.78) }, "linear"));
}
k.clip("fire", { duration: 2.5, loop: false, desc: "Steps back and braces, charges the cannon, fires with barrel recoil and the hull rocking back, vents steam, recovers",
	hitstops: [{ t: 1.075, dur: 0.07, shake: 2, flash: 1 }],
	bursts: [
		dustAt(0.36, -LX, -0.3, { n: 6 }),
		{ t: 1.06, bone: "barrel", pos: [0.74, 1.62, 1.4], n: 20, dir: [0, 0.03, 1], speed: 4.2, spread: 0.45, gravity: 0, drag: 9, life: 0.22, size: 0.15, material: "flash", seed: 21 },
		{ t: 1.1, bone: "barrel", pos: [0.74, 1.62, 1.35], n: 9, dir: [0, 0.5, 0.6], speed: 1.2, spread: 0.6, gravity: -1.0, drag: 3, life: 0.55, size: 0.2, material: "steam", seed: 5, span: 0.25 },
		{ t: 1.14, bone: "cannon", pos: [0.74, 1.8, -0.1], n: 1, dir: [0.3, 1, -0.6], speed: 2.6, spread: 0.05, gravity: 9, life: 0.55, size: 0.13, material: "brass", seed: 2 },
		dustAt(1.08, LX, 0.1, { n: 5, dir: [0, 0.4, 0.6], seed: 14 }), dustAt(1.08, -LX, -0.4, { n: 6, dir: [0, 0.4, -0.7], seed: 15 }),
		steamAt(1.45, STACKS[0]), steamAt(1.5, STACKS[1], { seed: 12 }),
		dustAt(2.3, -LX, 0.1, { n: 4, seed: 9 }),
	] }, [
	key(0, {}),
	// right foot lifts and stamps down behind
	key(0.2, { hips: [0.04, -0.05, 0], fr: [ANK[0] + 0.16, -0.18], tr: 12, hull: [-2, -3, -2], can: [0, 0, 0], shd: [-6, 0, -3] }, "out"),
	key(0.36, { ...BR, hips: [0, -0.2, -0.02], hull: [7, -4, 0], can: [-4, 0, 0], shd: [-14, 0, -6] }, "in3"),
	key(0.5, { ...BR, hull: [4, -4, 0], can: [-5, 0, 0], shd: [-16, 0, -6] }, "out"),
	...chargeKeys,
	// shot: two frames of travel into the recoil extreme
	key(1.075, { ...BR, hips: [0, -0.24, -0.2], tl: -14, hull: [-15, -2, 0], can: [-13, 0, 0], shd: [-28, 0, -12], bar: -0.34, eye: 1.7, chg: 0.01, fla: [11, 11, 17] }, "in3"),
	key(1.12, { ...BR, hips: [0, -0.26, -0.24], tl: -16, hull: [-17, -2, 0], can: [-15, 0, 0], shd: [-30, 0, -13], bar: -0.36, eye: 1.4, fla: [6, 6, 8] }, "out"),
	key(1.17, { ...BR, hips: [0, -0.25, -0.22], tl: -14, hull: [-15, -2, 0], can: [-13, 0, 0], shd: [-28, 0, -12], bar: -0.35, fla: 0.01 }, "linear"),
	// rocks forward past upright, then settles
	key(1.45, { ...BR, hips: [0, -0.2, 0.04], tl: 0, hull: [6, -3, 0], can: [3, 0, 0], shd: [-10, 0, -4], bar: -0.24 }, "inout"),
	key(1.7, { ...BR, hips: [0, -0.16, -0.04], hull: [-2.5, -2, 0], can: [-1, 0, 0], shd: [-15, 0, -6], bar: -0.1 }, "inout"),
	key(1.95, { ...BR, hips: [0, -0.15, -0.01], hull: [1, -1, 0], can: [2, 0, 0], shd: [-8, 0, -3], bar: 0 }, "inout"),
	// back foot returns
	key(2.15, { hips: [0.04, -0.06, 0], fl: [ANK[0], 0.14], fr: [ANK[0] + 0.14, -0.2], tr: 10, hull: [-1, 0, -2], can: [3, 0, 0], shd: [-3, 0, -1] }, "inout"),
	key(2.3, { hips: [0, -0.11, 0], hull: [3, 0, 0], can: [6, 0, 0], shd: [3, 0, -2] }, "in3"),
	key(2.5, {}, "out"),
]);

// ---- powerup: slumped and dark, the eye flickers on, the legs ratchet up in two stages, weapons come up, stomp ----
const OFF = { hips: [0, -0.34, 0.03], hull: [21, 0, -4], can: [42, 0, 0], shd: [16, 0, -12], eye: 0.02, ant: [35, 0, 12] };
const eyeAt = (t, e, o = OFF) => key(t, { ...o, eye: e }, "hold");
k.clip("powerup", { duration: 2.8, loop: false, desc: "Boots from a slump: eye flicker, a jolt, legs ratchet up in two stages, cannon and shield snap up, a stomp to lock",
	hitstops: [{ t: 2.12, dur: 0.05, shake: 2, flash: 0 }],
	bursts: [steamAt(0.66, STACKS[0], { n: 7, span: 0.15 }), steamAt(0.66, STACKS[1], { n: 7, span: 0.15, seed: 12 }), steamAt(1.42, STACKS[0], { n: 5, span: 0.2, seed: 13 }), steamAt(1.42, STACKS[1], { n: 5, span: 0.2, seed: 14 }), dustAt(2.12, -LX, 0.26, { n: 8 }), dustAt(0.95, LX, 0.3, { n: 3, seed: 4 }), dustAt(0.95, -LX, 0.2, { n: 3, seed: 6 })] }, [
	key(0, OFF),
	eyeAt(0.25, 1.1), eyeAt(0.31, 0.02), eyeAt(0.43, 1.2), eyeAt(0.47, 0.3), eyeAt(0.53, 1.4),
	key(0.6, { ...OFF, eye: 1 }, "hold"),
	// jolt
	key(0.68, { ...OFF, hips: [0, -0.31, 0.03], hull: [25, 0, -3], eye: 1, ant: [10, 0, 4] }, "in3"),
	key(0.9, { ...OFF, hips: [0, -0.33, 0.03], hull: [17, 0, -3], can: [38, 0, 0], eye: 1, ant: [0, 0, 0] }, "back"),
	// stage one
	key(1.2, { hips: [0, -0.2, 0.02], hull: [11, 0, -2], can: [34, 0, 0], shd: [12, 0, -9] }, "back"),
	key(1.38, { hips: [0, -0.2, 0.02], hull: [12, 0, -2], can: [34, 0, 0], shd: [12, 0, -9] }, "linear"),
	// stage two: overshoots tall, cannon snaps up
	key(1.66, { hips: [0, 0.0, -0.02], hull: [-5, 0, 0], can: [-14, 0, 0], shd: [8, 0, -6] }, "back"),
	key(1.82, { hips: [0, -0.05, 0], hull: [0, 3, 0], can: [0, 0, 0], shd: [-22, 0, -10], bar: -0.2, eye: 1.3 }, "inout"),
	// stomp with the right foot
	key(2.0, { hips: [0.05, -0.02, 0], fr: [ANK[0] + 0.22, 0.02], tr: -8, hull: [-3, 4, -3], can: [2, 0, 0], shd: [-10, 0, -5], bar: -0.2, eye: 1.3 }, "out"),
	key(2.12, { hips: [0, -0.17, 0], hull: [7, 0, 0], can: [9, 0, 0], shd: [6, 0, -4], bar: 0, eye: 1.6 }, "in3"),
	key(2.4, { hips: [0, -0.05, 0], hull: [-1.5, 0, 0], can: [3, 0, 0], shd: [-2, 0, 0] }, "inout"),
	key(2.8, {}, "inout"),
]);

export default k.asset;
