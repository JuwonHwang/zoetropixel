// Hooded pilgrim: clothing built from shapes. A deep hood with a dark face opening and two glowing eyes, a capelet
// of ragged cloth strips over the shoulders, a long robe whose hem is cut into uneven tatters, a rope sash with two
// tails on spring bones, a walking stick with a hanging lantern.
//
// How the clothes are made (see "Clothing and other soft parts" in the authoring guide):
// - every garment hangs from the body: the capelet from the shoulders (the arms come out from under it), the robe
//   from the waist, the hood from the head; the inside is filled so the body never shows through a gap;
// - layers are separate shapes, each a little wider than the one under it, the lower one darker;
// - a ragged hem is many strips placed around the body in a loop, each with its own length and tilt, so the
//   edge does not look machine made; pieces get `min_px` so they stay at small sizes;
// - openings (the hood's face) are cut along the garment's own shape with `op: "sub"`;
// - the loose parts (capelet, robe hem, sash tails) are on spring bones and follow the motion.
import { createKit, r, st } from "../../src/engine/kit.mjs";

const k = createKit("pilgrim", {
	desc: "Hooded pilgrim with a ragged capelet, a tattered robe, a rope sash and a walking stick with a lantern",
	size: 2.05, pivot: [0.5, 0.9], style: { angle: 330, elev: 15 },
});

// ---------- materials ----------
k.mat("robe", "cloth", "#6b5a7e", { shadow_hue: 270 });
k.mat("robeDark", "cloth", "#4a3d5c", { shadow_hue: 270 });
k.mat("cape", "cloth", "#a3895f", { shadow_hue: 25 });
k.mat("capeDark", "cloth", "#7a6544", { shadow_hue: 25 });
k.mat("void", "flat", "#17121f");
k.mat("glow", "energy", "#ffd36b", { emission: 1 });
k.mat("rope", "matte", "#c9a86a");
k.mat("skin", "skin", "#c79b7a");
k.mat("wood", "wood", "#6a4a32");
k.mat("iron", "metal", "#4c4f5c");
k.mat("boot", "leather", "#3d2e2a");

k.group("body", 0.05);
k.group("robe", 0.03);
k.group("cape", 0.02);
k.group("hood", 0.04);

// ---------- skeleton ----------
const J = {
	hips: [0, 0.82, 0], chest: [0, 1.1, 0], neck: [0, 1.36, 0], head: [0, 1.42, 0.02],
	shL: [0.2, 1.3, 0], elL: [0.27, 1.06, 0.05], wrL: [0.3, 0.88, 0.18],
	shR: [-0.2, 1.3, 0], elR: [-0.28, 1.05, 0.02], wrR: [-0.27, 0.84, 0.05],
	hipL: [0.1, 0.8, 0], knL: [0.12, 0.42, 0.04], anL: [0.13, 0.06, 0],
	hipR: [-0.1, 0.8, 0], knR: [-0.12, 0.42, 0.02], anR: [-0.13, 0.06, -0.02],
};
k.bone("root", [0, 0, 0]);
k.bone("hips", J.hips, { parent: "root", tip: J.chest });
k.bone("chest", J.chest, { parent: "hips", tip: J.neck });
k.bone("head", J.head, { parent: "chest", tip: [0, 1.72, 0.02], lod: [[16, 1.3], [32, 1.2], [64, 1.08], [128, 1]] });
for (const s of ["L", "R"]) {
	k.bone(`arm${s}`, J[`sh${s}`], { parent: "chest", tip: J[`el${s}`] });
	k.bone(`fore${s}`, J[`el${s}`], { parent: `arm${s}`, tip: J[`wr${s}`] });
	k.bone(`thigh${s}`, J[`hip${s}`], { parent: "hips", tip: J[`kn${s}`] });
	k.bone(`shin${s}`, J[`kn${s}`], { parent: `thigh${s}`, tip: J[`an${s}`] });
}
k.bone("staff", J.wrL, { parent: "foreL", tip: [0.3, 1.5, 0.2] });
// loose cloth: the capelet and the robe's hem swing; the sash tails trail
k.bone("cape", [0, 1.32, 0], { parent: "chest", tip: [0, 1.0, -0.05] });
k.bone("hem", [0, 0.6, 0], { parent: "hips", tip: [0, 0.1, -0.04] });
k.bone("sashA", [0.12, 0.86, 0.2], { parent: "hips", tip: [0.15, 0.6, 0.22] });
k.bone("sashB", [0.15, 0.6, 0.22], { parent: "sashA", tip: [0.17, 0.4, 0.2] });
k.bone("lantern", [0.3, 1.46, 0.3], { parent: "staff", tip: [0.3, 1.3, 0.3] });
k.spring("cape", { stiffness: 90, damping: 9, gravity: 2, limit: 20 });
k.spring("hem", { stiffness: 80, damping: 8, gravity: 2, limit: 18 });
for (const b of ["sashA", "sashB"]) k.spring(b, { stiffness: 60, damping: 6, gravity: 4, limit: 60 });
k.spring("lantern", { stiffness: 50, damping: 5, gravity: 5, limit: 40 });

// a small deterministic jitter, so repeated pieces differ a little
let seed = 7;
const jit = (a) => {
	seed = (seed * 16807) % 2147483647;
	return (seed / 2147483647 - 0.5) * 2 * a;
};

// ---------- body (mostly hidden; it fills the clothes from inside) ----------
k.shape("chest", "robeDark", k.ell(0.2, 0.26, 0.15), { pos: [0, 1.15, 0], group: "body" });
for (const s of ["L", "R"]) {
	k.shape(`arm${s}`, "robe", k.cap(J[`sh${s}`], J[`el${s}`], 0.075, 0.07), { group: "body" });
	k.shape(`fore${s}`, "robe", k.cap(J[`el${s}`], J[`wr${s}`], 0.07, 0.085), { group: "body" }); // wide sleeve end
	k.shape(`fore${s}`, "skin", k.sphere(0.05), { pos: J[`wr${s}`].map((v, i) => v + [0, -0.04, 0.01][i]), group: `hand${s}` });
	k.shape(`shin${s}`, "boot", k.cap(J[`an${s}`], [J[`an${s}`][0], 0.04, 0.1], 0.06, 0.055), { group: `boot${s}` });
}

// ---------- robe: a bell from the waist, the hem cut into tatters ----------
k.shape("hips", "robe", k.lathe([[0.17, 0.3], [0.2, 0.1], [0.24, -0.2], [0.3, -0.5], [0.33, -0.62], [0, -0.62]], { smooth: 3 }), { pos: [0, 0.82, 0], group: "robe" });
// tatters: strips hanging from the robe's lower edge, each its own length and tilt
const tatter = (w, L) => k.extrude([[-w, 0], [w, 0], [w * 0.9, -L * 0.8], [w * 0.2, -L], [-w * 0.4, -L * 0.85], [-w, -L * 0.7]], 0.02, { bevel: 0.4 });
for (let i = 0; i < 16; i++) {
	const a = (i / 16) * 360 + jit(6), rad = (a * Math.PI) / 180, L = 0.16 + jit(0.07) + (i % 3 === 0 ? 0.07 : 0);
	k.shape("hem", i % 4 === 1 ? "robeDark" : "robe", tatter(0.07, L), { pos: [0.31 * Math.sin(rad), 0.24, 0.31 * Math.cos(rad)], rot: [-8, a, 0], group: "robe", min_px: 1 });
}

// ---------- capelet: two rows of ragged strips from the shoulders, the lower row darker ----------
const strip = (w, L) => k.extrude([[-w, 0], [w, 0], [w * 1.1, -L * 0.75], [w * 0.3, -L * 0.62], [0, -L], [-w * 0.6, -L * 0.7], [-w, -L * 0.85]], 0.016, { bevel: 0.5 });
// the shoulder yoke the strips hang from
k.shape("cape", "cape", k.lathe([[0.1, 0.08], [0.2, 0.03], [0.27, -0.06], [0.29, -0.12], [0, -0.12]], { smooth: 3 }), { pos: [0, 1.34, 0], group: "cape" });
const row = (y, rad, n, w, L, tilt, mat) => {
	for (let i = 0; i < n; i++) {
		const a = (i / n) * 360 + jit(5), ar = (a * Math.PI) / 180;
		k.shape("cape", mat, strip(w, L + jit(L * 0.25)), { pos: [rad * Math.sin(ar), y, rad * Math.cos(ar)], rot: [-tilt - jit(4), a, 0], group: "cape", min_px: 1 });
	}
};
row(1.25, 0.25, 14, 0.07, 0.2, 18, "capeDark"); // lower row, longer, darker
row(1.32, 0.21, 12, 0.07, 0.15, 28, "cape"); // upper row over it

// ---------- hood: a deep cowl with the face opening cut along it ----------
k.shape("head", "cape", k.ell(0.17, 0.19, 0.19), { pos: [0, 1.53, -0.01], group: "hood" });
k.shape("head", "cape", k.cap([0, 1.6, -0.1], [0, 1.4, -0.27], 0.1, 0.025), { group: "hood" }); // the point falling down the back
k.shape("head", "void", k.ell(0.11, 0.13, 0.1), { pos: [0, 1.5, 0.12], group: "hood", op: "sub" });
k.shape("head", "void", k.ell(0.105, 0.125, 0.06), { pos: [0, 1.5, 0.06], group: "face" });
for (const x of [-0.045, 0.045]) k.shape("head", "glow", k.ell(0.022, 0.016, 0.02), { pos: [x, 1.51, 0.11], group: "eyes", priority: 2, min_px: 1 });

// ---------- sash: a rope round the waist, a knot and two tails ----------
k.shape("hips", "rope", k.torus(0.2, 0.025), { pos: [0, 0.86, 0.01], group: "sash" });
k.shape("hips", "rope", k.sphere(0.04), { pos: [0.12, 0.86, 0.18], group: "sash" });
k.shape("sashA", "rope", k.cap([0.12, 0.86, 0.2], [0.15, 0.6, 0.22], 0.02), { group: "sash", min_px: 1 });
k.shape("sashB", "rope", k.cap([0.15, 0.6, 0.22], [0.17, 0.42, 0.2], 0.02, 0.016), { group: "sash", min_px: 1 });

// ---------- walking stick and lantern ----------
k.shape("staff", "wood", k.cap([0.3, 0.04, 0.18], [0.3, 1.5, 0.2], 0.022, 0.026), { group: "staff", min_px: 1.2 });
k.shape("staff", "wood", k.cap([0.3, 1.5, 0.2], [0.3, 1.5, 0.3], 0.02), { group: "staff", min_px: 1 });
k.shape("lantern", "iron", k.cap([0.3, 1.46, 0.3], [0.3, 1.38, 0.3], 0.006), { group: "lantern", min_px: 1 });
k.shape("lantern", "iron", k.box(0.05, 0.065, 0.05, 0.01), { pos: [0.3, 1.31, 0.3], group: "lantern" });
k.shape("lantern", "glow", k.box(0.035, 0.05, 0.055, 0.005), { pos: [0.3, 1.31, 0.3], group: "lanternLight", priority: 1 });

// ---------- idle: breathing, the cloth and the lantern swing after the body ----------
k.clip("idle", { duration: 2.0, desc: "Slow breath; the capelet, the hem, the sash and the lantern follow" }, [
	k.key(0, { chest: r(0, 0, 0), head: r(0, 0, 0), hips: st(1) }),
	k.key(1.0, { chest: r(-3, 0, 1), head: r(3, 4, 0), hips: st(1.02) }, { ease: "inout" }),
	k.key(2.0, { chest: r(0, 0, 0), head: r(0, 0, 0), hips: st(1) }, { ease: "inout" }),
]);

export default k.asset;
