// Engine studio: one workspace for engine assets. Model and material parameters, animation timeline, camera,
// resolution, style, palette, light, channel views, runtime lighting preview, save / load, export.
// Rendering is done by the Rust engine (engine_render); playback and runtime lighting run in WebGL from the
// same textures a game would load.
import { invoke } from "@tauri-apps/api/core";
import { $, S, h, put, BUILTIN_PALETTES } from "./state.js";
import * as io from "./io.js";
import { SpriteRenderer, MODES, DEFAULT_ENV } from "../../runtime/relight.js";
import FRAG from "../../runtime/relight.frag?raw";
import { t } from "../i18n/i18n.js";

const BUILTIN = Object.entries(import.meta.glob("../../assets/*.zpa.json", { eager: true, import: "default" })).map(([p, doc]) => ({ id: `builtin:${p.split("/").pop()}`, builtin: true, doc: structuredClone(doc) }));
const SIZES = [16, 32, 64, 128, 256];
const KINDS = ["matte", "cloth", "skin", "metal", "chitin", "wood", "stone", "liquid", "energy", "flat"];
const EASES = ["", "linear", "hold", "in", "out", "inout", "in3", "out3", "inout3", "in5", "out5", "back", "backin", "elastic", "bounce", "smooth"];
const VIEWS = ["baked", "lit", "albedo", "normal", "normal_geo", "depth", "ao", "emission", "material", "motion"];
const VIEW_NAME = { baked: "Baked", lit: "Live light", albedo: "Albedo", normal: "Normal", normal_geo: "Geometric normal", depth: "Depth", ao: "AO", emission: "Emission", material: "Material", motion: "Motion" };
const TABS = [["render", "Render"], ["light", "Light"], ["mats", "Materials"], ["model", "Model"], ["anim", "Animation"], ["export", "Export"]];

// Studio state (kept while the app runs; assets are saved as files)
export const ST = {
	assets: [...BUILTIN],
	cur: BUILTIN[0]?.id ?? null,
	clip: null,
	style: { res: 64 },
	view: "baked",
	tab: "render",
	playing: true,
	speed: 1,
	frame: 0,
	zoom: 0, // 0 = fit
	bg: "#3a3f4b",
	sel: { shape: 0, bone: 0, key: 0, mat: null },
	lights: [
		{ kind: "dir", dir: [-0.55, 0.6, 0.58], color: "#ffffff", intensity: 1, on: true },
		{ kind: "point", pos: [0.2, 0.3, 0.35], color: "#ffb060", intensity: 1.3, radius: 1.4, on: true, follow: true },
		{ kind: "point", pos: [0.85, 0.55, 0.3], color: "#5aa0ff", intensity: 1.2, radius: 1.3, on: false, orbit: true },
	],
	env: { ambient: "#b8b8e0", ambientLevel: 0.8, tint: 0.4, shadows: true },
	out: null, // { meta, set } of the last render
	busy: false,
	error: "",
	exp: { dir: "", sizes: [64], frames: false, gif: 4 },
};
let root = null, R = null, cv = null, raf = 0, clock = 0, lastNow = 0, pending = null, renderSeq = 0, pointer = null;

const cur = () => ST.assets.find((a) => a.id === ST.cur) ?? null;
const hex3 = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
const userDir = async () => `${await io.homeDir()}/assets`;

// ---------- Rendering through the engine ----------
function schedule(ms = 80) {
	clearTimeout(pending);
	pending = setTimeout(rerender, ms);
}
async function rerender() {
	const a = cur();
	if (!a) return;
	const seq = ++renderSeq;
	ST.busy = true;
	paintStatus();
	try {
		const buf = new Uint8Array(await invoke("engine_render", { asset: JSON.stringify(a.doc), style: ST.style, clip: ST.clip }));
		if (seq !== renderSeq) return;
		const n = new DataView(buf.buffer, buf.byteOffset).getUint32(0, true);
		const meta = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + n)));
		const data = buf.subarray(4 + n);
		const images = {};
		await Promise.all(Object.entries(meta.images).map(async ([k, [off, len]]) => {
			images[k] = await createImageBitmap(new Blob([data.subarray(off, off + len)], { type: "image/png" }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
		}));
		if (seq !== renderSeq) return;
		R.freeSet(ST.out?.set);
		ST.out = { meta, set: R.makeSet(images, { frame: meta.frame, cols: meta.sheet.cols, frames: meta.frames }), bytes: buf.length };
		ST.error = "";
		if (ST.frame >= meta.frames) (ST.frame = 0), (clock = 0);
		sizeCanvas();
		paintTimeline();
		if (ST.tab === "mats") paintPanel();
	} catch (e) {
		if (seq === renderSeq) ST.error = String(e);
	} finally {
		if (seq === renderSeq) (ST.busy = false), paintStatus();
	}
}

// ---------- Viewer ----------
function sizeCanvas() {
	const res = ST.out?.meta.frame ?? ST.style.res;
	if (cv.width !== res) (cv.width = res), (cv.height = res);
	const box = $(".stu-stage", root);
	const fit = Math.max(1, Math.floor(Math.min(box.clientWidth - 24, box.clientHeight - 24) / res));
	const z = ST.zoom || fit;
	cv.style.width = cv.style.height = `${res * z}px`;
	$(".stu-zoom", root).textContent = `${z}×`;
}
function activeLights(res, now) {
	const L = [];
	for (const l of ST.lights) {
		if (!l.on) continue;
		const color = hex3(l.color);
		if (l.kind === "dir") L.push({ kind: "dir", dir: l.dir, color, intensity: l.intensity });
		else {
			let [x, y] = [l.pos[0] * res, l.pos[1] * res];
			if (l.follow && pointer) [x, y] = pointer;
			else if (l.orbit) (x = res / 2 + Math.cos(now / 900) * res * 0.45), (y = res * 0.5 + Math.sin(now / 900) * res * 0.35);
			L.push({ kind: l.kind, pos: [x, y, l.pos[2] * res], dir: l.dir ?? [0, 0, 1], cone: l.cone ?? 0.8, color, intensity: l.intensity, radius: l.radius * res });
		}
	}
	return L;
}
function draw(now) {
	raf = requestAnimationFrame(draw);
	if (!root?.isConnected || !ST.out) return;
	const { set, meta } = ST.out;
	const dt = Math.min(100, now - lastNow);
	lastNow = now;
	if (ST.playing && meta.frames > 1) {
		clock += (dt / 1000) * 60 * ST.speed;
		const f = Math.floor(clock);
		const next = meta.clip?.loop === false ? (f >= meta.frames + 24 ? ((clock = 0), 0) : Math.min(f, meta.frames - 1)) : f % meta.frames;
		if (next !== ST.frame) (ST.frame = next), paintPlayhead();
	}
	const res = meta.frame;
	R.begin(res, res, [0, 0, 0, 0]);
	if (ST.view === "lit") R.draw(set, ST.frame, 0, 0, { lights: activeLights(res, now), env: { ...DEFAULT_ENV, ambient: hex3(ST.env.ambient), ambientLevel: ST.env.ambientLevel, tint: ST.env.tint, shadowSteps: ST.env.shadows ? 10 : 0 } });
	else if (ST.view in MODES && ST.view !== "lit") R.draw(set, ST.frame, 0, 0, { mode: MODES[ST.view] });
	else R.drawTex(set, ST.view, ST.frame, 0, 0);
	R.present(res, res);
}

// ---------- Small form parts ----------
const field = (label, control) => h("label", { className: "stu-field" }, h("span", {}, label), control);
const num = (v, on, o = {}) => h("input", { type: "number", value: String(v ?? 0), step: o.step ?? "any", min: o.min, max: o.max, className: "stu-num", onchange: (e) => on(e.target.value === "" ? 0 : +e.target.value) });
const range = (v, min, max, step, on) => {
	const out = h("output", {}, String(v));
	return h("span", { className: "stu-range" }, h("input", { type: "range", min, max, step, value: String(v), oninput: (e) => ((out.textContent = e.target.value), on(+e.target.value)) }), out);
};
const select = (v, opts, on) => h("select", { onchange: (e) => on(e.target.value) }, opts.map((o) => { const [val, name] = Array.isArray(o) ? o : [o, o]; return h("option", { value: val, selected: String(val) === String(v) }, name); }));
const check = (v, on) => h("input", { type: "checkbox", checked: !!v, onchange: (e) => on(e.target.checked) });
const color = (v, on) => h("input", { type: "color", value: v, oninput: (e) => on(e.target.value) });
const seg = (v, opts, on) => h("span", { className: "stu-seg", role: "group" }, opts.map((o) => { const [val, name] = Array.isArray(o) ? o : [o, String(o)]; return h("button", { type: "button", className: String(val) === String(v) ? "on" : "", "aria-pressed": String(String(val) === String(v)), onclick: () => on(val) }, name); }));
const setStyle = (k, v) => {
	if (v === undefined) delete ST.style[k];
	else ST.style[k] = v;
	schedule();
};
const styleNow = (k, d) => ST.style[k] ?? cur()?.doc.style?.[k] ?? ST.out?.meta.style?.[k] ?? d;
const edited = () => {
	const a = cur();
	if (a) a.dirty = true;
	schedule(120);
	paintList();
};

// Generic editor of a JSON value: numbers, number lists, strings, booleans; anything else as JSON text
function formOf(obj, onChange, skip = []) {
	const rows = [];
	for (const [k, v] of Object.entries(obj)) {
		if (skip.includes(k)) continue;
		const set = (nv) => ((obj[k] = nv), onChange());
		let c;
		if (typeof v === "number") c = num(v, set);
		else if (typeof v === "boolean") c = check(v, set);
		else if (typeof v === "string") c = /^#[0-9a-f]{6}$/i.test(v) ? color(v, set) : h("input", { type: "text", value: v, onchange: (e) => set(e.target.value) });
		else if (Array.isArray(v) && v.length <= 4 && v.every((x) => typeof x === "number")) c = h("span", { className: "stu-vec" }, v.map((x, i) => num(x, (nx) => ((v[i] = nx), onChange()))));
		else if (v && typeof v === "object" && !Array.isArray(v) && Object.values(v).every((x) => typeof x !== "object" || (Array.isArray(x) && x.every((y) => typeof y === "number") && x.length <= 4))) {
			rows.push(h("div", { className: "stu-sub" }, h("div", { className: "stu-sub-name" }, k), formOf(v, onChange)));
			continue;
		} else
			c = h("textarea", { className: "stu-json", rows: Math.min(8, JSON.stringify(v, null, 1).split("\n").length), spellcheck: "false", onchange: (e) => { try { set(JSON.parse(e.target.value)); e.target.classList.remove("bad"); } catch { e.target.classList.add("bad"); } } }, JSON.stringify(v, null, 1));
		rows.push(field(k, c));
	}
	return h("div", { className: "stu-form" }, rows);
}

// ---------- Panels ----------
function panelRender() {
	const a = cur();
	const pal = styleNow("palette", []);
	return [
		field(t("Size"), seg(styleNow("res", 64), SIZES, (v) => setStyle("res", +v))),
		field(t("Direction"), range(styleNow("angle", 0), 0, 345, 15, (v) => setStyle("angle", v))),
		field(t("Elevation"), range(styleNow("elev", 15), -30, 90, 1, (v) => setStyle("elev", v))),
		field(t("Projection"), seg(styleNow("projection", "ortho"), [["ortho", t("Orthographic")], ["oblique", t("Oblique")]], (v) => setStyle("projection", v))),
		h("div", { className: "stu-sep" }),
		field(t("Outline"), seg(styleNow("outline", "outer"), [["outer", t("Outside")], ["inner", t("Inside")], ["none", t("None")]], (v) => setStyle("outline", v))),
		field(t("Outline color"), seg(styleNow("outline_color", "selout"), [["selout", t("Selective")], ["ramp", t("Colored")], ["dark", t("Dark")]], (v) => setStyle("outline_color", v))),
		field(t("Inner lines"), seg(styleNow("inner_lines", "auto"), [["auto", t("Auto")], ["on", t("On")], ["off", t("Off")]], (v) => setStyle("inner_lines", v))),
		field(t("Tones"), seg(styleNow("bands", 0), [[0, t("Auto")], [3, "3"], [4, "4"], [5, "5"]], (v) => setStyle("bands", +v))),
		field(t("Palette"), select(pal.length ? JSON.stringify(pal) : "", [["", t("Free")], ...BUILTIN_PALETTES.map((p) => [JSON.stringify(p.colors), t(p.name)])], (v) => setStyle("palette", v ? JSON.parse(v) : []))),
		h("div", { className: "stu-sep" }),
		field(t("Hue shift"), range(styleNow("hue_shift", 1), 0, 2.5, 0.05, (v) => setStyle("hue_shift", v))),
		field(t("Contrast"), range(styleNow("contrast", 1), 0.4, 1.8, 0.05, (v) => setStyle("contrast", v))),
		field(t("Saturation"), range(styleNow("saturation", 1), 0, 1.6, 0.05, (v) => setStyle("saturation", v))),
		field(t("Shadow hue"), range(styleNow("shadow_hue", 265), 0, 359, 1, (v) => setStyle("shadow_hue", v))),
		field(t("Light hue"), range(styleNow("light_hue", 75), 0, 359, 1, (v) => setStyle("light_hue", v))),
		field(t("Dither"), range(styleNow("dither", 0), 0, 1, 0.05, (v) => setStyle("dither", v))),
		field(t("Occlusion"), range(styleNow("ao", 1), 0, 1.5, 0.05, (v) => setStyle("ao", v))),
		field(t("Reflected light"), range(styleNow("rim", 1), 0, 1, 1, (v) => setStyle("rim", v))),
		field(t("Normal filter"), range(styleNow("normal_px", 0.9), 0.2, 3, 0.1, (v) => setStyle("normal_px", v))),
		h("div", { className: "stu-sep" }),
		field(t("Cast shadows"), check(styleNow("shadows", true), (v) => setStyle("shadows", v))),
		field(t("Cluster cleanup"), check(styleNow("clean", true), (v) => setStyle("clean", v))),
		field(t("Frame stabilization"), check(styleNow("stable", true), (v) => setStyle("stable", v))),
		field(t("Pixel snap"), check(styleNow("snap", true), (v) => setStyle("snap", v))),
		h("div", { className: "stu-row" }, h("button", { type: "button", onclick: () => ((ST.style = { res: styleNow("res", 64) }), schedule(), paintPanel()) }, t("Reset")), a ? h("button", { type: "button", onclick: () => ((a.doc.style = { ...a.doc.style, ...ST.style, res: undefined }), delete a.doc.style.res, edited()) }, t("Keep in asset")) : null),
	];
}
function lightPad(l, on) {
	// baked light direction: drag on a disc (x right, y up); z follows from the unit length
	const pad = h("div", { className: "stu-pad", role: "slider", "aria-label": t("Light direction"), tabindex: "0" });
	const dot = h("i");
	const place = () => (dot.style.cssText = `left:${50 + l[0] * 46}%;top:${50 - l[1] * 46}%`);
	const move = (e) => {
		const r = pad.getBoundingClientRect();
		let x = ((e.clientX - r.left) / r.width) * 2 - 1, y = 1 - ((e.clientY - r.top) / r.height) * 2;
		const m = Math.hypot(x, y);
		if (m > 0.95) (x *= 0.95 / m), (y *= 0.95 / m);
		l[0] = +x.toFixed(2), l[1] = +y.toFixed(2), l[2] = +Math.sqrt(Math.max(0.05, 1 - x * x - y * y)).toFixed(2);
		place();
		on();
	};
	pad.addEventListener("pointerdown", (e) => (pad.setPointerCapture(e.pointerId), move(e)));
	pad.addEventListener("pointermove", (e) => e.buttons && move(e));
	pad.append(dot);
	place();
	return pad;
}
function panelLight() {
	const baked = [...styleNow("light", [-0.55, 0.6, 0.58])];
	const rows = [h("div", { className: "stu-head" }, t("Baked light")), lightPad(baked, () => setStyle("light", baked)), h("div", { className: "stu-head" }, t("Live lights"))];
	ST.lights.forEach((l, i) => {
		rows.push(
			h("div", { className: "stu-card" },
				h("div", { className: "stu-row" }, check(l.on, (v) => (l.on = v)), select(l.kind, [["dir", t("Directional")], ["point", t("Point")], ["spot", t("Spot")]], (v) => ((l.kind = v), v === "dir" ? (l.dir ??= [-0.5, 0.6, 0.6]) : ((l.pos ??= [0.5, 0.3, 0.35]), (l.radius ??= 1.3), (l.dir ??= [0, -1, 0])), paintPanel())), color(l.color, (v) => (l.color = v)), h("button", { type: "button", className: "stu-x", "aria-label": t("Remove"), onclick: () => (ST.lights.splice(i, 1), paintPanel()) }, "×")),
				field(t("Intensity"), range(l.intensity, 0, 2.5, 0.05, (v) => (l.intensity = v))),
				l.kind === "dir" ? lightPad(l.dir, () => {}) : [field(t("Radius"), range(l.radius, 0.2, 3, 0.05, (v) => (l.radius = v))), field(t("Light height"), range(l.pos[2], 0, 1.5, 0.05, (v) => (l.pos[2] = v))), field(t("Movement"), seg(l.follow ? "follow" : l.orbit ? "orbit" : "fixed", [["follow", t("Pointer")], ["orbit", t("Orbit")], ["fixed", t("Fixed")]], (v) => ((l.follow = v === "follow"), (l.orbit = v === "orbit"), paintPanel())))],
			),
		);
	});
	rows.push(h("div", { className: "stu-row" }, h("button", { type: "button", disabled: ST.lights.length >= 8, onclick: () => (ST.lights.push({ kind: "point", pos: [0.5, 0.3, 0.35], color: "#ffffff", intensity: 1, radius: 1.3, on: true, orbit: true }), paintPanel()) }, t("Add light"))));
	rows.push(h("div", { className: "stu-head" }, t("Environment")), field(t("Ambient color"), color(ST.env.ambient, (v) => (ST.env.ambient = v))), field(t("Ambient level"), range(ST.env.ambientLevel, 0, 1, 0.05, (v) => (ST.env.ambientLevel = v))), field(t("Light tint"), range(ST.env.tint, 0, 1, 0.05, (v) => (ST.env.tint = v))), field(t("Contact shadows"), check(ST.env.shadows, (v) => (ST.env.shadows = v))));
	return rows;
}
function panelMats() {
	const a = cur();
	if (!a) return [];
	const ramps = Object.fromEntries((ST.out?.meta.materials ?? []).map((m) => [m.name, m]));
	return Object.entries(a.doc.materials).map(([name, m]) =>
		h("div", { className: "stu-card" },
			h("div", { className: "stu-row" }, color(m.color, (v) => ((m.color = v), edited())), h("b", {}, name), select(m.kind || "matte", KINDS, (v) => ((m.kind = v), edited()))),
			h("div", { className: "stu-ramp", "aria-hidden": "true" }, (ramps[name]?.ramp ?? []).map((c, i) => h("i", { style: `background:${c}`, className: i === ramps[name].base ? "base" : "" })), ramps[name] ? h("i", { style: `background:${ramps[name].outline}`, className: "line" }) : null),
			field(t("Emission"), range(m.emission ?? 0, 0, 1, 0.05, (v) => ((m.emission = v), edited()))),
			field(t("Gloss"), range(m.gloss ?? 1, 0, 1, 0.05, (v) => ((m.gloss = v), edited()))),
			field(t("Tone contrast"), range(m.contrast ?? 1, 0.4, 1.8, 0.05, (v) => ((m.contrast = v), edited()))),
			field(t("Roundness"), range(m.round ?? 0, 0, 0.7, 0.05, (v) => ((m.round = v), edited()))),
		),
	);
}
function panelModel() {
	const a = cur();
	if (!a) return [];
	const d = a.doc, s = d.shapes[ST.sel.shape], b = d.bones[ST.sel.bone];
	return [
		h("div", { className: "stu-head" }, t("Frame")),
		formOf(d.view, edited),
		h("div", { className: "stu-head" }, t("Shapes")),
		h("div", { className: "stu-row" },
			select(ST.sel.shape, d.shapes.map((x, i) => [i, `${i} · ${x.name || x.prim.type} · ${x.bone}`]), (v) => ((ST.sel.shape = +v), paintPanel())),
			h("button", { type: "button", onclick: () => (d.shapes.splice(ST.sel.shape + 1, 0, structuredClone(s)), ST.sel.shape++, edited(), paintPanel()), disabled: !s }, t("Duplicate")),
			h("button", { type: "button", onclick: () => (d.shapes.splice(ST.sel.shape, 1), (ST.sel.shape = Math.max(0, ST.sel.shape - 1)), edited(), paintPanel()), disabled: d.shapes.length < 2 }, t("Delete")),
		),
		s ? [field(t("Bone"), select(s.bone, d.bones.map((x) => x.name), (v) => ((s.bone = v), edited()))), field(t("Material"), select(s.material, Object.keys(d.materials), (v) => ((s.material = v), edited()))), formOf(s, edited, ["bone", "material"])] : null,
		h("div", { className: "stu-head" }, t("Bones")),
		select(ST.sel.bone, d.bones.map((x, i) => [i, `${x.name}${x.parent ? ` ← ${x.parent}` : ""}`]), (v) => ((ST.sel.bone = +v), paintPanel())),
		b ? formOf(b, edited, ["name", "parent"]) : null,
		d.springs?.length ? [h("div", { className: "stu-head" }, t("Springs")), d.springs.map((sp) => h("div", { className: "stu-card" }, formOf(sp, edited)))] : null,
	];
}
function panelAnim() {
	const a = cur();
	const c = a?.doc.clips[ST.clip];
	if (!c) return [];
	const key = c.keys[ST.sel.key];
	const rest = Object.fromEntries(Object.entries(c).filter(([k]) => !["keys", "duration", "loop", "on", "desc"].includes(k)));
	return [
		field(t("Duration"), num(c.duration, (v) => ((c.duration = Math.max(0.05, v)), edited()), { step: 0.05, min: 0.05 })),
		field(t("Loop"), check(c.loop !== false, (v) => ((c.loop = v), edited()))),
		field(t("Pose step"), seg(c.on || 1, [[1, "1"], [2, "2"], [3, "3"], [4, "4"]], (v) => ((c.on = +v), edited(), paintPanel()))),
		h("div", { className: "stu-head" }, t("Keys")),
		h("div", { className: "stu-row" },
			select(ST.sel.key, c.keys.map((k, i) => [i, `${i} · ${k.t.toFixed(3)} s${k.ease ? ` · ${k.ease}` : ""}`]), (v) => ((ST.sel.key = +v), seek(Math.round(c.keys[+v].t * 60)), paintPanel())),
			h("button", { type: "button", disabled: !key, onclick: () => (c.keys.splice(ST.sel.key + 1, 0, { ...structuredClone(key), t: +(key.t + 0.05).toFixed(3) }), ST.sel.key++, edited(), paintPanel()) }, t("Duplicate")),
			h("button", { type: "button", disabled: c.keys.length < 2, onclick: () => (c.keys.splice(ST.sel.key, 1), (ST.sel.key = Math.max(0, ST.sel.key - 1)), edited(), paintPanel()) }, t("Delete")),
		),
		key ? [field(t("Time"), num(key.t, (v) => ((key.t = v), edited(), paintTimeline()), { step: 0.01, min: 0 })), field(t("Easing"), select(key.ease ?? "", EASES.map((e) => [e, e || "inout"]), (v) => ((key.ease = v), edited()))), formOf(key, edited, ["t", "ease"])] : null,
		h("div", { className: "stu-head" }, t("Effects")),
		formOf(rest, () => (Object.assign(c, rest), edited())),
	];
}
function panelExport() {
	const a = cur();
	if (!a) return [];
	const e = ST.exp;
	return [
		field(t("Folder"), h("span", { className: "stu-row" }, h("input", { type: "text", value: e.dir, onchange: (ev) => (e.dir = ev.target.value) }), h("button", { type: "button", onclick: async () => { const p = await io.pickFolder(e.dir || (await io.homeDir()), t("Export folder")); if (p) (e.dir = p), paintPanel(); } }, t("Choose")))),
		field(t("Sizes"), h("span", { className: "stu-seg" }, SIZES.map((s) => h("button", { type: "button", className: e.sizes.includes(s) ? "on" : "", "aria-pressed": String(e.sizes.includes(s)), onclick: () => ((e.sizes = e.sizes.includes(s) ? e.sizes.filter((x) => x !== s) : [...e.sizes, s].sort((x, y) => x - y)), paintPanel()) }, String(s))))),
		field(t("Single frames"), check(e.frames, (v) => (e.frames = v))),
		field(t("GIF scale"), seg(e.gif, [1, 2, 4, 8], (v) => ((e.gif = +v), paintPanel()))),
		h("div", { className: "stu-row" }, h("button", { type: "button", className: "primary", disabled: !e.sizes.length || ST.busy, onclick: runExport }, t("Export"))),
		h("div", { className: "stu-sep" }),
		h("div", { className: "stu-row" }, h("button", { type: "button", onclick: () => saveAsset(false) }, t("Save asset")), h("button", { type: "button", onclick: () => saveAsset(true) }, t("Save as copy")), h("button", { type: "button", onclick: importAsset }, t("Open asset file"))),
	];
}
export async function runExport() {
	const a = cur(), e = ST.exp;
	if (!a) return;
	if (!e.dir) e.dir = `${await io.homeDir()}/export`;
	ST.busy = true;
	paintStatus();
	try {
		const done = [];
		for (const res of e.sizes) {
			const dir = `${e.dir}/${a.doc.name}_${res}`;
			await invoke("engine_export", { asset: JSON.stringify(a.doc), style: { ...ST.style, res }, dir, name: a.doc.name, clips: null, frames: e.frames, gifScale: e.gif });
			done.push(dir);
		}
		ST.error = "";
		ST.note = t("Exported to {dir}", { dir: e.dir });
		return done;
	} catch (err) {
		ST.error = String(err);
	} finally {
		ST.busy = false;
		paintStatus();
	}
}
async function saveAsset(copy, as) {
	const a = cur();
	if (!a) return;
	const dir = await userDir();
	await io.ensureDir(dir);
	let name = a.doc.name;
	if (copy || a.builtin) {
		const taken = new Set(ST.assets.map((x) => x.doc.name));
		let i = 2;
		while (taken.has(`${a.doc.name}_${i}`)) i++;
		name = a.builtin && !copy && !ST.assets.some((x) => !x.builtin && x.doc.name === a.doc.name) ? a.doc.name : `${a.doc.name}_${i}`;
	}
	if (as) name = as;
	const doc = { ...structuredClone(a.doc), name };
	const path = a.path && !copy ? a.path : `${dir}/${name}.zpa.json`;
	await io.writeText(path, JSON.stringify(doc));
	a.dirty = false;
	await loadUserAssets();
	ST.cur = `file:${path}`;
	ST.note = t("Saved: {path}", { path });
	paintAll();
	return path;
}
async function importAsset() {
	const path = await io.pickAsset(await userDir()).catch(() => null);
	if (!path) return;
	try {
		const doc = JSON.parse(await io.readText(path));
		await invoke("engine_check", { asset: JSON.stringify(doc) });
		ST.assets = ST.assets.filter((x) => x.id !== `file:${path}`).concat({ id: `file:${path}`, path, doc });
		pick(`file:${path}`);
	} catch (e) {
		ST.error = String(e);
		paintStatus();
	}
}
async function loadUserAssets() {
	try {
		const list = await invoke("engine_list", { dir: await userDir() });
		const user = [];
		for (const [path] of list) {
			try {
				user.push({ id: `file:${io.normPath(path)}`, path: io.normPath(path), doc: JSON.parse(await io.readText(path)) });
			} catch {}
		}
		const dirty = new Map(ST.assets.filter((a) => a.dirty && !a.builtin).map((a) => [a.id, a]));
		ST.assets = [...ST.assets.filter((a) => a.builtin), ...user.map((u) => dirty.get(u.id) ?? u)];
	} catch {}
}

// ---------- Layout ----------
function pick(id) {
	ST.cur = id;
	const a = cur();
	const clips = Object.keys(a?.doc.clips ?? {});
	ST.clip = clips.includes("idle") ? "idle" : (clips[0] ?? null);
	ST.sel = { shape: 0, bone: 0, key: 0 };
	ST.note = "";
	ST.frame = 0;
	clock = 0;
	ST.style = { res: ST.style.res };
	paintAll();
	rerender();
}
function seek(f) {
	const n = ST.out?.meta.frames ?? 1;
	ST.frame = Math.max(0, Math.min(n - 1, f));
	clock = ST.frame;
	ST.playing = false;
	paintTimeline();
}
function paintList() {
	const a = cur();
	put($(".stu-assets", root),
		ST.assets.map((x) => h("button", { type: "button", className: `stu-asset${x.id === ST.cur ? " on" : ""}`, "aria-pressed": String(x.id === ST.cur), onclick: () => pick(x.id) }, h("span", {}, x.doc.name), x.dirty ? h("i", { className: "dot", "aria-label": t("Unsaved changes") }) : null, x.builtin ? h("small", {}, t("Built-in")) : null)),
	);
	put($(".stu-clips", root),
		h("button", { type: "button", className: ST.clip === null ? "on" : "", onclick: () => ((ST.clip = null), (ST.frame = 0), paintList(), rerender()) }, t("Rest pose")),
		Object.entries(a?.doc.clips ?? {}).map(([n, c]) => h("button", { type: "button", className: ST.clip === n ? "on" : "", title: c.desc || n, onclick: () => ((ST.clip = n), (ST.frame = 0), (clock = 0), (ST.sel.key = 0), (ST.playing = true), paintList(), paintPanel(), rerender()) }, n)),
	);
}
function paintPanel() {
	const body = { render: panelRender, light: panelLight, mats: panelMats, model: panelModel, anim: panelAnim, export: panelExport }[ST.tab]();
	put($(".stu-tabs", root), TABS.map(([k, name]) => h("button", { type: "button", role: "tab", "aria-selected": String(ST.tab === k), className: ST.tab === k ? "on" : "", onclick: () => ((ST.tab = k), paintPanel()) }, t(name))));
	put($(".stu-panel", root), body);
}
function paintTimeline() {
	const m = ST.out?.meta, n = m?.frames ?? 1;
	const c = cur()?.doc.clips[ST.clip];
	const bar = $(".stu-track", root);
	put(bar,
		// held frames (pose unchanged) are shaded; key times are ticks
		(m?.held ?? []).map((hd, i) => (hd ? h("i", { className: "held", style: `left:${(i / n) * 100}%;width:${100 / n}%` }) : null)),
		(c?.keys ?? []).map((k, i) => h("i", { className: `key${i === ST.sel.key ? " on" : ""}`, style: `left:${Math.min(100, ((k.t * 60) / n) * 100)}%` })),
		h("i", { className: "head" }),
	);
	put($(".stu-play", root), ST.playing ? "❚❚" : "▶");
	paintPlayhead();
}
function paintPlayhead() {
	const n = ST.out?.meta.frames ?? 1;
	const hd = $(".stu-track .head", root);
	if (hd) hd.style.left = `${((ST.frame + 0.5) / n) * 100}%`;
	$(".stu-count", root).textContent = `${ST.frame + 1} / ${n} · ${((ST.frame / 60) * 1000).toFixed(0)} ms`;
}
function paintStatus() {
	const m = ST.out?.meta;
	const el = $(".stu-status", root);
	if (!el) return;
	put(el, ST.error ? h("span", { className: "err", role: "alert" }, ST.error) : [m ? h("span", {}, `${m.frame}×${m.frame} · ${m.frames} ${t("frames")} · ${m.render_ms.toFixed(0)} ms · ${(m.render_ms / m.frames).toFixed(2)} ms/${t("frame")}`) : null, ST.busy ? h("span", { className: "busy" }, t("Rendering")) : null, ST.note ? h("span", {}, ST.note) : null]);
}
function paintSpeed() {
	put($(".stu-speed", root), seg(ST.speed, [[0.1, "0.1×"], [0.25, "0.25×"], [0.5, "0.5×"], [1, "1×"]], (v) => ((ST.speed = +v), paintSpeed())));
}
function paintViews() {
	put($(".stu-views", root), VIEWS.map((v) => h("button", { type: "button", className: ST.view === v ? "on" : "", "aria-pressed": String(ST.view === v), onclick: () => ((ST.view = v), paintViews()) }, t(VIEW_NAME[v]))));
}
function paintAll() {
	paintList();
	paintViews();
	paintPanel();
	paintTimeline();
	paintSpeed();
	paintStatus();
}

export function studioScreen() {
	if (root) return root;
	cv = h("canvas", { className: "stu-cv" });
	const stage = h("div", { className: "stu-stage" }, cv);
	stage.addEventListener("pointermove", (e) => {
		const r = cv.getBoundingClientRect();
		pointer = [((e.clientX - r.left) / r.width) * cv.width, ((e.clientY - r.top) / r.height) * cv.height];
	});
	stage.addEventListener("pointerleave", () => (pointer = null));
	const track = h("div", { className: "stu-track", role: "slider", "aria-label": t("Frame"), tabindex: "0" });
	const scrub = (e) => {
		const r = track.getBoundingClientRect();
		seek(Math.floor(((e.clientX - r.left) / r.width) * (ST.out?.meta.frames ?? 1)));
	};
	track.addEventListener("pointerdown", (e) => (track.setPointerCapture(e.pointerId), scrub(e)));
	track.addEventListener("pointermove", (e) => e.buttons && scrub(e));
	track.addEventListener("keydown", (e) => (e.key === "ArrowLeft" ? seek(ST.frame - 1) : e.key === "ArrowRight" ? seek(ST.frame + 1) : null));
	root = h("div", { className: "studio" },
		h("aside", { className: "stu-left" }, h("div", { className: "stu-head" }, t("Assets")), h("div", { className: "stu-assets" }), h("div", { className: "stu-head" }, t("Animations")), h("div", { className: "stu-clips" }), h("div", { className: "grow" }), h("button", { type: "button", onclick: closeStudio }, t("Back to board"))),
		h("section", { className: "stu-center" },
			h("div", { className: "stu-bar" }, h("div", { className: "stu-views", role: "group", "aria-label": t("Channel") }), h("span", { className: "grow" }),
				h("input", { type: "color", value: ST.bg, "aria-label": t("Background"), oninput: (e) => ((ST.bg = e.target.value), (stage.style.background = ST.bg)) }),
				h("button", { type: "button", "aria-label": t("Zoom out"), onclick: () => ((ST.zoom = Math.max(1, (ST.zoom || parseInt($(".stu-zoom", root).textContent)) - 1)), sizeCanvas()) }, "−"), h("span", { className: "stu-zoom" }, ""), h("button", { type: "button", "aria-label": t("Zoom"), onclick: () => ((ST.zoom = (ST.zoom || parseInt($(".stu-zoom", root).textContent)) + 1), sizeCanvas()) }, "+"), h("button", { type: "button", onclick: () => ((ST.zoom = 0), sizeCanvas()) }, t("Fit"))),
			stage,
			h("div", { className: "stu-time" },
				h("button", { type: "button", "aria-label": t("Previous frame"), onclick: () => seek(ST.frame - 1) }, "◀"),
				h("button", { type: "button", className: "stu-play", "aria-label": t("Play"), onclick: () => ((ST.playing = !ST.playing), (clock = ST.frame), paintTimeline()) }, "▶"),
				h("button", { type: "button", "aria-label": t("Next frame"), onclick: () => seek(ST.frame + 1) }, "▶▏"),
				track,
				h("span", { className: "stu-count" }),
				h("span", { className: "stu-speed" }),
			),
			h("div", { className: "stu-status" }),
		),
		h("aside", { className: "stu-right" }, h("div", { className: "stu-tabs", role: "tablist" }), h("div", { className: "stu-panel" })),
	);
	stage.style.background = ST.bg;
	R = new SpriteRenderer(cv.getContext("webgl2", { antialias: false, alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true }), FRAG);
	new ResizeObserver(() => root.isConnected && sizeCanvas()).observe(stage);
	const clips = Object.keys(cur()?.doc.clips ?? {});
	ST.clip = clips.includes("idle") ? "idle" : (clips[0] ?? null);
	paintAll();
	loadUserAssets().then(paintList);
	rerender();
	cancelAnimationFrame(raf);
	raf = requestAnimationFrame(draw);
	return root;
}
export function openStudio() {
	S.studio = true;
	import("./view.js").then((m) => m.renderAll());
}
export function closeStudio() {
	S.studio = false;
	import("./view.js").then((m) => m.renderAll());
}
// For the MCP server and tests: current studio state, and changes by the same paths the controls use
export const studioState = () => ({ open: !!S.studio, asset: cur()?.doc.name ?? null, path: cur()?.path ?? null, builtin: !!cur()?.builtin, unsaved: !!cur()?.dirty, assets: ST.assets.map((a) => a.doc.name), clip: ST.clip, clips: Object.keys(cur()?.doc.clips ?? {}), view: ST.view, tab: ST.tab, style: ST.style, frame: ST.frame, frames: ST.out?.meta.frames ?? 0, render_ms: ST.out?.meta.render_ms ?? null, error: ST.error, busy: ST.busy });
export function studioSet(a = {}) {
	if (a.asset) {
		const x = ST.assets.find((s) => s.doc.name === a.asset);
		if (!x) throw new Error(`no asset named ${a.asset}`);
		if (x.id !== ST.cur) pick(x.id);
	}
	if (a.clip !== undefined) (ST.clip = a.clip), (ST.frame = 0), (clock = 0);
	// edits of the current asset document: [{ path: "materials.jelly.color", value: "#ff5a1f" }, ...] (numbers index lists)
	if (a.edit?.length) {
		const doc = cur()?.doc;
		if (!doc) throw new Error("no asset is selected");
		for (const { path, value } of a.edit) {
			const keys = String(path).split(".");
			let o = doc;
			for (const k of keys.slice(0, -1)) {
				if (o[k] === undefined || o[k] === null) throw new Error(`${path}: ${k} does not exist`);
				o = o[k];
			}
			const last = keys.at(-1);
			if (value === null) Array.isArray(o) ? o.splice(+last, 1) : delete o[last];
			else o[last] = value;
		}
		cur().dirty = true;
	}
	if (a.lights) ST.lights = a.lights;
	if (a.env) Object.assign(ST.env, a.env);
	if (a.sel) Object.assign(ST.sel, a.sel);
	if (a.zoom !== undefined) ST.zoom = a.zoom;
	if (a.style) Object.assign(ST.style, a.style);
	if (a.view) ST.view = a.view;
	if (a.tab) ST.tab = a.tab;
	if (a.playing !== undefined) ST.playing = !!a.playing;
	if (a.frame !== undefined) seek(a.frame);
	if (a.speed) ST.speed = a.speed;
	if (root) paintAll(), sizeCanvas(), schedule(10);
	return studioState();
}
export const studioSave = ({ copy = false, name } = {}) => saveAsset(copy, name);
