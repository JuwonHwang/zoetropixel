// Field tables of the asset document (engine/src/spec.rs) and the form built from them.
// Each entry names one document field, the control that edits it, its unit and range. A field the engine fills in
// when it is left out shows the engine's value (engine-fields.json, generated from spec.rs studio_fields); `def` in
// a table is only the value a required or automatic field starts from.
// The tables only describe the existing schema: no field is added to or removed from the document.
import { h } from "../state.js";
import ENGINE from "./engine-fields.json";
import { t } from "../../i18n/i18n.js";
import { cur, edit, KINDS, ST } from "./core.js";
import { num, slider, vec, seg, select, check, text, color, row, ibtn, pointsEditor } from "./widgets.js";

const U = "u"; // model units (the frame spans view.size units)
export const PRIM_NAME = { sphere: "Sphere", ellipsoid: "Ellipsoid", box: "Box", capsule: "Capsule", cone: "Cone", torus: "Torus", bezier: "Curved tube", lathe: "Lathe", extrude: "Extrusion" };
export const PRIM_DEFAULT = {
	sphere: { type: "sphere", r: 0.3 },
	ellipsoid: { type: "ellipsoid", r: [0.3, 0.4, 0.3] },
	box: { type: "box", size: [0.5, 0.5, 0.5], round: 0.04 },
	capsule: { type: "capsule", a: [0, 0, 0], b: [0, 0.5, 0], ra: 0.15, rb: 0.12 },
	cone: { type: "cone", h: 0.5, r1: 0.25, r2: 0.05, round: 0.02 },
	torus: { type: "torus", r: 0.3, tube: 0.08 },
	bezier: { type: "bezier", a: [0, 0, 0], b: [0.2, 0.3, 0], c: [0, 0.6, 0], ra: 0.1, rb: 0.05 },
	lathe: { type: "lathe", profile: [[0, 0], [0.3, 0.1], [0.25, 0.5], [0, 0.6]], round: 0.02, smooth: 2 },
	extrude: { type: "extrude", points: [[-0.3, 0], [0.3, 0], [0.2, 0.5], [-0.2, 0.5]], depth: 0.08, round: 0.02, bevel: 0, smooth: 0 },
};
const R = (k, label, o = {}) => ({ k, label, type: "num", step: 0.01, min: 0, unit: U, ...o });
const P3 = (k, label, o = {}) => ({ k, label, type: "vec", step: 0.01, unit: U, def: [0, 0, 0], ...o });
export const PRIM_FIELDS = {
	sphere: [R("r", "Radius", { req: true })],
	ellipsoid: [P3("r", "Radii", { req: true, def: [0.3, 0.3, 0.3], min: 0 })],
	box: [P3("size", "Size", { req: true, def: [0.5, 0.5, 0.5], min: 0 }), R("round", "Corner radius")],
	capsule: [P3("a", "Start", { req: true }), P3("b", "End", { req: true }), R("ra", "Start radius", { req: true }), R("rb", "End radius", { opt: true, def: 0.1, auto: "Same as start" })],
	cone: [R("h", "Height", { req: true }), R("r1", "Bottom radius", { req: true }), R("r2", "Top radius", { req: true }), R("round", "Corner radius")],
	torus: [R("r", "Ring radius", { req: true }), R("tube", "Tube radius", { req: true })],
	bezier: [P3("a", "Start", { req: true }), P3("b", "Control point", { req: true }), P3("c", "End", { req: true }), R("ra", "Start radius", { req: true }), R("rb", "End radius", { opt: true, def: 0.1, auto: "Same as start" })],
	lathe: [{ k: "profile", label: "Profile", type: "points", mirror: true, labels: ["R", "Y"], min: 2, req: true }, R("round", "Corner radius"), { k: "smooth", label: "Smoothing", type: "seg", options: [[0, "Off"], [1, "1"], [2, "2"], [3, "3"]], hint: "Subdivides the profile as a spline" }],
	extrude: [{ k: "points", label: "Outline", type: "points", closed: true, labels: ["X", "Y"], min: 3, req: true }, R("depth", "Half depth", { req: true }), R("round", "Corner radius"), R("bevel", "Bevel", { hint: "Thins the shape toward its outline (blades)" }), { k: "smooth", label: "Smoothing", type: "seg", options: [[0, "Off"], [1, "1"], [2, "2"], [3, "3"]] }],
};
export const SHAPE_PLACE = [
	{ k: "bone", label: "Bone", type: "bone", req: true, structural: true },
	P3("pos", "Position"),
	{ k: "rot", label: "Rotation", type: "vec", step: 1, unit: "°" },
	{ k: "scale", label: "Scale", type: "num", step: 0.01, min: 0.01, unit: "×" },
];
export const SHAPE_COMBINE = [
	{ k: "op", label: "Operation", type: "seg", options: [["add", "Add"], ["sub", "Subtract"], ["int", "Intersect"]] },
	{ k: "group", label: "Group", type: "group", hint: "Shapes of one group merge smoothly; groups meet with a hard edge" },
	{ k: "blend", label: "Blend radius", type: "num", step: 0.005, min: 0, unit: U, opt: true, def: 0.05, auto: "From group" },
	{ k: "part", label: "Outline part", type: "text", opt: true, def: "", auto: "Same as group", hint: "Inner lines are drawn between different parts" },
];
export const SHAPE_DEFORM = [
	{ k: "bend", label: "Bend", type: "num", step: 1, unit: "°/u" },
	{ k: "twist", label: "Twist", type: "num", step: 1, unit: "°/u" },
	{ k: "inflate", label: "Inflate", type: "num", step: 0.005, unit: U },
	{ k: "mirror", label: "Mirror", type: "bool", hint: "Also placed reflected across X = 0, on the bone with the opposite L / R suffix" },
];
export const SHAPE_PIXEL = [
	{ k: "min_px", label: "Minimum thickness", type: "num", step: 0.1, min: 0, unit: "px", hint: "The shape stays at least this thick at small sizes" },
	{ k: "lod", label: "Visible at sizes", type: "vec", labels: ["≥", "≤"], step: 1, min: 0, unit: "px", big: true },
	{ k: "landmark", label: "Landmark block", type: "vec", labels: ["W", "H"], step: 1, int: true, min: 1, unit: "px", opt: true, def: [1, 1], auto: "Off", hint: "The shape takes exactly this block of pixels (eyes, small marks)" },
	{ k: "landmark_max", label: "Landmark up to", type: "num", step: 1, int: true, min: 0, unit: "px", opt: true, def: 48, auto: "Up to 48 px", when: (s) => !!s.landmark },
	{ k: "priority", label: "Priority", type: "num", step: 1, int: true, hint: "A higher value wins a pixel with fewer samples" },
	{ k: "shadow", label: "Shadows", type: "bool", hint: "Casts and receives shadows" },
];
export const PATTERN_FIELDS = [
	{ k: "size", label: "Size", type: "num", step: 0.01, min: 0.001, unit: U, req: true, def: 0.1 },
	{ k: "amp", label: "Depth", type: "num", step: 0.005, unit: U, req: true, def: 0.02 },
	{ k: "axis", label: "Direction", type: "vec", step: 0.05, opt: true, def: [0, 1, 0], auto: "Y axis" },
];
export const REGION_FIELDS = [
	{ k: "material", label: "Material", type: "mat", req: true },
	{ k: "size", label: "Size", type: "num", step: 0.01, min: 0.001, unit: U },
	{ k: "offset", label: "Offset", type: "num", step: 0.01, unit: U },
	{ k: "axis", label: "Direction", type: "vec", step: 0.05, opt: true, def: [0, 1, 0], auto: "Automatic" },
	{ k: "threshold", label: "Coverage", type: "num", step: 0.01, opt: true, def: 0.5, auto: "Automatic" },
];
export const REPEAT_FIELDS = {
	radial: [{ k: "n", label: "Copies", type: "num", step: 1, int: true, min: 1, max: 64, req: true, def: 4 }, { k: "axis", label: "Axis", type: "seg", options: [["x", "X"], ["y", "Y"], ["z", "Z"]] }, P3("center", "Center"), { k: "angle", label: "Total angle", type: "num", step: 1, unit: "°", opt: true, def: 360, auto: "Full turn" }],
	linear: [{ k: "n", label: "Copies", type: "num", step: 1, int: true, min: 1, max: 64, req: true, def: 3 }, P3("step", "Step", { req: true, def: [0, 0.2, 0] }), { k: "scale", label: "Scale per copy", type: "num", step: 0.01, min: 0.01, unit: "×" }],
};
export const MATERIAL_BASIC = [
	{ k: "color", label: "Color", type: "color", req: true },
	{ k: "kind", label: "Surface", type: "select", options: KINDS.map((k) => [k, k]), hint: "Sets the thresholds and rules of the tone ramp" },
	{ k: "emission", label: "Emission", type: "slider", min: 0, max: 1, step: 0.05 },
	{ k: "gloss", label: "Gloss", type: "slider", min: 0, max: 1, step: 0.05, opt: true, def: 1, auto: "Full (1)" },
	{ k: "contrast", label: "Tone contrast", type: "slider", min: 0.4, max: 1.8, step: 0.05, opt: true, def: 1, auto: "From style" },
	{ k: "round", label: "Roundness", type: "slider", min: 0, max: 0.7, step: 0.05, opt: true, def: 0.3, auto: "Off", hint: "Shades the shape as if it were rounder" },
];
export const MATERIAL_ADV = [
	{ k: "shadow_hue", label: "Shadow hue", type: "slider", min: 0, max: 359, step: 1, unit: "°", opt: true, def: 265, auto: "From style" },
	{ k: "light_hue", label: "Light hue", type: "slider", min: 0, max: 359, step: 1, unit: "°", opt: true, def: 75, auto: "From style" },
	{ k: "outline", label: "Outline color", type: "color", opt: true, def: "#1a1423", auto: "From ramp" },
	{ k: "dither", label: "Dither", type: "bool" },
];
export const BONE_FIELDS = [
	P3("pos", "Joint", { req: true }),
	P3("tip", "Tip", { opt: true, def: [0, -1, 0], seed: (b) => [b.pos?.[0] ?? 0, (b.pos?.[1] ?? 0) - 1, b.pos?.[2] ?? 0], auto: "1 below joint", hint: "End of the bone; used by IK and springs" }),
];
export const SPRING_FIELDS = [
	{ k: "bone", label: "Bone", type: "bone", req: true },
	{ k: "stiffness", label: "Stiffness", type: "num", step: 5, min: 0 },
	{ k: "damping", label: "Damping", type: "num", step: 0.5, min: 0 },
	{ k: "gravity", label: "Gravity", type: "num", step: 0.1 },
	{ k: "limit", label: "Limit", type: "num", step: 1, min: 0, max: 180, unit: "°", hint: "Largest deviation from the animated direction" },
];
export const IK_FIELDS = [
	{ k: "upper", label: "Upper bone", type: "bone", req: true },
	{ k: "lower", label: "Lower bone", type: "bone", req: true },
	{ k: "pole", label: "Bend toward", type: "vec", step: 0.1, opt: true, def: [0, 0, 1], auto: "Automatic" },
	{ k: "end", label: "End bone", type: "bone", opt: true, auto: "None", hint: "Keeps the orientation its keys give it (foot, hand)" },
];
export const CLIP_FIELDS = [
	{ k: "desc", label: "Description", type: "text" },
	{ k: "duration", label: "Length", type: "num", step: 0.05, min: 0.05, unit: "s", req: true, },
	{ k: "loop", label: "Loop", type: "bool" },
	{ k: "on", label: "Pose every", type: "seg", options: [[1, "1"], [2, "2"], [3, "3"], [4, "4"]], zero: 1, hint: "Output frames per pose (2 = on twos). Springs, trails and particles still run every frame" },
];
const CH = ["rot.x", "rot.y", "rot.z", "pos.x", "pos.y", "pos.z", "stretch"];
const T = (k, label, o = {}) => ({ k, label, type: "num", step: 0.01, min: 0, unit: "s", ...o });
export const EFFECTS = {
	osc: { name: "Oscillations", one: "Oscillation", title: (x) => `${x.bone} · ${x.ch}`, make: (d) => ({ bone: d.bones[0].name, ch: "rot.z", amp: 5, freq: 1, phase: 0 }), fields: [{ k: "bone", label: "Bone", type: "bone", req: true }, { k: "ch", label: "Channel", type: "select", options: CH.map((c) => [c, c]), req: true }, { k: "amp", label: "Amplitude", type: "num", step: 0.1, req: true }, { k: "freq", label: "Cycles per clip", type: "num", step: 0.5, hint: "Whole numbers keep a loop closed" }, { k: "phase", label: "Phase", type: "num", step: 0.05 }] },
	smears: { name: "Smears", one: "Smear", title: (x) => x.bone, span: (x) => [x.from, x.to], make: (d, tp) => ({ bone: d.bones[0].name, from: tp, to: tp + 0.1, span: 0.04, samples: 4 }), fields: [{ k: "bone", label: "Bone", type: "bone", req: true }, T("from", "From", { req: true }), T("to", "To", { req: true }), T("span", "Reach", { step: 0.005, hint: "How many seconds back the swept shape reaches" }), { k: "samples", label: "Samples", type: "num", step: 1, int: true, min: 1, max: 16 }] },
	trails: { kind: "fx", name: "Trails", one: "Trail", title: (x) => `${x.bone} · ${x.material}`, span: (x) => [x.from, x.to], make: (d, tp) => ({ bone: d.bones[0].name, a: [0, 0, 0], b: [0, 0.5, 0], from: tp, to: tp + 0.15, life: 0.1, material: Object.keys(d.materials)[0], width: 0.06 }), fields: [{ k: "bone", label: "Bone", type: "bone", req: true }, P3("a", "Edge start", { req: true }), P3("b", "Edge end", { req: true }), T("from", "From", { req: true }), T("to", "To", { req: true }), T("life", "Life"), { k: "material", label: "Material", type: "mat", req: true }, { k: "width", label: "Width", type: "num", step: 0.01, min: 0, unit: U }] },
	bursts: { kind: "fx", name: "Particles", one: "Particle burst", title: (x) => `${x.t}s · ${x.n} · ${x.material}`, span: (x) => [x.t, x.t + (x.span ?? 0)], make: (d, tp) => ({ t: tp, pos: [0, 0.5, 0], n: 8, dir: [0, 1, 0], speed: 1, spread: 1, gravity: 0, life: 0.4, size: 0.08, material: Object.keys(d.materials)[0], seed: 1 }), fields: [T("t", "Time", { req: true }), T("span", "Emit for", { hint: "0 = one burst" }), { k: "bone", label: "Bone", type: "bone", opt: true, auto: "None" }, P3("pos", "Position"), { k: "n", label: "Count", type: "num", step: 1, int: true, min: 1, max: 256, req: true }, { k: "dir", label: "Direction", type: "vec", step: 0.1 }, { k: "speed", label: "Speed", type: "num", step: 0.1, unit: "u/s" }, { k: "spread", label: "Spread", type: "slider", min: 0, max: 1, step: 0.05 }, { k: "gravity", label: "Gravity", type: "num", step: 0.1 }, { k: "drag", label: "Drag", type: "num", step: 0.1, min: 0 }, T("life", "Life"), { k: "size", label: "Size", type: "num", step: 0.01, min: 0, unit: U }, { k: "material", label: "Material", type: "mat", req: true }, { k: "floor", label: "Floor height", type: "num", step: 0.05, unit: U, opt: true, def: 0, auto: "None" }, { k: "seed", label: "Seed", type: "num", step: 1, int: true, min: 0 }] },
};
// FX assets of the project (ST.project.fx) placed in the clip: models only; plays once from `t`
const fxOf = (rel) => ST.project?.fx.find((f) => f.rel === rel);
const fxLength = (x) => { const c = fxOf(x.use)?.clips ?? {}; return c[x.clip ?? Object.keys(c)[0]] ?? 0; };
// Effect kinds an asset edits: `kind` "fx" (trails, particles) only in FX assets, "model" only in models
export const effectsFor = (d) => Object.keys(EFFECTS).filter((ek) => !EFFECTS[ek].kind || EFFECTS[ek].kind === (d.kind === "fx" ? "fx" : "model"));
EFFECTS.fx = {
	kind: "model", name: "Placed FX", one: "FX",
	title: (x) => `${x.t}s · ${fxOf(x.use)?.name ?? x.use}${x.bone ? ` · ${x.bone}` : ""}`,
	span: (x) => [x.t, x.t + fxLength(x)],
	can: () => !!ST.project?.fx.length,
	// why the engine leaves a placement out (fx::assemble), or null
	problem: (x, d) => (!fxOf(x.use) ? "The FX asset {name} is not in the project." : x.clip && !(x.clip in fxOf(x.use).clips) ? "The FX asset has no clip {clip}." : x.bone && !d.bones.some((b) => b.name === x.bone) ? "The model has no bone {bone}." : null),
	make: (d, tp) => ({ use: ST.project.fx[0].rel, bone: d.bones[0].name, pos: [...d.bones[0].pos], t: tp }),
	fields: [{ k: "use", label: "FX asset", type: "fxasset", req: true }, { k: "clip", label: "Clip", type: "fxclip", opt: true, auto: "First" }, T("t", "Start", { req: true }), { k: "bone", label: "Bone", type: "bone", opt: true, auto: "None" }, P3("pos", "Position"), { k: "rot", label: "Rotation", type: "vec", step: 1, unit: "°", def: [0, 0, 0] }, { k: "scale", label: "Scale", type: "num", step: 0.05, min: 0.01, unit: "×", def: 1 }, { k: "seed", label: "Seed", type: "num", step: 1, int: true, min: 0, def: 0 }],
};
export const POSE_FIELDS = [
	{ k: "rot", label: "Rotation", type: "vec", step: 1, unit: "°", opt: true, def: [0, 0, 0], auto: "—" },
	{ k: "pos", label: "Offset", type: "vec", step: 0.01, unit: U, opt: true, def: [0, 0, 0], auto: "—" },
	{ k: "scale", label: "Scale", type: "vec", step: 0.01, unit: "×", opt: true, def: [1, 1, 1], auto: "—" },
	{ k: "stretch", label: "Stretch", type: "num", step: 0.01, min: 0.05, unit: "×", opt: true, def: 1, auto: "—", hint: "Lengthens the bone and thins it to keep the volume" },
];
export const IKKEY_FIELDS = [P3("pos", "Target", { req: true }), { k: "w", label: "Weight", type: "slider", min: 0, max: 1, step: 0.05 }];

// The engine's values for fields left out (engine-fields.json): put in as `def` of the fields that are not automatic
const D = ENGINE.defaults;
const withEngine = (defs, section) => defs.forEach((d) => !d.opt && section && d.k in section && (d.def = section[d.k]));
for (const [k, defs] of Object.entries(PRIM_FIELDS)) withEngine(defs, D.prim[k]);
for (const defs of [SHAPE_PLACE, SHAPE_COMBINE, SHAPE_DEFORM, SHAPE_PIXEL]) withEngine(defs, D.shape);
withEngine(REGION_FIELDS, D.region);
for (const [k, defs] of Object.entries(REPEAT_FIELDS)) withEngine(defs, D.repeat[k]);
withEngine(MATERIAL_BASIC, D.material);
withEngine(MATERIAL_ADV, D.material);
withEngine(SPRING_FIELDS, D.spring);
withEngine(CLIP_FIELDS, D.clip);
for (const [k, e] of Object.entries(EFFECTS)) withEngine(e.fields, D[k]);
withEngine(IKKEY_FIELDS, D.ikkey);

const clone = (v) => (v && typeof v === "object" ? structuredClone(v) : v);
// Rows for the fields of one object in the document. get(doc) returns that object (looked up again inside each undo step).
export function form(get, defs, base, o = {}) {
	const doc = cur()?.doc;
	const obj = doc && get(doc);
	if (!obj) return [];
	return defs.filter((d) => !d.when || d.when(obj)).map((d) => {
		const v = obj[d.k], has = v !== undefined && v !== null;
		const set = (val, structural = false) => edit((dd) => { const x = get(dd); if (!x) return; if (val === undefined) delete x[d.k]; else x[d.k] = val; }, { key: `${base}.${d.k}`, structural: structural || !!d.structural });
		const label = t(d.label);
		if (d.opt && !has) return row(label, h("button", { type: "button", className: "zs-auto", title: t("Set a value"), onclick: () => set(clone(d.type === "bone" ? doc.bones[0].name : d.seed ? d.seed(obj ?? get(doc)) : d.def), true) }, t(d.auto ?? "Automatic")), { hint: d.hint && t(d.hint), cls: "auto" });
		const val = has ? v : clone(d.def);
		let c;
		const common = { step: d.step, min: d.min, max: d.max, unit: d.unit, def: d.def, int: d.int };
		if (d.type === "num") c = num(d.zero !== undefined && !val ? d.zero : val, (x) => set(x), common);
		else if (d.type === "slider") c = slider(val, (x) => set(x), common);
		else if (d.type === "vec") c = vec(d.big ? val.map((x) => (x > 1e6 ? 9999 : x)) : val, (nv) => set(d.big ? nv.map((x, i) => (i === 1 && x >= 9999 ? 1e9 : x)) : nv), { ...common, labels: d.labels, live: d.big ? undefined : () => get(cur()?.doc)?.[d.k] });
		else if (d.type === "bool") c = check(val, (x) => set(x));
		else if (d.type === "seg") c = seg(d.zero !== undefined && !val ? d.zero : val, d.options.map(([a, b]) => [a, t(b)]), (x) => set(typeof d.options[0][0] === "number" ? +x : x, true));
		else if (d.type === "select") c = select(val, d.options.map(([a, b]) => [a, t(b)]), (x) => set(x, true));
		else if (d.type === "color") c = color(val, (x) => set(x));
		else if (d.type === "text") c = text(val, (x) => set(x, true));
		else if (d.type === "bone") c = select(val, doc.bones.map((b) => b.name), (x) => set(x, true));
		else if (d.type === "fxasset") c = select(val, [...(ST.project?.fx ?? []).map((f) => [f.rel, f.name]), ...(fxOf(val) ? [] : [[val, val]])], (x) => set(x, true));
		else if (d.type === "fxclip") c = select(val, [...new Set([...Object.keys(fxOf(obj.use)?.clips ?? {}), val])], (x) => set(x, true));
		else if (d.type === "mat") c = h("span", { className: "zs-matref" }, h("i", { className: "sw", style: `background:${doc.materials[val]?.color ?? "transparent"}` }), select(val, Object.keys(doc.materials), (x) => set(x, true)), o.gotoMat ? ibtn("pencil", t("Edit this material"), () => o.gotoMat(val)) : null);
		else if (d.type === "group") c = h("span", { className: "zs-matref" }, select(val, [...new Set([...Object.keys(doc.groups ?? {}), ...doc.shapes.map((s) => s.group ?? "body"), val])].sort(), (x) => set(x, true)), ibtn("plus", t("New group"), o.newGroup));
		else if (d.type === "points") return h("div", { className: "zs-row tall" }, h("span", { className: "lb" }, label), pointsEditor(val, (pts) => set(pts), d));
		const clear = d.opt ? ibtn("x", t("Clear: {auto}", { auto: t(d.auto ?? "Automatic") }), () => set(undefined, true), { cls: "clr" }) : null;
		return row(label, [c, clear], { hint: d.hint && t(d.hint), cls: d.type === "vec" ? "wide" : "" });
	});
}
