// Prince slime: teal jelly with a tilted gold crown, big eyes, two stubby pseudopods and a glowing core in its belly.
import { createKit, r, m, rm, st } from "../../src/engine/kit.mjs";

const k = createKit("slime", { desc: "Teal jelly slime with a tilted crown, big eyes, stubby pseudopods and a glowing pink core", size: 3.2, pivot: [0.5, 0.8], style: { angle: 325, elev: 14 } });

// materials
k.mat("jelly", "liquid", "#2fb8ad", { ramp: ["#122a5c", "#16608a", "#1d9aa4", "#3ccfae", "#d8fff0"], base: 2 });
k.mat("jellyDeep", "liquid", "#1c8f9c", { ramp: ["#0e2250", "#134672", "#17748e", "#209c9e", "#74e0c6"], base: 2 });
k.mat("core", "energy", "#ff5d8f", { emission: 1 });
k.mat("coreShell", "liquid", "#e0407c", { emission: 0.35 });
k.mat("bubble", "flat", "#a8f5e2");
k.mat("eye", "flat", "#14223a");
k.mat("glint", "flat", "#ffffff");
k.mat("gold", "metal", "#e8b33c", { shadow_hue: 15, light_hue: 95 });
k.mat("gem", "energy", "#ff4a5e", { emission: 0.6 });
k.mat("drop", "liquid", "#6fe3cf", { emission: 0.25 });

k.group("jelly", 0.16);
k.group("crown", 0.015);

// skeleton: every squash acts about the ground joint
k.bone("root", [0, 0, 0]);
k.bone("body", [0, 0, 0], { parent: "root", tip: [0, 0.4, 0] });
k.bone("mid", [0, 0.34, 0], { parent: "body", tip: [0, 0.68, 0] });
k.bone("top", [0, 0.66, 0], { parent: "mid", tip: [0, 1.0, 0] });
k.bone("crown", [0.05, 0.98, 0], { parent: "top", tip: [0.1, 1.28, 0], lod: [[16, 1.6], [32, 1.4], [64, 1.2], [128, 1.15]] });
k.bone("face", [0, 0.55, 0.3], { parent: "mid" });
k.bone("core", [0, 0.3, 0.36], { parent: "body" });
for (const [s, x] of [["L", 1], ["R", -1]]) k.bone(`arm${s}`, [0.42 * x, 0.42, 0.12], { parent: "mid", tip: [0.74 * x, 0.36, 0.22] });
// punch pseudopod: a chain of blobs hidden in the belly; each link slides out along z
k.bone("p1", [0, 0.36, 0.05], { parent: "body" });
k.bone("p2", [0, 0.36, 0.08], { parent: "p1" });
k.bone("p3", [0, 0.36, 0.11], { parent: "p2" });
k.bone("fist", [0, 0.36, 0.14], { parent: "p3" });
k.spring("crown", { stiffness: 150, damping: 6, limit: 28 });
k.spring("armL", { stiffness: 70, damping: 5, gravity: 2, limit: 45 });
k.spring("armR", { stiffness: 70, damping: 5, gravity: 2, limit: 45 });

// body: three stacked ellipsoids, wide skirt, lumps at the floor
k.shape("body", "jelly", k.ell(0.66, 0.3, 0.6), { pos: [0, 0.25, 0], group: "jelly", region: { material: "jellyDeep", type: "below", offset: -0.12 } });
k.shape("mid", "jelly", k.ell(0.54, 0.4, 0.5), { pos: [0, 0.5, 0], group: "jelly" });
k.shape("top", "jelly", k.ell(0.4, 0.32, 0.38), { pos: [0.02, 0.76, 0.01], group: "jelly" });
k.shape("body", "jellyDeep", k.ell(0.2, 0.1, 0.18), { pos: [0.56, 0.08, 0.3], group: "jelly" });
k.shape("body", "jellyDeep", k.ell(0.17, 0.09, 0.2), { pos: [-0.5, 0.07, 0.42], group: "jelly" });
k.shape("body", "jellyDeep", k.ell(0.22, 0.1, 0.18), { pos: [-0.3, 0.08, -0.58], group: "jelly" });
k.shape("body", "jellyDeep", k.ell(0.16, 0.08, 0.16), { pos: [0.5, 0.07, -0.42], group: "jelly" });
k.shape("body", "jellyDeep", k.ell(0.15, 0.08, 0.14), { pos: [0.08, 0.06, 0.66], group: "jelly" });
// pseudopods
k.shape("armL", "jelly", k.cap([0.4, 0.42, 0.12], [0.74, 0.36, 0.22], 0.15, 0.11), { group: "jelly", mirror: true });
k.shape("p1", "jelly", k.sphere(0.18), { pos: [0, 0.36, 0.05], group: "jelly" });
k.shape("p2", "jelly", k.sphere(0.18), { pos: [0, 0.36, 0.08], group: "jelly" });
k.shape("p3", "jelly", k.sphere(0.17), { pos: [0, 0.36, 0.11], group: "jelly" });
k.shape("fist", "jelly", k.sphere(0.22), { pos: [0, 0.36, 0.14], group: "jelly" });
// face
k.shape("face", "eye", k.ell(0.085, 0.125, 0.05), { pos: [0.19, 0.62, 0.43], rot: [-8, 22, 0], group: "eyes", mirror: true, landmark: [2, 2], landmark_max: 40, priority: 3 });
k.shape("face", "glint", k.sphere(0.036), { pos: [0.215, 0.675, 0.47], group: "glint", mirror: true, lod: [56, 1e9], priority: 4 });
k.shape("face", "eye", k.ell(0.06, 0.03, 0.03), { pos: [0, 0.5, 0.5], group: "mouth", lod: [56, 1e9], priority: 2 });
// core: a glowing nucleus bulging out of the belly
k.shape("core", "coreShell", k.sphere(0.2), { pos: [0, 0.28, 0.45], group: "coreShell" });
k.shape("core", "core", k.sphere(0.12), { pos: [0, 0.29, 0.6], group: "core", priority: 2 });
// bubbles
k.shape("mid", "bubble", k.sphere(0.05), { pos: [-0.36, 0.62, 0.3], group: "bub", lod: [48, 1e9] });
k.shape("body", "bubble", k.sphere(0.04), { pos: [0.5, 0.3, 0.33], group: "bub", lod: [64, 1e9] });
k.shape("top", "bubble", k.sphere(0.035), { pos: [-0.16, 0.95, 0.25], group: "bub", lod: [64, 1e9] });
// crown
k.shape("crown", "gold", k.cone(0.14, 0.17, 0.2, 0.01), { pos: [0.05, 1.05, 0], group: "crown" });
k.shape("crown", "gold", k.cone(0.14, 0.12, 0.16), { pos: [0.05, 1.1, 0], group: "crown", op: "sub" });
k.shape("crown", "gold", k.cone(0.14, 0.055, 0.012, 0.01), { pos: [0.22, 1.13, 0], group: "crown", repeat: { type: "radial", n: 5, axis: "y", center: [0.05, 1.13, 0] }, min_px: 1 });
k.shape("crown", "gem", k.sphere(0.05), { pos: [0.06, 1.06, 0.19], group: "gem", lod: [48, 1e9], priority: 2 });

// ---------- animation ----------
const drops = (t, pos, o = {}) => ({ t, pos, n: 8, dir: [0, 1, 0], speed: 1.9, spread: 0.75, gravity: 10, life: 0.34, size: 0.11, material: "drop", seed: 5, ...o });

// idle: slow inhale, quicker sag, the top and the pseudopods wobble behind the base
k.clip("idle", { duration: 1.8, desc: "Wobbling breath; the core pulses and a drop falls from a pseudopod",
	osc: [
		{ bone: "top", ch: "stretch", amp: 0.05, freq: 2, phase: 0.3 }, { bone: "top", ch: "rot.z", amp: 4, freq: 1, phase: 0.15 },
		{ bone: "mid", ch: "rot.z", amp: 2.5, freq: 1, phase: 0 }, { bone: "crown", ch: "rot.z", amp: 5, freq: 2, phase: 0.55 },
		{ bone: "armL", ch: "rot.z", amp: 9, freq: 2, phase: 0.4 }, { bone: "armR", ch: "rot.z", amp: 9, freq: 2, phase: 0.6 },
	],
	bursts: [{ t: 1.3, bone: "armL", pos: [0.74, 0.3, 0.22], n: 1, dir: [0, -1, 0], speed: 0.2, spread: 0, gravity: 7, life: 0.26, size: 0.1, material: "drop", seed: 2 }] }, [
	k.key(0, { body: st(1.0), core: { scale: [1, 1, 1] } }),
	k.key(0.85, { body: st(1.11), core: { scale: [1.18, 1.18, 1.18] } }, { ease: "inout" }),
	k.key(1.3, { body: st(0.9), core: { scale: [0.95, 0.95, 0.95] } }, { ease: "in" }),
	k.key(1.55, { body: st(1.03) }, { ease: "out" }),
]);

// pose helper: squash of the base (b), the middle (mi) and the top (t); the crown is rigid, so it gets the inverse
// stretch, and the face gets part of it so the eyes do not turn into slits
const P = (b, t = 1, o = {}, mi = 1) => {
	const { crown = {}, face = {}, mid = {}, ...rest } = o;
	return { body: st(b), top: { stretch: t, ...(o.top ?? {}) }, mid: { stretch: mi, ...mid }, crown: { stretch: 1 / (b * t * mi), rot: [0, 0, 0], pos: [0, 0, 0], ...crown }, face: { scale: [(face.scale ?? [1, 1, 1])[0], (face.scale ?? [1, 1, 1])[1] / Math.pow(b * mi, 0.6), 1], pos: face.pos ?? [0, 0, 0] }, ...rest, ...(o.top ? { top: { stretch: t, ...o.top } } : {}) };
};
const arms = (a, y = 0) => ({ armL: r(0, y, a), armR: r(0, -y, -a) });

// jump: deep squash, tall launch, rounded in the air, big landing squash, jiggle that dies out.
// In place: the game raises the sprite; the clip holds the shapes of the jump
k.clip("jump", { duration: 1.7, loop: false, desc: "In place: squash, leap, splat landing and a settling jiggle; the crown leaves the head at the apex",
	hitstops: [{ t: 1.0, dur: 0.05, shake: 1, flash: 0 }],
	bursts: [drops(0.42, [0, 0.05, 0], { n: 5, speed: 1.4, seed: 9 }), drops(1.0, [0.4, 0.05, 0.3], { n: 6, dir: [0.7, 1, 0.3], seed: 3 }), drops(1.0, [-0.4, 0.05, 0.3], { n: 6, dir: [-0.7, 1, 0.3], seed: 4 })] }, [
	k.key(0, { root: m(0, 0, 0), ...P(1), ...arms(0) }),
	k.key(0.1, P(1.08), { ease: "out" }),
	k.key(0.32, { ...P(0.58, 0.88), ...arms(18) }, { ease: "out3" }),
	k.key(0.4, { root: m(0, 0, 0), ...P(0.54, 0.86) }, { ease: "inout" }),
	k.key(0.47, { root: m(0, 0.04, 0), ...P(1.6, 1.15, { mid: { rot: [4, 0, 0] } }), ...arms(-55) }, { ease: "in3" }),
	k.key(0.72, { root: m(0, 0.1, 0), ...P(1.05, 1, { crown: { rot: [0, 0, 8], pos: [0, 0.1, 0] }, mid: { rot: [8, 0, 0] } }), ...arms(20) }, { ease: "out" }),
	k.key(0.8, { ...P(0.9, 1, { crown: { rot: [0, 0, -6], pos: [0, 0.24, 0] }, mid: { rot: [0, 0, 0] } }), ...arms(40) }, { ease: "inout" }),
	k.key(0.97, { root: m(0, 0.03, 0), ...P(1.4, 1.1, { crown: { rot: [0, 0, 5], pos: [0, 0.32, 0] }, mid: { rot: [-6, 0, 0] } }), ...arms(62) }, { ease: "in" }),
	k.key(1.0, { root: m(0, 0, 0), ...P(0.52, 0.82, { crown: { rot: [0, 0, 0], pos: [0, 0.2, 0] } }), ...arms(-25) }, { ease: "linear" }),
	k.key(1.07, P(0.46, 0.8, { crown: { rot: [0, 0, -4], pos: [0, 0, 0] } }), { ease: "out" }),
	k.key(1.2, { ...P(1.28, 1.12), ...arms(15) }, { ease: "inout" }),
	k.key(1.33, P(0.82, 0.94), { ease: "inout" }),
	k.key(1.45, { ...P(1.1, 1.03), ...arms(0) }, { ease: "inout" }),
	k.key(1.57, P(0.96), { ease: "inout" }),
	k.key(1.7, P(1), { ease: "inout" }),
]);

// attack: sinks back, then punches a pseudopod out of its belly; the fist flattens on the target and snaps back in
// the core rides in the tip of the pseudopod
const punch = (d, fs = [1, 1, 1]) => ({ p1: m(0, 0, d * 0.22), p2: m(0, 0, d * 0.26), p3: m(0, 0, d * 0.26), fist: { pos: [0, 0, d * 0.26], scale: fs }, core: { pos: [0, d > 0.3 ? 0.08 : 0, Math.max(0, d - 0.3)], scale: d > 0.3 ? [1.25, 1.25, 1.25] : [1, 1, 1] } });
const squint = { scale: [1.1, 0.55, 1] };
// the body leans into the punch by a third of the reach it once travelled: a clip stays in place
const turn = (y, z) => ({ root: { rot: [0, y, 0], pos: [0, 0, z * 0.33] } });
k.clip("attack", { duration: 1.3, loop: false, desc: "Wind back, pseudopod punch with a smear, fist splat with droplets, elastic recoil",
	hitstops: [{ t: 0.47, dur: 0.1, shake: 2, flash: 1 }],
	smears: [{ bone: "p1", from: 0.4, to: 0.47, span: 0.03, samples: 3 }],
	bursts: [drops(0.47, [0, 0.36, 0.3], { bone: "fist", n: 12, dir: [0, 1, -0.1], speed: 2.0, spread: 0.8, size: 0.13, seed: 7 })] }, [
	k.key(0, { ...turn(0, 0), ...P(1, 1, { mid: { rot: [0, 0, 0] }, top: { rot: [0, 0, 0] } }), ...arms(0), ...punch(0) }),
	k.key(0.28, { ...turn(22, -0.2), ...P(0.72, 0.92, { mid: { rot: [-22, 0, 0] }, top: { rot: [-16, 0, 0] }, face: squint }, 0.9), ...arms(12, -45), ...punch(-0.1) }, { ease: "out3" }),
	k.key(0.4, { ...turn(28, -0.25), ...P(0.66, 0.92, { mid: { rot: [-27, 0, 0] }, top: { rot: [-18, 0, 0] }, face: squint }, 0.88), ...arms(14, -50), ...punch(-0.12) }, { ease: "inout" }),
	k.key(0.47, { ...turn(34, 0.3), ...P(1.12, 1, { mid: { rot: [20, 0, 0] }, top: { rot: [14, 0, 0] }, face: { scale: [1, 1.15, 1], pos: [0, 0.04, 0.12] } }, 1.05), ...arms(-10, 20), ...punch(1.1, [1.35, 1.35, 0.7]) }, { ease: "in3" }),
	k.key(0.53, { ...turn(34, 0.33), ...P(1.06, 1, { mid: { rot: [23, 0, 0] }, top: { rot: [15, 0, 0] }, face: { scale: [1, 1.15, 1], pos: [0, 0.04, 0.12] } }), ...arms(-8, 15), ...punch(1.04, [1.2, 1.2, 0.85]) }, { ease: "out" }),
	k.key(0.72, { ...turn(8, -0.08), ...P(1.2, 1.08, { mid: { rot: [-12, 0, 0] }, top: { rot: [-10, 0, 0] } }, 1.1), ...arms(20, -20), ...punch(-0.08) }, { ease: "inout" }),
	k.key(0.86, { ...turn(0, 0.02), ...P(0.84, 0.95, { mid: { rot: [7, 0, 0] }, top: { rot: [6, 0, 0] } }, 0.96), ...arms(0), ...punch(0.12) }, { ease: "inout" }),
	k.key(1.0, { ...turn(0, 0), ...P(1.1, 1.03, { mid: { rot: [-3, 0, 0] }, top: { rot: [-2, 0, 0] } }, 1.02), ...punch(0) }, { ease: "inout" }),
	k.key(1.14, P(0.96, 1, { mid: { rot: [0, 0, 0] }, top: { rot: [0, 0, 0] } }), { ease: "inout" }),
	k.key(1.3, P(1, 1, { mid: { rot: [0, 0, 0] }, top: { rot: [0, 0, 0] } }), { ease: "inout" }),
]);

export default k.asset;
