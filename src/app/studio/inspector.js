// Right panel: properties of what is selected in the current workspace, grouped; advanced groups start closed.
import { h, put, BUILTIN_PALETTES } from "../state.js";
import { t } from "../../i18n/i18n.js";
import { ST, bus, cur, curClip, edit, savePrefs, styleNow, styleSource, setStyle, STYLE_DEFAULT, overrides, keepOverrides, dropOverrides, SIZES, EASES, CAMERA_KEYS, fmt, poseToFrame, frameToPose, isDirty, expClips } from "./core.js";
import { invalidate, seek } from "./engine.js";
import { num, slider, vec, seg, select, check, text, color, row, section, ibtn, icon, popup, empty, easeCurve, pointsEditor, contextMenu } from "./widgets.js";
import { form, PRIM_NAME, PRIM_DEFAULT, PRIM_FIELDS, SHAPE_PLACE, SHAPE_COMBINE, SHAPE_DEFORM, SHAPE_PIXEL, PATTERN_FIELDS, REGION_FIELDS, REPEAT_FIELDS, MATERIAL_BASIC, MATERIAL_ADV, BONE_FIELDS, SPRING_FIELDS, IK_FIELDS, CLIP_FIELDS, EFFECTS, POSE_FIELDS, IKKEY_FIELDS } from "./schema.js";
import * as ops from "./ops.js";
import { selectKey, duplicateKey, canDuplicateKey, deleteKey, addKeyAtPlayhead } from "./timeline.js";

let root = null, A = {};
export const setInspectorActions = (a) => (A = a);
const title = (ic, name, sub, acts) => h("div", { className: "zs-ins-title" }, icon(ic, 14), h("b", {}, name), sub ? h("em", {}, sub) : null, h("span", { className: "grow" }), acts ?? null);
const nameField = (value, rename) => text(value, (v) => (rename(v) === false ? bus.paint("inspector") : bus.paint("inspector", "left", "timeline", "header")));
const btn = (label, onclick, o = {}) => h("button", { type: "button", className: `small${o.cls ? ` ${o.cls}` : ""}`, disabled: !!o.disabled, title: o.title, onclick }, o.icon ? icon(o.icon, 12) : null, label);

// ---------- Model: shape, bone, asset ----------
// A part of a shape that is either absent or one of several types (surface pattern, color region, copies)
function variant(label, get, key, types, fieldsOf, make, base) {
	const obj = get(cur().doc)?.[key];
	const pick = select(obj?.type ?? "", [["", t("None")], ...types.map((x) => [x, t(x)])], (v) => edit((d) => { const s = get(d); if (!v) delete s[key]; else s[key] = s[key] && fieldsOf(v) === fieldsOf(s[key].type) ? { ...s[key], type: v } : make(v, d); }, { structural: true }));
	return [row(label, pick), obj ? h("div", { className: "zs-sub" }, form((d) => get(d)?.[key], fieldsOf(obj.type), `${base}.${key}`, { gotoMat: A.gotoMaterial })) : null];
}
function shapeInspector(d, i) {
	const s = d.shapes[i];
	const get = (dd) => dd.shapes[i];
	const base = `shape.${i}`;
	const grp = s.group ?? "body";
	return [
		title("shape", ops.shapeLabel(s, i), `${i + 1} / ${d.shapes.length}`, [ibtn("copy", `${t("Duplicate")} (⌘D)`, () => ops.duplicateShape(i)), ibtn("trash", t("Delete"), () => ops.deleteShape(i), { disabled: d.shapes.length < 2 })]),
		section("shape.form", t("Shape"), [
			row(t("Name"), text(s.name ?? "", (v) => edit((dd) => (get(dd).name = v), { structural: true }))),
			row(t("Primitive"), select(s.prim.type, Object.entries(PRIM_NAME).map(([k, n]) => [k, t(n)]), (v) => edit((dd) => (get(dd).prim = structuredClone(PRIM_DEFAULT[v])), { structural: true }))),
			form((dd) => get(dd)?.prim, PRIM_FIELDS[s.prim.type], `${base}.prim`),
		]),
		section("shape.place", t("Placement"), form(get, SHAPE_PLACE, base)),
		section("shape.surface", t("Surface"), [
			form(get, [{ k: "material", label: "Material", type: "mat", req: true }], base, { gotoMat: A.gotoMaterial }),
			variant(t("Second color"), get, "region", ["stripes", "spots", "above", "below", "front", "noise"], () => REGION_FIELDS, (v, dd) => ({ type: v, material: Object.keys(dd.materials).find((m) => m !== get(dd).material) ?? get(dd).material, size: 0.2 }), base),
			variant(t("Relief"), get, "pattern", ["scales", "plates", "fur", "noise", "ridges"], () => PATTERN_FIELDS, (v) => ({ type: v, size: 0.1, amp: 0.02 }), base),
		]),
		section("shape.combine", t("Combine"), [
			form(get, SHAPE_COMBINE, base, { newGroup: () => A.prompt(t("New group"), "", (name) => name && edit((dd) => ((dd.groups ??= {}), (dd.groups[name] ??= { blend: 0.05 }), (get(dd).group = name)), { structural: true })) }),
			row(t("Group blend"), num(d.groups?.[grp]?.blend ?? 0, (v) => edit((dd) => ((dd.groups ??= {}), (dd.groups[grp] = { ...(dd.groups[grp] ?? {}), blend: v })), { key: `group.${grp}` }), { step: 0.005, min: 0, unit: "u", def: 0 }), { hint: t("Smooth-union radius between the shapes of group {g}", { g: grp }) }),
		]),
		section("shape.deform", t("Deform and copies"), [form(get, SHAPE_DEFORM, base), variant(t("Repeat"), get, "repeat", ["radial", "linear"], (v) => REPEAT_FIELDS[v], (v) => (v === "radial" ? { type: v, n: 4, axis: "y", center: [0, 0, 0] } : { type: v, n: 3, step: [0, 0.2, 0], scale: 1 }), base)], { closed: !(s.bend || s.twist || s.inflate || s.mirror || s.repeat) }),
		section("shape.pixel", t("Small-size rules"), form(get, SHAPE_PIXEL, base), { closed: !(s.min_px || s.landmark || s.priority) }),
	];
}
function springBlock(d, si, withBone) {
	return h("div", { className: "zs-card" }, h("div", { className: "zs-card-head" }, h("b", {}, withBone ? d.springs[si].bone : t("Spring")), h("span", { className: "grow" }), ibtn("trash", t("Remove"), () => edit((dd) => dd.springs.splice(si, 1), { structural: true }))), form((dd) => dd.springs?.[si], withBone ? SPRING_FIELDS : SPRING_FIELDS.slice(1), `spring.${si}`));
}
function boneInspector(d, i) {
	const b = d.bones[i];
	const get = (dd) => dd.bones[i];
	const banned = ops.descendants(d, b.name);
	const springs = (d.springs ?? []).map((s, si) => [s, si]).filter(([s]) => s.bone === b.name);
	const shapes = ops.shapesOf(d, b.name);
	const refs = ops.boneRefs(d, b.name);
	return [
		title("bone", b.name, b.parent ? `← ${b.parent}` : t("Root"), [ibtn("plus", t("Add child bone"), ops.addBone), ibtn("trash", refs.length ? t("Delete (used by {what})", { what: refs.map((r) => t(r)).join(", ") }) : t("Delete"), () => ops.deleteBone(i), { disabled: !!refs.length || d.bones.length < 2 })]),
		section("bone.form", t("Bone"), [
			row(t("Name"), nameField(b.name, (v) => ops.renameBone(b.name, v))),
			row(t("Parent"), select(b.parent ?? "", [["", t("None (root)")], ...d.bones.slice(0, i).filter((x) => !banned.has(x.name)).map((x) => x.name)], (v) => edit((dd) => (get(dd).parent = v || null), { structural: true }))),
			form(get, BONE_FIELDS, `bone.${i}`),
		]),
		section("bone.shapes", t("Shapes on this bone"), shapes.map(([s, si]) => h("button", { type: "button", className: "zs-link-row", onclick: () => A.select("shape", si) }, icon("shape", 12), h("span", {}, ops.shapeLabel(s, si)), h("i", { className: "sw", style: `background:${d.materials[s.material]?.color}` }))), { count: shapes.length }),
		section("bone.spring", t("Spring"), [springs.map(([, si]) => springBlock(d, si, false)), springs.length ? null : empty(t("No spring on this bone"), btn(t("Add spring"), () => edit((dd) => (dd.springs ??= []).push({ bone: b.name, stiffness: 120, damping: 10, gravity: 0, limit: 60 }), { structural: true })))], { closed: !springs.length, keepEmpty: true }),
		section("bone.lod", t("Scale by sprite size"), [
			(b.lod_scale ?? []).length ? pointsEditor(b.lod_scale, (pts) => edit((dd) => (get(dd).lod_scale = pts), { key: `bone.${i}.lod` }), { labels: ["px", "×"], min: 0 }) : empty(t("Same scale at every size")),
			h("div", { className: "zs-btns" }, btn(t("Add size"), () => edit((dd) => (get(dd).lod_scale = [...(get(dd).lod_scale ?? []), [(get(dd).lod_scale ?? []).length ? 128 : 16, 1]]), { structural: true })), (b.lod_scale ?? []).length ? btn(t("Clear"), () => edit((dd) => (get(dd).lod_scale = []), { structural: true })) : null),
		], { closed: !(b.lod_scale ?? []).length, keepEmpty: true }),
	];
}
function assetInspector(a) {
	const d = a.doc;
	const groups = [...new Set([...Object.keys(d.groups ?? {}), ...d.shapes.map((s) => s.group ?? "body")])].sort();
	return [
		title("box", d.name, a.builtin ? t("Built-in") : null),
		section("asset.info", t("Asset"), [
			row(t("Name"), text(d.name, (v) => v.trim() && edit((dd) => (dd.name = v.trim()), { structural: true })), { hint: t("Name of the exported files") }),
			row(t("Description"), text(d.desc ?? "", (v) => edit((dd) => (dd.desc = v), {}))),
			h("div", { className: "zs-stats" }, [["bones", d.bones.length], ["shapes", d.shapes.length], ["materials", Object.keys(d.materials).length], ["animations", Object.keys(d.clips ?? {}).length]].map(([k, n]) => h("span", {}, h("b", {}, String(n)), t(k)))),
		]),
		section("asset.frame", t("Frame"), [
			row(t("Frame span"), num(d.view.size, (v) => edit((dd) => (dd.view.size = v), { key: "view.size" }), { step: 0.05, min: 0.05, unit: "u" }), { hint: t("Model units covered by one side of the square sprite frame") }),
			row(t("Pivot"), vec(d.view.pivot ?? [0.5, 0.9], (v) => edit((dd) => (dd.view.pivot = v), { key: "view.pivot" }), { step: 0.01, min: 0, max: 1, labels: ["X", "Y"], def: [0.5, 0.9] }), { hint: t("Where the model origin sits in the frame: 0.5, 0.9 is centered near the bottom"), cls: "wide" }),
		]),
		section("asset.groups", t("Groups"), groups.map((g) => row(g, num(d.groups?.[g]?.blend ?? 0, (v) => edit((dd) => ((dd.groups ??= {}), (dd.groups[g] = { ...(dd.groups[g] ?? {}), blend: v })), { key: `group.${g}` }), { step: 0.005, min: 0, unit: "u", def: 0 }), { hint: t("Smooth-union radius between the shapes of group {g}", { g }) })), { count: groups.length }),
		section("asset.ik", t("IK chains"), [(d.ik ?? []).map((k, ki) => h("div", { className: "zs-card" }, h("div", { className: "zs-card-head" }, h("b", {}, k.name), h("span", { className: "grow" }), ibtn("trash", t("Remove"), () => ops.deleteIk(ki))), row(t("Name"), nameField(k.name, (v) => ops.renameIk(ki, v))), form((dd) => dd.ik?.[ki], IK_FIELDS, `ik.${ki}`))), h("div", { className: "zs-btns" }, btn(t("Add IK chain"), () => ops.addIk(), { disabled: d.bones.length < 2 }))], { closed: true, count: (d.ik ?? []).length, keepEmpty: true }),
		section("asset.springs", t("Springs"), [(d.springs ?? []).map((s, si) => springBlock(d, si, true)), h("div", { className: "zs-btns" }, btn(t("Add spring"), () => edit((dd) => (dd.springs ??= []).push({ bone: dd.bones.at(-1).name, stiffness: 120, damping: 10, gravity: 0, limit: 60 }), { structural: true })))], { closed: true, count: (d.springs ?? []).length, keepEmpty: true }),
	];
}

// ---------- Style ----------
const STYLE_ROWS = {
	outline: { label: "Outline", type: "seg", options: [["outer", "Outside"], ["inner", "Inside"], ["none", "None"]] },
	outline_color: { label: "Outline color", type: "seg", options: [["selout", "Selective", "Lighter on lit edges"], ["ramp", "Material", "Taken from each material's ramp"], ["dark", "Dark", "One dark color"]] },
	outline_dark: { label: "Dark outline", type: "color" },
	inner_lines: { label: "Inner lines", type: "seg", options: [["auto", "Auto"], ["on", "On"], ["off", "Off"]], hint: "Lines between parts where depth changes and colors are close" },
	bands: { label: "Tones", type: "seg", options: [[0, "Auto"], [2, "2"], [3, "3"], [4, "4"], [5, "5"]], hint: "Most ramp steps a material may use. Auto picks 3 to 5 from the sprite size" },
	hue_shift: { label: "Hue shift", type: "slider", min: 0, max: 2.5, step: 0.05, unit: "×", hint: "How far shadows and lights move in hue along the ramp" },
	contrast: { label: "Contrast", type: "slider", min: 0.4, max: 1.8, step: 0.05, unit: "×" },
	saturation: { label: "Saturation", type: "slider", min: 0, max: 1.6, step: 0.05, unit: "×" },
	shadow_hue: { label: "Shadow hue", type: "slider", min: 0, max: 359, step: 1, unit: "°", hue: true },
	light_hue: { label: "Light hue", type: "slider", min: 0, max: 359, step: 1, unit: "°", hue: true },
	dither: { label: "Dither", type: "slider", min: 0, max: 1, step: 0.05 },
	ao: { label: "Occlusion", type: "slider", min: 0, max: 1.5, step: 0.05, unit: "×", hint: "Darkening of creases and contact areas" },
	rim: { label: "Reflected light", type: "slider", min: 0, max: 1, step: 0.05, unit: "×" },
	normal_px: { label: "Normal smoothing", type: "slider", min: 0.2, max: 3, step: 0.1, unit: "px", hint: "Filter radius of the shading normal" },
	shadows: { label: "Cast shadows", type: "bool" },
	clean: { label: "Cluster cleanup", type: "bool", hint: "Absorbs stray single pixels" },
	stable: { label: "Frame stabilization", type: "bool", hint: "Keeps tone boundaries from flickering between frames" },
	snap: { label: "Pixel snap", type: "bool", hint: "Moves the root bone in whole pixels" },
	ss: { label: "Samples per pixel", type: "seg", options: [[0, "Auto"], [1, "1"], [3, "3"], [5, "5"]], hint: "Sub-samples per pixel side used to decide which surface owns a pixel" },
};
function styleRow(k) {
	const d = STYLE_ROWS[k], v = styleNow(k), src = styleSource(k);
	let c;
	if (d.type === "seg") c = seg(v, d.options.map(([a, b, tip]) => [a, t(b), tip && t(tip)]), (x) => (setStyle(k, typeof d.options[0][0] === "number" ? +x : x), bus.paint("inspector")));
	else if (d.type === "slider") c = [d.hue ? h("i", { className: "zs-hue", style: `background:hsl(${v} 70% 55%)` }) : null, slider(v, (x) => (setStyle(k, x), d.hue && root.querySelector(`[data-style="${k}"] .zs-hue`)?.style.setProperty("background", `hsl(${x} 70% 55%)`)), { ...d, def: STYLE_DEFAULT[k] })];
	else if (d.type === "bool") c = check(v, (x) => setStyle(k, x));
	else if (d.type === "color") c = color(v, (x) => setStyle(k, x));
	const r = row(t(d.label), c, { hint: d.hint && t(d.hint), state: src, menu: [[t("Reset to default"), () => (setStyle(k, undefined), bus.paint("inspector")), { disabled: src === "default" }]] });
	r.dataset.style = k;
	return r;
}
function styleInspector(a) {
	const pal = styleNow("palette") ?? [];
	const over = overrides().filter((k) => !CAMERA_KEYS.includes(k));
	const set = Object.keys(a.doc.style ?? {}).filter((k) => !CAMERA_KEYS.includes(k)).length;
	return [
		title("palette", t("Render style"), set ? t("{n} set in asset", { n: set }) : null, [ibtn("reset", t("Reset every style value to its default"), () => edit((dd) => (dd.style = Object.fromEntries(Object.entries(dd.style ?? {}).filter(([k]) => CAMERA_KEYS.includes(k)))), { structural: true }), { disabled: !set })]),
		over.length ? h("div", { className: "zs-note" }, h("span", {}, t("{n} preview-only values", { n: over.length })), btn(t("Save to asset"), keepOverrides), btn(t("Discard"), dropOverrides)) : null,
		section("style.outline", t("Outline"), [styleRow("outline"), styleRow("outline_color"), styleNow("outline_color") === "dark" ? styleRow("outline_dark") : null, styleRow("inner_lines")]),
		section("style.tone", t("Shading"), ["bands", "contrast", "saturation", "hue_shift", "shadow_hue", "light_hue", "ao", "rim"].map(styleRow)),
		section("style.palette", t("Palette"), [
			row(t("Palette"), select(pal.length ? JSON.stringify(pal) : "", [["", t("Free")], ...BUILTIN_PALETTES.map((p) => [JSON.stringify(p.colors), `${t(p.name)} · ${p.colors.length}`]), ...(pal.length && !BUILTIN_PALETTES.some((p) => JSON.stringify(p.colors) === JSON.stringify(pal)) ? [[JSON.stringify(pal), `${t("Custom")} · ${pal.length}`]] : [])], (v) => (setStyle("palette", v ? JSON.parse(v) : []), bus.paint("inspector"))), { state: styleSource("palette"), hint: t("Ramps snap to these colors") }),
			pal.length ? h("div", { className: "zs-swatches" }, pal.map((c) => h("i", { style: `background:${c}`, title: c }))) : null,
			styleRow("dither"),
		]),
		section("style.clean", t("Cleanup and stability"), ["shadows", "clean", "stable", "snap", "normal_px", "ss"].map(styleRow), { closed: true }),
	];
}
function rampStrip(name) {
	const m = ST.out?.meta.materials.find((x) => x.name === name);
	return h("div", { className: "zs-ramp", "data-ramp": name, title: t("Tone ramp the engine uses, dark to light; the marked step is the base color") }, (m?.ramp ?? []).map((c, i) => h("i", { style: `background:${c}`, className: i === m.base ? "base" : "", title: c })), m ? h("i", { style: `background:${m.outline}`, className: "line", title: `${t("Outline")} ${m.outline}` }) : null);
}
function materialInspector(d, name) {
	const m = d.materials[name];
	const get = (dd) => dd.materials[name];
	const users = ops.materialUsers(d, name), refs = ops.materialRefs(d, name);
	const meta = ST.out?.meta.materials.find((x) => x.name === name);
	return [
		title("palette", name, `${refs} ${t("uses")}`, [ibtn("copy", t("Duplicate"), () => ops.addMaterial(name), { disabled: Object.keys(d.materials).length >= 32 }), ibtn("trash", refs ? t("Delete (used {n} times)", { n: refs }) : t("Delete"), () => ops.deleteMaterial(name), { disabled: !!refs })]),
		section("mat.form", t("Material"), [row(t("Name"), nameField(name, (v) => ops.renameMaterial(name, v))), form(get, m.ramp?.length ? MATERIAL_BASIC.filter((f) => f.k !== "color") : MATERIAL_BASIC, `mat.${name}`)]),
		section("mat.ramp", t("Tone ramp"), [
			rampStrip(name),
			m.ramp?.length
				? [
						h("div", { className: "zs-ramp-edit" }, m.ramp.map((c, i) => h("span", { className: `st${(m.base ?? Math.floor(m.ramp.length / 2)) === i ? " base" : ""}` }, color(c, (v) => edit((dd) => (get(dd).ramp[i] = v), { key: `mat.${name}.ramp.${i}` })), h("button", { type: "button", className: "zs-ib", title: t("Use as base color"), onclick: () => edit((dd) => (get(dd).base = i), { structural: true }) }, icon("check", 11)), ibtn("x", t("Remove step"), () => edit((dd) => (get(dd).ramp.splice(i, 1), get(dd).base !== undefined && (get(dd).base = Math.min(get(dd).base, get(dd).ramp.length - 1))), { structural: true }), { disabled: m.ramp.length < 3 })))),
						h("div", { className: "zs-btns" }, btn(t("Add step"), () => edit((dd) => get(dd).ramp.push(get(dd).ramp.at(-1)), { structural: true }), { disabled: m.ramp.length >= 8 }), btn(t("Back to generated ramp"), () => edit((dd) => (delete get(dd).ramp, delete get(dd).base), { structural: true }))),
					]
				: h("div", { className: "zs-btns" }, btn(t("Edit steps by hand"), () => meta && edit((dd) => ((get(dd).ramp = [...meta.ramp]), (get(dd).base = meta.base)), { structural: true }), { disabled: !meta, title: t("Replaces the generated ramp with fixed colors") })),
		]),
		section("mat.adv", t("Hue and outline"), form(get, MATERIAL_ADV, `mat.${name}`), { closed: !(m.shadow_hue !== undefined || m.light_hue !== undefined || m.outline || m.dither) }),
		section("mat.users", t("Used by"), users.map(([s, si]) => h("button", { type: "button", className: "zs-link-row", onclick: () => A.gotoShape(si) }, icon("shape", 12), h("span", {}, ops.shapeLabel(s, si)), h("em", {}, s.region?.material === name && s.material !== name ? t("second color") : s.bone))), { count: users.length, closed: users.length > 8 }),
	];
}

// ---------- Animation ----------
function poseBlock(c, ki, bone) {
	const key = c.keys[ki], p = key.pose[bone];
	const get = (dd) => dd.clips[ST.clip]?.keys[ki]?.pose?.[bone];
	const present = POSE_FIELDS.filter((f) => p[f.k] !== undefined && p[f.k] !== null);
	const missing = POSE_FIELDS.filter((f) => !present.includes(f));
	return h("div", { className: `zs-card${ST.sel.poseBone === bone ? " on" : ""}`, "data-pose": bone },
		h("div", { className: "zs-card-head", onclick: () => ((ST.sel.poseBone = bone), bus.paint("timeline"), root.querySelectorAll("[data-pose]").forEach((e) => e.classList.toggle("on", e.dataset.pose === bone))) }, icon("bone", 12), h("b", {}, bone), h("span", { className: "grow" }),
			missing.length ? ibtn("plus", t("Add channel"), (e) => (e.stopPropagation(), popup(e.currentTarget, missing.map((f) => [t(f.label), () => edit((dd) => (get(dd)[f.k] = structuredClone(f.def)), { structural: true })])))) : null,
			ibtn("x", t("Remove this bone from the key"), (e) => (e.stopPropagation(), edit((dd) => delete dd.clips[ST.clip].keys[ki].pose[bone], { structural: true })))),
		form(get, present.map((f) => ({ ...f, opt: true, auto: "—" })), `key.${ki}.${bone}`));
}
function keySection(d, c) {
	const ki = ST.sel.key, key = c.keys[ki];
	if (!key) return section("anim.key", t("Key"), empty(t("No key selected"), btn(t("Add key at playhead"), () => addKeyAtPlayhead())), { keepEmpty: true });
	const get = (dd) => dd.clips[ST.clip]?.keys[ki];
	const lo = (c.keys[ki - 1]?.t ?? -1 / 60) + 1 / 60, hi = (c.keys[ki + 1]?.t ?? c.duration + 1 / 60) - 1 / 60;
	const bones = Object.keys(key.pose ?? {});
	const order = d.bones.map((b) => b.name);
	bones.sort((x, y) => order.indexOf(x) - order.indexOf(y));
	const free = order.filter((b) => !bones.includes(b));
	const iks = (d.ik ?? []).map((k) => k.name);
	return section("anim.key", `${t("Key")} ${ki + 1} / ${c.keys.length}`, [
		h("div", { className: "zs-keynav" }, ibtn("stepL", t("Previous key"), () => selectKey(ki - 1), { disabled: ki === 0 }), ibtn("stepR", t("Next key"), () => selectKey(ki + 1), { disabled: ki >= c.keys.length - 1 }), h("span", { className: "grow" }), ibtn("copy", t("Duplicate key"), () => duplicateKey(ki), { disabled: !canDuplicateKey(c, ki) }), ibtn("trash", t("Delete key"), () => deleteKey(ki), { disabled: c.keys.length < 2 })),
		row(t("Time"), num(key.t, (v) => (edit((dd) => (get(dd).t = v), { key: `key.${ki}.t` }), bus.paint("timeline")), { step: 1 / 60, digits: 3, min: Math.max(0, lo), max: hi, unit: "s" }), { hint: t("Pose time, between the neighboring keys. Frame {f} of the output", { f: Math.round(poseToFrame(c, key.t)) + 1 }) }),
		row(t("Easing"), [select(key.ease || "inout", ["inout", ...EASES], (v) => edit((dd) => (get(dd).ease = v === "inout" ? "" : v), { structural: true })), easeCurve(key.ease || "inout")], { hint: t("How values move from the previous key into this one"), cls: "ease" }),
		bones.length ? null : empty(t("This key holds no bone values")),
		bones.map((b) => poseBlock(c, ki, b)),
		Object.keys(key.ik ?? {}).map((k) => h("div", { className: "zs-card" }, h("div", { className: "zs-card-head" }, icon("pin", 12), h("b", {}, `IK · ${k}`), h("span", { className: "grow" }), ibtn("x", t("Remove"), () => edit((dd) => delete get(dd).ik[k], { structural: true }))), form((dd) => get(dd)?.ik?.[k], IKKEY_FIELDS, `key.${ki}.ik.${k}`))),
		h("div", { className: "zs-btns" },
			free.length ? h("button", { type: "button", className: "small", onclick: (e) => popup(e.currentTarget, free.map((b) => [b, () => (edit((dd) => ((get(dd).pose ??= {}), (get(dd).pose[b] = { rot: [0, 0, 0] })), { structural: true }), (ST.sel.poseBone = b))])) }, icon("plus", 12), t("Bone")) : null,
			iks.filter((k) => !key.ik?.[k]).length ? h("button", { type: "button", className: "small", onclick: (e) => popup(e.currentTarget, iks.filter((k) => !key.ik?.[k]).map((k) => [k, () => edit((dd) => ((get(dd).ik ??= {}), (get(dd).ik[k] = { pos: [0, 0, 0], w: 1 })), { structural: true })])) }, icon("plus", 12), t("IK target")) : null),
	], { keepEmpty: true });
}
function effectSection(d, c, ek) {
	const def = EFFECTS[ek], list = c[ek] ?? [];
	// read when the button is pressed. Particle bursts are timed in output time, the other effects in pose time
	const tpNow = () => +(ek === "bursts" ? ST.frame / 60 : frameToPose(curClip(), ST.frame)).toFixed(3);
	return section(`anim.fx.${ek}`, t(def.name), [
		list.map((x, i) => {
			const open = ST.sel.fx?.kind === ek && ST.sel.fx.i === i;
			return h("div", { className: `zs-card${open ? " on" : ""}`, "data-fx": `${ek}.${i}` },
				h("div", { className: "zs-card-head", onclick: () => ((ST.sel.fx = open ? null : { kind: ek, i }), bus.paint("inspector")) }, icon(open ? "chevDown" : "chev", 11), h("b", {}, def.title(x)), h("span", { className: "grow" }), ibtn("trash", t("Remove"), (e) => (e.stopPropagation(), edit((dd) => dd.clips[ST.clip][ek].splice(i, 1), { structural: true })))),
				open ? form((dd) => dd.clips[ST.clip]?.[ek]?.[i], def.fields, `fx.${ek}.${i}`) : null);
		}),
		h("div", { className: "zs-btns" }, btn(t("Add: {what}", { what: t(def.one) }), () => (edit((dd) => (dd.clips[ST.clip][ek] ??= []).push(def.make(dd, tpNow())), { structural: true }), (ST.sel.fx = { kind: ek, i: list.length })), { icon: "plus" })),
	], { closed: !list.length && !(ST.sel.fx?.kind === ek), count: list.length, keepEmpty: true });
}
function animInspector(a) {
	const d = a.doc, c = curClip();
	if (!c) return [title("box", t("Base pose")), empty(t("Pick an animation to edit its keys"), Object.keys(d.clips ?? {}).length ? null : btn(t("New animation"), () => A.pickClip(ops.duplicateClip(null))))];
	const get = (dd) => dd.clips[ST.clip];
	return [
		title("clip", ST.clip, c.loop === false ? t("Once") : t("Loops"), [ibtn("copy", t("Duplicate"), () => A.pickClip(ops.duplicateClip(ST.clip))), ibtn("trash", t("Delete"), () => A.deleteClip(ST.clip))]),
		section("anim.clip", t("Clip"), [row(t("Name"), nameField(ST.clip, (v) => ops.renameClip(ST.clip, v))), form(get, CLIP_FIELDS, `clip.${ST.clip}`)]),
		keySection(d, c),
		Object.keys(EFFECTS).map((ek) => effectSection(d, c, ek)),
	];
}

// ---------- Lighting ----------
// Pad and number fields of one direction: each shows what the other changed
function dirControls(dir, on, label, o = {}) {
	let fields = null;
	const pad = dirPad(dir, (v) => (fields.setAll(v), on(v)), label);
	fields = vec(dir, (v) => (pad.setDir(v), on(v)), { step: 0.01, min: -1, max: 1, ...o });
	return [pad, fields];
}
function dirPad(dir, on, label) {
	const pad = h("div", { className: "zs-pad", role: "slider", "aria-label": label, tabindex: "0" });
	const dot = h("i");
	const now = [...dir];
	const place = () => (dot.style.cssText = `left:${50 + now[0] * 46}%;top:${50 - now[1] * 46}%`);
	const put2 = (x, y) => {
		const m = Math.hypot(x, y);
		if (m > 0.95) (x *= 0.95 / m), (y *= 0.95 / m);
		(now[0] = +x.toFixed(2)), (now[1] = +y.toFixed(2)), (now[2] = +Math.sqrt(Math.max(0.05, 1 - x * x - y * y)).toFixed(2));
		place();
		on([...now]);
	};
	const move = (e) => {
		const r = pad.getBoundingClientRect();
		put2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
	};
	pad.addEventListener("pointerdown", (e) => (pad.setPointerCapture(e.pointerId), move(e)));
	pad.addEventListener("pointermove", (e) => e.buttons && move(e));
	pad.addEventListener("keydown", (e) => {
		const k = { ArrowLeft: [-0.05, 0], ArrowRight: [0.05, 0], ArrowUp: [0, 0.05], ArrowDown: [0, -0.05] }[e.key];
		if (k) (e.preventDefault(), put2(now[0] + k[0], now[1] + k[1]));
	});
	pad.append(h("span", { className: "ax" }), dot);
	place();
	pad.setDir = (v) => (now.splice(0, 3, ...v), place());
	return pad;
}
function lightInspector() {
	const s = ST.sel;
	const changed = () => (savePrefs(), invalidate());
	if (s.lightKind === "key") {
		const dir = styleNow("light");
		return [
			title("sun", t("Key light"), t("Baked")),
			section("light.key", t("Direction"), (() => { const [pad, fields] = dirControls(dir, (v) => (setStyle("light", v), bus.paint("handles")), t("Light direction"), { def: STYLE_DEFAULT.light }); return [pad, row(t("Direction"), fields, { hint: t("Toward the light in screen space: X right, Y up, Z toward the viewer"), cls: "wide", state: styleSource("light") })]; })()),
			section("light.keyshade", t("Baked shading"), ["shadows", "ao", "rim"].map(styleRow)),
		];
	}
	if (s.lightKind === "env") {
		return [
			title("image", t("Ambient"), t("Live")),
			section("light.env", t("Ambient"), [
				row(t("Color"), color(ST.env.ambient, (v) => ((ST.env.ambient = v), changed(), bus.paint("left")))),
				row(t("Level"), slider(ST.env.ambientLevel, (v) => ((ST.env.ambientLevel = v), changed()), { min: 0, max: 1, step: 0.05, def: 0.8 })),
				row(t("Light tint"), slider(ST.env.tint, (v) => ((ST.env.tint = v), changed()), { min: 0, max: 1, step: 0.05, def: 0.4 }), { hint: t("How much a light's color tints the ramp colors. 0 keeps only ramp colors") }),
				row(t("Contact shadows"), check(ST.env.shadows, (v) => ((ST.env.shadows = v), changed())), { hint: t("Short shadows traced in the depth map") }),
			]),
		];
	}
	const l = ST.lights[s.light];
	if (!l) return [title("bulb", t("Lights")), empty(t("No live light"), btn(t("Add light"), () => (ST.lights.push({ kind: "point", pos: [0.5, 0.3, 0.35], color: "#ffffff", intensity: 1, radius: 1.3, on: true }), A.lightsChanged())))];
	const kinds = [["dir", t("Directional")], ["point", t("Point")], ["spot", t("Spot")]];
	const setKind = (v) => {
		l.kind = v;
		if (v === "dir") l.dir ??= [-0.5, 0.6, 0.6];
		else (l.pos ??= [0.5, 0.3, 0.35]), (l.radius ??= 1.3), v === "spot" && ((l.dir = [0, -1, 0.3]), (l.cone ??= 0.8));
		A.lightsChanged();
	};
	return [
		title("bulb", t("Light {n}", { n: s.light + 1 }), t("Live"), [ibtn("trash", t("Remove"), () => (ST.lights.splice(s.light, 1), (s.light = Math.max(0, s.light - 1)), A.lightsChanged()))]),
		section("light.live", t("Light"), [
			row(t("On"), check(l.on, (v) => ((l.on = v), A.lightsChanged()))),
			row(t("Type"), seg(l.kind, kinds, setKind)),
			row(t("Color"), color(l.color, (v) => ((l.color = v), changed(), bus.paint("left", "handles")))),
			row(t("Intensity"), slider(l.intensity, (v) => ((l.intensity = v), changed()), { min: 0, max: 2.5, step: 0.05, def: 1 })),
		]),
		l.kind === "dir"
			? section("light.dir", t("Direction"), (() => { const [pad, fields] = dirControls(l.dir, (v) => ((l.dir = v), changed()), t("Light direction")); return [pad, row(t("Direction"), fields, { cls: "wide" })]; })())
			: section("light.pos", t("Position"), [
					row(t("Movement"), seg(l.follow ? "follow" : l.orbit ? "orbit" : "fixed", [["fixed", t("Fixed")], ["follow", t("Pointer"), t("Follows the pointer over the viewport")], ["orbit", t("Orbit"), t("Circles the sprite")]], (v) => ((l.follow = v === "follow"), (l.orbit = v === "orbit"), A.lightsChanged()))),
					row(t("In frame"), vec([l.pos[0], l.pos[1]], (v) => ((l.pos[0] = v[0]), (l.pos[1] = v[1]), (l.follow = false), (l.orbit = false), changed(), bus.paint("left")), { step: 0.01, labels: ["X", "Y"] }), { hint: t("0 to 1 across the frame, from its top-left corner"), cls: "wide" }),
					row(t("In front by"), slider(l.pos[2], (v) => ((l.pos[2] = v), changed()), { min: 0, max: 1.5, step: 0.05, def: 0.35 }), { hint: t("Distance from the sprite plane toward the viewer, in frame sizes") }),
					row(t("Radius"), slider(l.radius, (v) => ((l.radius = v), changed()), { min: 0.2, max: 3, step: 0.05, def: 1.3 }), { hint: t("Reach of the light, in frame sizes") }),
					l.kind === "spot" ? [row(t("Aim"), vec(l.dir ?? [0, -1, 0.3], (v) => ((l.dir = v), changed()), { step: 0.05, min: -1, max: 1 }), { cls: "wide", hint: t("Axis of the cone: X right, Y up, Z toward the viewer") }), row(t("Cone"), slider(Math.round((Math.acos(Math.max(-1, Math.min(1, l.cone ?? 0.8))) * 180) / Math.PI), (v) => ((l.cone = +Math.cos((v * Math.PI) / 180).toFixed(3)), changed()), { min: 5, max: 85, step: 1, unit: "°", def: 37 }), { hint: t("Half angle of the cone") })] : null,
				]),
	];
}

// ---------- Export ----------
const CHANNEL_FILES = ["", "_albedo", "_normal", "_normal_geo", "_alpha", "_depth", "_ao", "_emission", "_material", "_motion", "_packed", "_ramps"];
function exportInspector(a) {
	const e = ST.exp, d = a.doc;
	const names = Object.keys(d.clips ?? {});
	const picked = expClips();
	const clips = picked === null ? names : picked.filter((c) => names.includes(c));
	const framesOf = (c) => Math.max(1, Math.round((d.clips[c].duration + (d.clips[c].hitstops ?? []).reduce((s, x) => s + x.dur, 0)) * 60));
	const total = clips.length ? clips.reduce((s, c) => s + framesOf(c), 0) : 1;
	const toggle = (s) => ((e.sizes = e.sizes.includes(s) ? e.sizes.filter((x) => x !== s) : [...e.sizes, s].sort((x, y) => x - y)), savePrefs(), bus.paint("inspector"));
	const over = overrides();
	return [
		title("export", t("Export"), d.name),
		section("exp.what", t("What to export"), [
			row(t("Sizes"), h("span", { className: "zs-seg", role: "group" }, SIZES.map((s) => h("button", { type: "button", className: e.sizes.includes(s) ? "on" : "", "aria-pressed": String(e.sizes.includes(s)), onclick: () => toggle(s) }, String(s))))),
			row(t("Animations"), h("span", { className: "zs-val" }, clips.length ? (picked === null ? t("All ({n})", { n: names.length }) : clips.join(", ")) : t("Rest pose only")), { hint: t("Chosen in the list on the left") }),
			row(t("Camera"), h("span", { className: "zs-val" }, `${Math.round(styleNow("angle"))}° · ${Math.round(styleNow("elev"))}° · ${t(styleNow("projection") === "oblique" ? "Oblique" : "Orthographic")}`), { hint: t("The camera of the viewport is the camera of the export"), state: over.length ? "preview" : undefined }),
			row(t("Frame rate"), h("span", { className: "zs-val" }, "60 fps"), { hint: t("The engine renders every clip at 60 frames per second") }),
		]),
		section("exp.files", t("Files"), [
			row(t("Folder"), h("span", { className: "zs-path" }, text(e.dir, (v) => ((e.dir = v), savePrefs()), { placeholder: A.defaultExportDir() }), ibtn("folder", t("Choose folder"), A.chooseExportDir))),
			row(t("Frame images"), check(e.frames, (v) => ((e.frames = v), savePrefs(), bus.paint("inspector"))), { hint: t("Also writes every frame of the baked sprite as its own PNG") }),
			row(t("GIF scale"), seg(e.gif, [[1, "1×"], [2, "2×"], [4, "4×"], [8, "8×"]], (v) => ((e.gif = +v), savePrefs(), bus.paint("inspector")))),
		]),
		section("exp.plan", t("Output"), [
			h("div", { className: "zs-plan" }, e.sizes.map((s) => h("div", {}, h("b", {}, `${d.name}_${s}/`), h("span", {}, `${total} ${t("frames")} · ${s}×${s}`))), e.sizes.length ? null : h("span", { className: "warn" }, t("Choose at least one size"))),
			h("div", { className: "zs-chips", title: t("Every sheet is written; the engine has no per-channel switch") }, CHANNEL_FILES.map((c) => h("span", {}, `${d.name}${c}.png`)), h("span", {}, `${d.name}.json`), h("span", {}, `${d.name}.asset.json`), h("span", {}, "relight.glsl"), h("span", {}, `GIF × ${Math.max(0, clips.length)}`), e.frames ? h("span", {}, `frames/ × ${total}`) : null),
		], { closed: false }),
		h("div", { className: "zs-export-go" }, h("button", { type: "button", className: "primary", disabled: !e.sizes.length || ST.exporting, onclick: A.runExport }, icon("export", 14), ST.exporting ? t("Exporting {i} / {n}", ST.exporting) : `${t("Export")} (⌘E)`)),
		ST.exported.length ? section("exp.done", t("Last export"), ST.exported.map((x) => h("div", { className: `zs-done${x.error ? " err" : ""}` }, icon(x.error ? "warn" : "check", 12), h("span", { className: "selectable", title: x.dir }, x.error ? `${x.res}px · ${x.error}` : x.dir), x.error ? null : h("em", {}, `${x.frames} ${t("frames")} · ${(x.ms / 1000).toFixed(1)} s`), x.error ? null : ibtn("reveal", t("Show in file manager"), () => A.reveal(x.dir)))), { keepEmpty: true }) : null,
	];
}

// ---------- Panel ----------
function body() {
	const a = cur();
	if (!a) return [empty(t("No asset selected"))];
	const d = a.doc;
	if (ST.ws === "model") return ST.sel.kind === "shape" && d.shapes[ST.sel.shape] ? shapeInspector(d, ST.sel.shape) : ST.sel.kind === "bone" && d.bones[ST.sel.bone] ? boneInspector(d, ST.sel.bone) : assetInspector(a);
	if (ST.ws === "style") return ST.sel.mat && d.materials[ST.sel.mat] ? materialInspector(d, ST.sel.mat) : styleInspector(a);
	if (ST.ws === "anim") return animInspector(a);
	if (ST.ws === "light") return lightInspector();
	return exportInspector(a);
}
function paintInspector() {
	if (!root) return;
	const box = root.querySelector(".zs-ins");
	// typing or dragging in a field must not be interrupted by a repaint of the panel
	const act = document.activeElement;
	if (act && box.contains(act) && (act.tagName === "INPUT" || act.tagName === "TEXTAREA") && act.type !== "checkbox" && paintInspector.soft) return void (paintInspector.soft = false);
	paintInspector.soft = false;
	const key = `${ST.ws}|${ST.sel.kind}|${ST.sel.shape}|${ST.sel.bone}|${ST.sel.mat}|${ST.sel.lightKind}|${ST.sel.light}|${ST.clip}`;
	const top = key === box.dataset.key ? box.scrollTop : 0;
	box.dataset.key = key;
	put(box, body());
	box.scrollTop = top;
	if (ST.ws === "anim" && ST.sel.poseBone) box.querySelector(`[data-pose="${CSS.escape(ST.sel.poseBone)}"]`)?.scrollIntoView({ block: "nearest" });
}
export function inspector() {
	if (root) return root;
	root = h("aside", { className: "zs-right", "aria-label": t("Properties") }, h("div", { className: "zs-ins" }));
	bus.register("inspector", paintInspector);
	bus.register("ramps", () => root.querySelectorAll("[data-ramp]").forEach((e) => e.replaceWith(rampStrip(e.dataset.ramp))));
	bus.register("keytime", () => ST.ws === "anim" && paintInspector());
	bus.register("lightvals", () => {});
	paintInspector();
	return root;
}
