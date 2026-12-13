// Wandering swordsman: hooded, long scarf, one pauldron on the sword arm, curved blade.
import { createKit, r, m, rm } from "../../src/engine/kit.mjs";

const k = createKit("swordsman", { desc: "Hooded wandering swordsman with a long scarf, a single pauldron and a curved blade", size: 3.6, pivot: [0.5, 0.86], style: { elev: 12, angle: 35 } });

// materials
k.mat("skin", "skin", "#e0a67c");
k.mat("hood", "cloth", "#3d4a6b");
k.mat("tunic", "cloth", "#58688f");
k.mat("scarf", "cloth", "#c8443a", { shadow_hue: 330 });
k.mat("leather", "matte", "#6b4632");
k.mat("boot", "matte", "#3a2b2e");
k.mat("steel", "metal", "#9aa6b8");
k.mat("gold", "metal", "#d9a441", { shadow_hue: 20 });
k.mat("blade", "metal", "#cfd8e6", { contrast: 0.9 });
k.mat("eye", "flat", "#1a1423");
k.mat("slash", "energy", "#9fe3ff", { emission: 1 });
k.mat("spark", "energy", "#ffd27a", { emission: 1 });

k.group("body", 0.05);
k.group("cloth", 0.06);
k.group("armor", 0.02);
k.group("scarf", 0.07);

// skeleton
k.bone("hips", [0, 0.98, 0]);
k.bone("spine", [0, 1.12, 0], { parent: "hips" });
k.bone("chest", [0, 1.3, 0], { parent: "spine" });
k.bone("head", [0, 1.62, 0.02], { parent: "chest", lod: [[16, 1.3], [32, 1.15], [64, 1.0]] });
for (const [s, x] of [["L", 1], ["R", -1]]) {
	k.bone(`arm${s}`, [0.27 * x, 1.52, 0], { parent: "chest", tip: [0.33 * x, 1.2, 0] });
	k.bone(`fore${s}`, [0.33 * x, 1.2, 0], { parent: `arm${s}`, tip: [0.36 * x, 0.9, 0.05] });
	k.bone(`hand${s}`, [0.36 * x, 0.9, 0.05], { parent: `fore${s}` });
	k.bone(`thigh${s}`, [0.13 * x, 0.95, 0], { parent: "hips", tip: [0.15 * x, 0.52, 0.03] });
	k.bone(`shin${s}`, [0.15 * x, 0.52, 0.03], { parent: `thigh${s}`, tip: [0.16 * x, 0.08, 0] });
	k.bone(`foot${s}`, [0.16 * x, 0.08, 0], { parent: `shin${s}` });
}
k.bone("sword", [-0.36, 0.9, 0.08], { parent: "handR" });
k.bone("scarf1", [0.05, 1.56, -0.16], { parent: "chest", tip: [0.12, 1.45, -0.42] });
k.bone("scarf2", [0.12, 1.45, -0.42], { parent: "scarf1", tip: [0.16, 1.3, -0.68] });
k.bone("scarf3", [0.16, 1.3, -0.68], { parent: "scarf2", tip: [0.18, 1.12, -0.9] });
k.bone("skirt", [0, 1.0, -0.05], { parent: "hips", tip: [0, 0.6, -0.12] });
for (const b of ["scarf1", "scarf2", "scarf3"]) k.spring(b, { stiffness: 70, damping: 7, gravity: 3, limit: 70 });
k.spring("skirt", { stiffness: 90, damping: 9, limit: 35 });
k.ik("legL", "thighL", "shinL", [0, 0, 1]).ik("legR", "thighR", "shinR", [0, 0, 1]);

// torso
k.shape("hips", "tunic", k.ell(0.2, 0.16, 0.15), { pos: [0, 0.98, 0], group: "cloth" });
k.shape("spine", "tunic", k.ell(0.2, 0.2, 0.15), { pos: [0, 1.16, 0], group: "cloth" });
k.shape("chest", "tunic", k.ell(0.25, 0.2, 0.17), { pos: [0, 1.38, 0], group: "cloth" });
k.shape("hips", "leather", k.torus(0.2, 0.035), { pos: [0, 1.04, 0], group: "belt", part: "belt" });
k.shape("hips", "gold", k.box(0.045, 0.04, 0.02, 0.01), { pos: [0, 1.04, 0.2], group: "belt", part: "belt", lod: [40, 1e9] });
// tunic skirt, split at the front
k.shape("skirt", "tunic", k.lathe([[0.2, 0], [0.27, -0.2], [0.3, -0.36], [0.26, -0.4], [0.0, -0.3]], { smooth: 3 }), { pos: [0, 1.0, 0], group: "cloth" });
// legs
k.shape("thighL", "leather", k.cap([0.13, 0.93, 0], [0.15, 0.54, 0.03], 0.1, 0.085), { mirror: true });
k.shape("shinL", "boot", k.cap([0.15, 0.5, 0.03], [0.16, 0.12, 0], 0.085, 0.07), { mirror: true, group: "boots" });
k.shape("footL", "boot", k.ell(0.085, 0.06, 0.15), { pos: [0.16, 0.06, 0.06], mirror: true, group: "boots" });
k.shape("shinL", "leather", k.torus(0.09, 0.022), { pos: [0.15, 0.46, 0.02], mirror: true, group: "boots", lod: [48, 1e9] });
// arms
k.shape("armL", "tunic", k.cap([0.27, 1.5, 0], [0.33, 1.22, 0], 0.085, 0.07), { mirror: true, group: "sleeve" });
k.shape("foreL", "leather", k.cap([0.33, 1.2, 0], [0.36, 0.95, 0.04], 0.07, 0.06), { mirror: true, group: "bracer" });
k.shape("handL", "skin", k.sphere(0.07), { pos: [0.36, 0.88, 0.05], mirror: true, group: "hands" });
// pauldron on the sword arm only
k.shape("armR", "steel", k.ell(0.15, 0.11, 0.15), { pos: [-0.31, 1.55, 0], group: "armor", rot: [0, 0, 18] });
k.shape("armR", "steel", k.ell(0.13, 0.07, 0.13), { pos: [-0.36, 1.45, 0], group: "armor", rot: [0, 0, 28] });
k.shape("armR", "gold", k.torus(0.125, 0.018), { pos: [-0.33, 1.5, 0], rot: [0, 0, 22], group: "armor", lod: [64, 1e9] });
// head: face in the shadow of the hood
k.shape("head", "skin", k.ell(0.15, 0.17, 0.15), { pos: [0, 1.72, 0.03], group: "face" });
k.shape("head", "hood", k.ell(0.2, 0.2, 0.2), { pos: [0, 1.76, -0.02], group: "hood" });
k.shape("head", "hood", k.ell(0.15, 0.16, 0.14), { pos: [0, 1.7, 0.12], group: "hood", op: "sub", blend: 0.04 });
k.shape("head", "hood", k.cone(0.2, 0.09, 0.01, 0.02), { pos: [0, 1.93, -0.13], rot: [-55, 0, 0], group: "hood", blend: 0.08 });
k.shape("chest", "hood", k.ell(0.27, 0.09, 0.2), { pos: [0, 1.55, -0.01], group: "hood", blend: 0.08 });
k.shape("head", "eye", k.ell(0.026, 0.04, 0.02), { pos: [0.065, 1.72, 0.17], mirror: true, group: "eyes", landmark: [1, 1], landmark_max: 80, priority: 3 });
// scarf: ring at the neck, tail on spring bones
k.shape("chest", "scarf", k.torus(0.15, 0.065), { pos: [0, 1.56, 0.01], group: "scarf", rot: [8, 0, 0] });
k.shape("scarf1", "scarf", k.cap([0.05, 1.56, -0.16], [0.12, 1.45, -0.42], 0.07, 0.065), { group: "scarf" });
k.shape("scarf2", "scarf", k.cap([0.12, 1.45, -0.42], [0.16, 1.3, -0.68], 0.065, 0.055), { group: "scarf" });
k.shape("scarf3", "scarf", k.cap([0.16, 1.3, -0.68], [0.18, 1.12, -0.9], 0.055, 0.03), { group: "scarf" });
// sword: curved single-edged blade, guard, wrapped grip, pommel
const blade = [[-0.05, 0], [0.055, 0], [0.075, 0.55], [0.05, 0.95], [-0.07, 1.3], [-0.065, 0.9], [-0.055, 0.45]];
k.shape("sword", "blade", k.extrude(blade, 0.018, { bevel: 0.05, smooth: 3 }), { pos: [-0.36, 0.98, 0.08], rot: [90, 0, 0], group: "blade", min_px: 1.0, priority: 1 });
k.shape("sword", "gold", k.box(0.09, 0.025, 0.035, 0.012), { pos: [-0.36, 0.9, 0.16], rot: [90, 0, 0], group: "hilt", min_px: 1.2 });
k.shape("sword", "leather", k.cap([-0.36, 0.9, 0.14], [-0.36, 0.9, -0.06], 0.026), { group: "hilt" });
k.shape("sword", "gold", k.sphere(0.04), { pos: [-0.36, 0.9, -0.08], group: "hilt", lod: [40, 1e9] });


// ---------- animation ----------
// stance shared by the clips: sword arm forward and low, off hand back, weight on bent legs
const stance = {
	hips: rm([0, -18, 0], [0, -0.06, 0]), spine: r(6, 6, 0), chest: r(4, 10, 0), head: r(-4, 4, 0),
	armR: r(-28, 0, -14), foreR: r(-58, 0, 0), handR: r(0, 0, 0), sword: r(-62, 0, -12),
	armL: r(22, 0, 16), foreL: r(-38, 0, 0),
};
const feet = (l, rr) => ({ legL: { pos: l, w: 1 }, legR: { pos: rr, w: 1 } });
const FL = [0.2, 0.08, 0.16], FR = [-0.2, 0.08, -0.14];

k.clip("idle", { duration: 1.6, desc: "Breathing in a low guard; scarf drifts",
	osc: [{ bone: "scarf1", ch: "rot.x", amp: 5, freq: 2, phase: 0.1 }, { bone: "scarf2", ch: "rot.z", amp: 7, freq: 2, phase: 0.3 }] }, [
	k.key(0, stance, { ik: feet(FL, FR) }),
	k.key(0.8, { hips: rm([0, -18, 0], [0, -0.095, 0]), spine: r(9, 6, 0), chest: r(1, 10, 0), head: r(-2, 4, 0), armR: r(-24, 0, -16), foreR: r(-62, 0, 0), sword: r(-58, 0, -12), armL: r(25, 0, 18), foreL: r(-42, 0, 0) }, { ik: feet(FL, FR) }),
]);

// run: contact → down → pass → up for each leg; torso leans, arms counter-swing, sword trails behind
const runPose = (p) => {
	const s = Math.sin(p * 2 * Math.PI), c = Math.cos(p * 2 * Math.PI);
	return {
		hips: rm([14, -10 + s * 10, 0], [0, -0.1 + 0.07 * Math.abs(c) - 0.035, 0]), spine: r(10, -s * 8, 0), chest: r(8, -s * 14, 0), head: r(-14, s * 8, 0),
		armR: r(-30 + s * 30, 0, -22), foreR: r(-70, 0, 0), sword: r(-20 + s * 10, 0, -30),
		armL: r(-s * 55 + 5, 0, 12), foreL: r(-75 - s * 15, 0, 0),
	};
};
const foot = (p, x) => {
	// p 0..1: 0-0.5 on the ground moving back, 0.5-1 in the air moving forward
	const q = ((p % 1) + 1) % 1;
	if (q < 0.5) return [x, 0.08, 0.34 - 1.36 * q];
	const u = (q - 0.5) / 0.5;
	return [x, 0.08 + 0.34 * Math.sin(u * Math.PI) + 0.1 * u * (1 - u), -0.34 + 0.68 * u];
};
k.clip("run", { duration: 0.6, desc: "Leaning sprint with the blade trailing low" },
	Array.from({ length: 12 }, (_, i) => k.key((i / 12) * 0.6, runPose(i / 12), { ease: "smooth", ik: feet(foot(i / 12, 0.15), foot(i / 12 + 0.5, -0.15)) })));

// combo: anticipation → fast rising cut (smear, hit stop) → recover → overhead chop (smear, hit stop) → settle
const A1 = { hips: rm([0, 30, 0], [0, -0.16, 0]), spine: r(8, 22, 0), chest: r(6, 30, 0), head: r(-4, -30, 0), armR: r(40, 0, -60), foreR: r(-95, 0, 0), sword: r(-20, 0, 60), armL: r(-30, 0, 30), foreL: r(-60, 0, 0) };
const S1 = { hips: rm([0, -45, 0], [0, -0.1, 0.1]), spine: r(-4, -20, 0), chest: r(-10, -36, 0), head: r(-6, 30, 0), armR: r(-120, 0, 20), foreR: r(-12, 0, 0), sword: r(-95, 0, -40), armL: r(40, 0, 30), foreL: r(-30, 0, 0) };
const A2 = { hips: rm([-6, -10, 0], [0, -0.02, 0]), spine: r(-12, 0, 0), chest: r(-16, 0, 0), head: r(6, 0, 0), armR: r(-178, 0, -8), foreR: r(-50, 0, 0), sword: r(-10, 0, 0), armL: r(-150, 0, 12), foreL: r(-60, 0, 0) };
const S2 = { hips: rm([24, -6, 0], [0, -0.26, 0.12]), spine: r(22, 0, 0), chest: r(20, 0, 0), head: r(-24, 0, 0), armR: r(-52, 0, -6), foreR: r(-8, 0, 0), sword: r(-118, 0, 0), armL: r(-40, 0, 14), foreL: r(-30, 0, 0) };
const step = [0.2, 0.08, 0.42];
k.clip("attack", { duration: 1.15, loop: false, desc: "Two-hit combo: rising cut, then an overhead chop",
	hitstops: [{ t: 0.3, dur: 0.07, shake: 1, flash: 0 }, { t: 0.72, dur: 0.1, shake: 2, flash: 1 }],
	trails: [{ bone: "sword", a: [-0.36, 0.9, 0.6], b: [-0.36, 0.9, 2.25], from: 0.2, to: 0.31, life: 0.1, material: "slash", width: 0.05 }, { bone: "sword", a: [-0.36, 0.9, 0.6], b: [-0.36, 0.9, 2.25], from: 0.62, to: 0.73, life: 0.1, material: "slash", width: 0.06 }],
	bursts: [{ t: 0.72, pos: [0.1, 0.25, 1.15], n: 9, dir: [0, 1, 0.3], speed: 2.2, spread: 0.7, gravity: 9, life: 0.28, size: 0.06, material: "spark", seed: 3 }] }, [
	k.key(0, stance, { ik: feet(FL, FR) }),
	k.key(0.2, A1, { ease: "out", ik: feet(FL, FR) }),
	k.key(0.3, S1, { ease: "in3", ik: feet(step, FR) }),
	k.key(0.42, { ...S1, armR: r(-128, 0, 24), sword: r(-100, 0, -44) }, { ease: "out", ik: feet(step, FR) }),
	k.key(0.62, A2, { ease: "inout", ik: feet(step, [-0.2, 0.08, 0.1]) }),
	k.key(0.72, S2, { ease: "in3", ik: feet([0.2, 0.08, 0.6], [-0.2, 0.08, 0.1]) }),
	k.key(0.88, { ...S2, hips: rm([20, -6, 0], [0, -0.22, 0.12]), sword: r(-112, 0, 0) }, { ease: "out", ik: feet([0.2, 0.08, 0.6], [-0.2, 0.08, 0.1]) }),
	k.key(1.15, stance, { ease: "inout", ik: feet(FL, FR) }),
]);

export default k.asset;
