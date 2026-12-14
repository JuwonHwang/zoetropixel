// Emberwing: drake-bat wyvern. Violet hide, plated ochre belly, ember membranes on three-fingered wings,
// swept horns, long S-neck, whip tail with a spade.
import { createKit, r } from "../../src/engine/kit.mjs";

const k = createKit("wyvern", { desc: "Wyvern with ember wing membranes, swept horns, a long neck and a spade tail", size: 6.4, pivot: [0.5, 0.885], style: { angle: 300, elev: 15 } });

k.mat("hide", "skin", "#54467f", { shadow_hue: 265, light_hue: 320 });
k.mat("belly", "matte", "#d9b472", { shadow_hue: 20 });
k.mat("web", "cloth", "#c9523c", { shadow_hue: 330, light_hue: 50 });
k.mat("webdark", "cloth", "#8f2f45", { shadow_hue: 300, light_hue: 20 });
k.mat("bone", "matte", "#efe3c0", { shadow_hue: 30 });
k.mat("dark", "matte", "#241c33");
k.mat("mouth", "flat", "#8a1f33");
k.mat("eye", "flat", "#d9ff4f", { emission: 1 });

k.group("flesh", 0.1);
k.group("web", 0.02);
k.group("wingbone", 0.03);
k.group("horn", 0.02);
k.group("spike", 0.0);

// ---------- skeleton ----------
const Y0 = 2.6, WY = Y0 + 0.16;
k.bone("root", [0, Y0, 0]);
k.bone("chest", [0, Y0, -0.1], { parent: "root", tip: [0, Y0 + 0.12, 0.5] });
k.bone("hips", [0, Y0, -0.15], { parent: "root", tip: [0, Y0 - 0.08, -0.8] });
const NECK = [[0, Y0 + 0.12, 0.5], [0, Y0 + 0.4, 0.82], [0, Y0 + 0.62, 1.16], [0, Y0 + 0.7, 1.54]];
for (let i = 0; i < 3; i++) k.bone(`neck${i + 1}`, NECK[i], { parent: i ? `neck${i}` : "chest", tip: NECK[i + 1] });
k.bone("head", NECK[3], { parent: "neck3", tip: [0, Y0 + 0.6, 2.14], lod: [[24, 1.5], [48, 1.35], [96, 1.2]] });
k.bone("jaw", [0, Y0 + 0.62, 1.6], { parent: "head", tip: [0, Y0 + 0.5, 2.06] });
const TAIL = [[0, Y0 - 0.08, -0.8], [0, Y0 - 0.14, -1.24], [0, Y0 - 0.18, -1.68], [0, Y0 - 0.2, -2.1], [0, Y0 - 0.2, -2.5]];
for (let i = 0; i < 4; i++) k.bone(`tail${i + 1}`, TAIL[i], { parent: i ? `tail${i}` : "hips", tip: TAIL[i + 1] });
for (let i = 1; i <= 4; i++) k.spring(`tail${i}`, { stiffness: 420 - i * 40, damping: 22, gravity: 1, limit: 40 });
// wing: shoulder S, elbow E, wrist W, three finger tips (x, z in the wing plane y = WY)
const S = [0.3, 0.3], E = [1.06, 0.1], W = [1.74, 0.58], T1 = [2.92, 0.2], T2 = [2.6, -0.9], T3 = [1.88, -1.35], EB = [1.02, -0.95], BB = [0.3, -0.68];
const P = ([x, z], s = 1) => [x * s, WY, z];
for (const [s, x] of [["L", 1], ["R", -1]]) {
	k.bone(`arm${s}`, P(S, x), { parent: "chest", tip: P(E, x) });
	k.bone(`fore${s}`, P(E, x), { parent: `arm${s}`, tip: P(W, x) });
	k.bone(`fa${s}`, P(W, x), { parent: `fore${s}`, tip: P(T1, x) });
	k.bone(`fb${s}`, P(W, x), { parent: `fore${s}`, tip: P(T2, x) });
	k.bone(`fc${s}`, P(W, x), { parent: `fore${s}`, tip: P(T3, x) });
	k.bone(`thigh${s}`, [0.24 * x, Y0 - 0.16, -0.42], { parent: "hips", tip: [0.32 * x, Y0 - 0.58, -0.2] });
	k.bone(`shin${s}`, [0.32 * x, Y0 - 0.58, -0.2], { parent: `thigh${s}`, tip: [0.32 * x, Y0 - 0.86, -0.56] });
	k.bone(`foot${s}`, [0.32 * x, Y0 - 0.86, -0.56], { parent: `shin${s}`, tip: [0.32 * x, Y0 - 1.02, -0.4] });
}

// ---------- shapes ----------
const F = { group: "flesh" };
const plates = { type: "plates", size: 0.16, amp: 0.02, axis: [0, 0, 1] };
const under = (offset) => ({ material: "belly", type: "below", offset });
// trunk: keeled chest for the flight muscles, narrow hips
k.shape("chest", "hide", k.ell(0.36, 0.42, 0.52), { pos: [0, Y0 - 0.02, 0.1], ...F, region: under(-0.12), pattern: plates });
k.shape("chest", "hide", k.ell(0.3, 0.26, 0.3), { pos: [0, Y0 + 0.14, 0.18], ...F });
k.shape("hips", "hide", k.ell(0.27, 0.28, 0.44), { pos: [0, Y0 - 0.03, -0.46], ...F, region: under(-0.1), pattern: plates });
// neck
const NR = [0.24, 0.19, 0.16, 0.15];
for (let i = 0; i < 3; i++) k.shape(`neck${i + 1}`, "hide", k.cap(NECK[i], NECK[i + 1], NR[i], NR[i + 1]), { ...F, region: under(-0.03 + i * 0.01) });
// head: wedge skull, long snout, brow, jaw
const HY = Y0 + 0.7;
k.shape("head", "hide", k.ell(0.2, 0.18, 0.26), { pos: [0, HY + 0.02, 1.66], ...F });
k.shape("head", "hide", k.cap([0, HY - 0.02, 1.8], [0, HY - 0.08, 2.14], 0.14, 0.095), { ...F });
k.shape("head", "hide", k.ell(0.1, 0.05, 0.14), { pos: [0.11, HY + 0.13, 1.76], rot: [14, 0, 0], mirror: true, ...F, blend: 0.05 });
k.shape("jaw", "belly", k.cap([0, HY - 0.12, 1.62], [0, HY - 0.18, 2.08], 0.1, 0.07), { group: "jaw" });
k.shape("jaw", "mouth", k.ell(0.07, 0.03, 0.2), { pos: [0, HY - 0.06, 1.86], group: "maw" });
k.shape("head", "bone", k.cone(0.12, 0.004, 0.03), { pos: [0.07, HY - 0.2, 2.08], rot: [-6, 0, 0], group: "spike", mirror: true, min_px: 0.8, lod: [56, 1e9] });
k.shape("head", "bone", k.cone(0.12, 0.035, 0.004), { pos: [0, HY + 0.07, 2.08], rot: [25, 0, 0], group: "spike", lod: [40, 1e9] });
k.shape("head", "dark", k.ell(0.05, 0.055, 0.08), { pos: [0.16, HY + 0.05, 1.8], rot: [15, 0, 0], mirror: true, group: "socket", lod: [80, 1e9] });
k.shape("head", "eye", k.ell(0.04, 0.04, 0.055), { pos: [0.185, HY + 0.05, 1.81], mirror: true, group: "eyes", landmark: [1, 1], landmark_max: 56, priority: 4 });
// horns: long pair swept back, short cheek pair
k.shape("head", "bone", k.bez([0.12, HY + 0.12, 1.56], [0.26, HY + 0.36, 1.36], [0.28, HY + 0.46, 1.0], 0.07, 0.012), { group: "horn", mirror: true, min_px: 0.8 });
k.shape("head", "bone", k.bez([0.17, HY - 0.06, 1.56], [0.34, HY - 0.08, 1.4], [0.36, HY + 0.02, 1.2], 0.05, 0.01), { group: "horn", mirror: true, min_px: 0.8, lod: [40, 1e9] });
// dorsal spikes
const spike = (bone, pos, step, h, n = 2, tilt = -25) => k.shape(bone, "bone", k.cone(h, h * 0.3, 0.004), { pos, rot: [tilt, 0, 0], group: "spike", repeat: { type: "linear", n, step }, min_px: 0.8, lod: [40, 1e9] });
spike("neck2", [0, Y0 + 0.66, 0.84], [0, 0.11, 0.16], 0.16, 2, -5);
spike("neck1", [0, Y0 + 0.42, 0.5], [0, 0.12, 0.15], 0.18, 2, -5);
spike("chest", [0, Y0 + 0.47, 0.22], [0, -0.03, -0.26], 0.22, 2);
spike("hips", [0, Y0 + 0.3, -0.36], [0, -0.05, -0.26], 0.2, 2);
spike("tail1", [0, Y0 + 0.12, -0.92], [0, -0.03, -0.24], 0.16, 2);
spike("tail2", [0, Y0 + 0.02, -1.4], [0, -0.02, -0.24], 0.13, 2);
// tail and spade
const TR = [0.2, 0.15, 0.11, 0.08, 0.055];
for (let i = 0; i < 4; i++) k.shape(`tail${i + 1}`, "hide", k.cap(TAIL[i], TAIL[i + 1], TR[i], TR[i + 1]), { ...F, blend: 0.06, ...(i < 2 ? { region: under(-0.04) } : {}) });
k.shape("tail4", "web", k.extrude([[-0.06, 0.03], [0.14, 0.24], [0.26, 0.2], [0.62, 0], [0.26, -0.2], [0.14, -0.24], [-0.06, -0.03]], 0.035, { bevel: 0.08 }), { pos: [0, Y0 - 0.2, -2.46], rot: [0, 90, 0], group: "spade", min_px: 1.2 });
// legs: dangling, taloned
k.shape("thighL", "hide", k.cap([0.24, Y0 - 0.18, -0.42], [0.32, Y0 - 0.58, -0.2], 0.21, 0.14), { ...F, mirror: true });
k.shape("shinL", "hide", k.cap([0.32, Y0 - 0.58, -0.2], [0.32, Y0 - 0.86, -0.56], 0.125, 0.085), { ...F, mirror: true });
k.shape("footL", "dark", k.cap([0.32, Y0 - 0.86, -0.56], [0.32, Y0 - 1.0, -0.42], 0.09, 0.1), { group: "foot", mirror: true });
k.shape("footL", "bone", k.cone(0.24, 0.05, 0.004), { pos: [0.39, Y0 - 1.1, -0.28], rot: [125, 0, 0], group: "spike", mirror: true, repeat: { type: "linear", n: 2, step: [-0.13, 0, 0] }, min_px: 1.0, lod: [40, 1e9] });
k.shape("footL", "bone", k.cone(0.16, 0.04, 0.004), { pos: [0.32, Y0 - 0.98, -0.66], rot: [-120, 0, 0], group: "spike", mirror: true, min_px: 0.8, lod: [56, 1e9] });
// wings: arm in the flesh, finger rods over the membrane panels
const mid = (a, b, toward, f) => [(a[0] + b[0]) / 2 + (toward[0] - (a[0] + b[0]) / 2) * f, (a[1] + b[1]) / 2 + (toward[1] - (a[1] + b[1]) / 2) * f];
const web = (bone, pts, mat) => k.shape(bone, mat, k.extrude(pts, 0.022, { bevel: 0.03 }), { pos: [0, WY, 0], rot: [90, 0, 0], group: "web", mirror: true, min_px: 1.0 });
web("armL", [S, E, EB, mid(EB, BB, S, 0.3), BB, [0.2, 0.0]], "webdark");
web("foreL", [E, W, [1.8, -0.6], mid(T3, EB, W, 0.25), EB], "webdark");
web("fcL", [W, T3, mid(T3, EB, W, 0.25), [1.3, -0.3]], "web");
web("fbL", [W, T2, mid(T2, T3, W, 0.3), T3], "web");
web("faL", [W, T1, mid(T1, T2, W, 0.3), T2], "web");
const rod = (bone, a, b, ra, rb, o = {}) => k.shape(bone, "hide", k.cap(P(a), P(b), ra, rb), { group: "wingbone", mirror: true, min_px: 1.0, ...o });
k.shape("armL", "hide", k.cap(P(S), P(E), 0.13, 0.09), { ...F, mirror: true });
rod("foreL", E, W, 0.09, 0.065);
rod("faL", W, T1, 0.055, 0.02);
rod("fbL", W, T2, 0.05, 0.018);
rod("fcL", W, T3, 0.05, 0.018);
k.shape("foreL", "bone", k.cone(0.2, 0.04, 0.004), { pos: [1.78, WY + 0.02, 0.72], rot: [70, 0, -20], group: "spike", mirror: true, min_px: 0.8, lod: [40, 1e9] });

// ---------- animation ----------
const lerp = (a, b, u) => a + (b - a) * u;
const ss = (u) => u * u * (3 - 2 * u);
const TAU = Math.PI * 2;
// wing pose for both sides. flap: shoulder lift (+ up); fold 0..1: Z-fold of arm, forearm and fingers;
// sweep: shoulder sweep (+ back); twist: + leading edge down; tip: bend of the outer wing (+ up); fan: finger spread (- wider)
function wing(o, side) {
	const { flap = 0, fold = 0, sweep = 0, twist = 0, tip = 0, fan = 0 } = o;
	const L = { arm: [twist, sweep + 45 * fold, flap], fore: [0, -100 * fold, tip], fa: [0, 110 * fold + fan, tip * 0.7], fb: [0, 85 * fold + fan * 0.5, tip * 0.5], fc: [0, 60 * fold, tip * 0.3] };
	const out = {};
	for (const [n, v] of Object.entries(L)) out[`${n}${side}`] = { rot: side === "L" ? v : [v[0], -v[1], -v[2]] };
	return out;
}
// whole pose from a few numbers. wing / wingL / wingR: see wing(); legs: [thigh, shin, foot]
function pose(o) {
	const n = o.neck ?? [0, 0, 0], ny = o.neckY ?? [0, 0, 0], t = o.tail ?? [0, 0, 0, 0], ty = o.tailY ?? [0, 0, 0, 0], lg = o.legs ?? [0, 0, 0], lgR = o.legsR ?? lg;
	const p = {
		root: { rot: [o.pitch ?? 0, o.yaw ?? 0, o.roll ?? 0], pos: [o.x ?? 0, o.y ?? 0, o.z ?? 0], scale: o.long ? [1 / Math.sqrt(o.long), 1 / Math.sqrt(o.long), o.long] : [1, 1, 1] },
		chest: r(o.chest ?? 0, 0, 0), hips: r(o.hips ?? 0, 0, 0),
		head: r(o.head ?? 0, o.headY ?? 0, o.headZ ?? 0), jaw: r(o.jaw ?? 0, 0, 0),
		thighL: r(lg[0], 0, 0), shinL: r(lg[1], 0, 0), footL: r(lg[2], 0, 0), thighR: r(lgR[0], 0, 0), shinR: r(lgR[1], 0, 0), footR: r(lgR[2], 0, 0),
		...wing({ ...o.wing, ...o.wingL }, "L"), ...wing({ ...o.wing, ...o.wingR }, "R"),
	};
	for (let i = 0; i < 3; i++) p[`neck${i + 1}`] = r(n[i], ny[i], 0);
	for (let i = 0; i < 4; i++) p[`tail${i + 1}`] = r(t[i], ty[i], 0);
	return p;
}
const K = (t, o, ease) => k.key(t, pose(o), ease ? { ease } : {});

// flap: hovering beat. Down-stroke takes 38 % of the cycle, the up-stroke folds the wing and lets the tip trail.
const DOWN = 0.38;
function hover(p, add = {}) {
	p = ((p % 1) + 1) % 1;
	const c = (ph) => Math.cos(TAU * (p - ph));
	const down = p < DOWN, s = down ? p / DOWN : (p - DOWN) / (1 - DOWN), arc = Math.sin(Math.PI * s);
	const w = down
		? { flap: lerp(56, -42, ss(s)), fold: 0, sweep: -6 - 14 * arc, twist: 14 * arc, tip: 22 * arc, fan: -6 * arc }
		: { flap: lerp(-42, 56, ss(s)), fold: 0.42 * arc, sweep: -6 + 10 * arc, twist: -18 * arc, tip: -34 * arc, fan: 0 };
	const bob = 0.14 * c(DOWN + 0.07);
	return {
		pitch: -44 + 4 * c(0.3), yaw: 0, y: bob + (add.y ?? 0), z: add.z ?? 0, x: add.x ?? 0,
		chest: 3 * c(0.25), hips: -4 * c(0.4),
		neck: [20 + 5 * c(0.5), 18 + 5 * c(0.6), 12 + 5 * c(0.7)], head: 6 + 5 * c(0.82), jaw: 5 + 3 * c(0.2),
		tail: [-8 + 9 * c(0.55), -6 + 10 * c(0.68), 6 + 11 * c(0.81), 14 + 12 * c(0.94)],
		legs: [34 + 7 * c(0.6), -22 + 8 * c(0.7), 12 * c(0.8)], legsR: [26 + 7 * c(0.66), -30 + 8 * c(0.76), 12 * c(0.86)],
		wing: w,
	};
}
const FT = 0.72, FN = 24;
k.clip("flap", { duration: FT, desc: "Hover: strong down-stroke, slower folded up-stroke, body bobbing against the wings, neck and tail trailing" },
	Array.from({ length: FN }, (_, i) => K((i / FN) * FT, hover(i / FN), "linear")));

// glide: banked toward the camera, slow roll and yaw, tips fluttering
const GT = 2.4, GN = 24;
const flutter = ["L", "R"].flatMap((sd, j) => [["fa", 4.5, 9], ["fb", 3.5, 11], ["fc", 3, 13]].map(([b, amp, freq], i) => ({ bone: `${b}${sd}`, ch: "rot.z", amp, freq, phase: 0.17 * i + 0.4 * j })));
function glide(p) {
	const sn = (ph) => Math.sin(TAU * (p - ph));
	return {
		pitch: 7 + 2 * sn(0.1), roll: 27 + 6 * sn(0), yaw: 7 * sn(0.14), x: 0.1 * sn(0.25), y: 0.07 * Math.sin(2 * TAU * p), chest: 0, hips: 2 * sn(0.2),
		neck: [10, 5, -6], neckY: [3 * sn(0.2), 4 * sn(0.26), 4 * sn(0.32)], head: -5, headY: 5 * sn(0.36), headZ: -10 - 4 * sn(0.1), jaw: 2,
		tail: [5 + 3 * sn(0.3), 3 + 4 * sn(0.4), 4 * sn(0.5), -2 + 5 * sn(0.6)], tailY: [-7 * sn(0.25), -9 * sn(0.35), -10 * sn(0.45), -11 * sn(0.55)],
		legs: [58 + 3 * sn(0.3), -52, 32], legsR: [62 + 3 * sn(0.35), -56, 32],
		wing: { flap: 9, fold: 0.05, sweep: 5, tip: -5, twist: 2 }, wingL: { flap: 9 + 3 * sn(0.05), tip: -5 + 3 * sn(0.2) }, wingR: { flap: 9 - 3 * sn(0.05), tip: -5 - 3 * sn(0.2) },
	};
}
k.clip("glide", { duration: GT, desc: "Banked glide: wings spread, slow roll and yaw, wing tips fluttering, legs tucked", osc: flutter },
	Array.from({ length: GN }, (_, i) => K((i / GN) * GT, glide(i / GN), "linear")));

// dive (in place: the game carries the sprite down and forward; the root only leans into the plunge).
// Rear up, fold, plunge, flare, then two hard beats back up to the hover position
const H = hover(0), LOW = { y: -0.054, z: 0.1 };
const tight = { flap: -22, fold: 1, sweep: 18, tip: 0 };
const RT = 1.1, BT = 0.5;
k.clip("dive", { duration: RT + 2 * BT, loop: false, desc: "Dive attack: rear up, fold the wings, plunge, flare with the talons out, two hard beats back up. Starts and ends in the first pose of flap",
	smears: [{ bone: "root", from: 0.58, to: 0.84, span: 0.035, samples: 2 }] }, [
	K(0, H),
	K(0.3, { ...H, pitch: -62, y: 0.036, z: -0.012, wing: { flap: 66, tip: 12, sweep: -10, fan: -8 }, neck: [-14, -2, 30], head: 34, jaw: 14, tail: [-22, -16, -8, 0], legs: [10, -60, 30] }, "out"),
	K(0.4, { ...H, pitch: -66, y: 0.045, z: -0.018, wing: { flap: 70, tip: 16, sweep: -12, fan: -10 }, neck: [-18, -4, 32], head: 38, jaw: 18, tail: [-26, -18, -8, 2], legs: [6, -64, 30] }, "inout"),
	K(0.53, { pitch: 38, y: 0.036, z: 0.0, wing: tight, neck: [8, 4, -6], head: -4, jaw: 2, tail: [8, 6, 4, 0], legs: [70, -40, 40] }, "in3"),
	K(0.58, { pitch: 50, y: 0.012, z: 0.018, long: 1.1, wing: tight, neck: [6, 2, -6], head: -6, jaw: 4, tail: [4, 2, 0, 0], legs: [78, -40, 40] }, "linear"),
	K(0.8, { pitch: 52, y: -0.168, z: 0.09, long: 1.2, wing: { ...tight, flap: -26 }, neck: [4, 0, -6], head: -8, jaw: 10, tail: [2, 0, 0, 0], legs: [80, -40, 40] }, "in"),
	K(0.87, { pitch: -46, y: -0.204, z: 0.114, long: 0.9, wing: { flap: 18, twist: -28, tip: 28, fan: -10, sweep: -8 }, neck: [30, 22, 10], head: 14, jaw: 36, tail: [22, 16, 10, 6], legs: [-58, 26, -34] }, "out"),
	K(0.97, { pitch: -56, y: -0.216, z: 0.12, wing: { flap: 50, twist: -10, tip: -14, fan: -4 }, neck: [24, 20, 14], head: 10, jaw: 22, tail: [-4, 4, 12, 18], legs: [-30, 0, -10] }, "out"),
	...Array.from({ length: 24 }, (_, i) => {
		const u = i / 24, v = Math.min(1, u * 1.15);
		return K(RT + u * 2 * BT, hover(u * 2, { y: lerp(LOW.y, 0, ss(v)), z: lerp(LOW.z, 0, ss(v)) }), i ? "linear" : "inout");
	}),
	K(RT + 2 * BT, H, "linear"),
]);

export default k.asset;
