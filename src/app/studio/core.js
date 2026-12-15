// Studio state: the open assets' models, selection, view settings, preferences kept between runs, undo history.
// Nothing here calls the engine or builds DOM; the other studio modules read and change this state.
import { t } from "../../i18n/i18n.js";
import ENGINE_FIELDS from "./engine-fields.json";

export const BUILTIN = Object.entries(import.meta.glob("../../../assets/*.zpa.json", { eager: true, import: "default" })).map(([p, doc]) => ({ id: `builtin:${p.split("/").pop()}`, builtin: true, doc: structuredClone(doc), saved: JSON.stringify(doc) }));
export const SIZES = [16, 32, 64, 128, 256];
// material kinds (engine render.rs KINDS, through engine-fields.json)
export const KINDS = ENGINE_FIELDS.kinds;
export const EASES = ["linear", "hold", "in", "out", "inout", "in3", "out3", "inout3", "in5", "out5", "back", "backin", "elastic", "bounce", "smooth"];
// Channels the viewer can show. "lit" is the runtime relighting of the same textures a game loads.
export const CHANNELS = ["baked", "lit", "albedo", "normal", "normal_geo", "depth", "ao", "emission", "material", "motion"];
export const CHANNEL_NAME = { baked: "Baked light", lit: "Live light", albedo: "Albedo", normal: "Normal", normal_geo: "Geometric normal", depth: "Depth", ao: "AO", emission: "Emission", material: "Material ID", motion: "Motion vectors" };
export const WORKSPACES = [["model", "Structure"], ["style", "Style"], ["anim", "Animate"], ["light", "Light setup"]];
// Tabs of the first studio (kept for the MCP engine tool): tab → workspace
export const LEGACY_TAB = { render: "style", light: "light", mats: "style", model: "model", anim: "anim" };
export const CAMERA_KEYS = ["angle", "elev", "projection"];

const PREF_KEY = "zoetropixel-studio-ui";
const DEFAULT_LIGHTS = () => [
	{ kind: "dir", dir: [-0.55, 0.6, 0.58], color: "#ffffff", intensity: 1, on: true },
	{ kind: "point", pos: [0.2, 0.3, 0.35], color: "#ffb060", intensity: 1.3, radius: 1.4, on: true, follow: true },
	{ kind: "point", pos: [0.85, 0.55, 0.3], color: "#5aa0ff", intensity: 1.2, radius: 1.3, on: false, orbit: true },
];
const DEFAULT_ENV = () => ({ ambient: "#b8b8e0", ambientLevel: 0.8, tint: 0.4, shadows: true });
function loadPrefs() {
	try {
		return JSON.parse(localStorage.getItem(PREF_KEY) ?? "{}") ?? {};
	} catch {
		return {};
	}
}
const P = loadPrefs();

export const ST = {
	assets: [], // the open assets' models (project.js); BUILTIN are the examples a new asset can start from
	cur: null,
	clip: null,
	style: { res: SIZES.includes(P.res) ? P.res : 64 }, // preview overrides layered on the asset's style: size, camera
	ws: WORKSPACES.some(([k]) => k === P.ws) ? P.ws : "model",
	chan: P.chan ?? {}, // per workspace: [channel of the main pane, channel of the second pane]
	layout: P.layout ?? {}, // per workspace: single | split | sizes | maps | sheet
	sizesShown: P.sizesShown ?? [16, 32, 64, 128],
	sizesTrue: !!P.sizesTrue, // sizes compared at one zoom (true relative size) instead of each fitted
	modelCam: P.modelCam ?? { res: 256 }, // model view: own size; angle / elev only while a rotation is dragged in it
	playing: true,
	speed: P.speed ?? 1,
	frame: 0,
	zoom: 0, // 0 = fit
	pan: [0, 0],
	splitAt: P.splitAt ?? {}, // per workspace: share of the width the left view takes in the two-view layout
	modelZoom: 0, // the model view's own zoom and pan (0 = fit)
	modelPan: [0, 0],
	mouse: ["select", "orbit", "pan"].includes(P.mouse) ? P.mouse : "select", // what a left drag or click does in the views
	grid: !!P.grid,
	bg: P.bg ?? "checker", // checker | dark | light | #rrggbb
	overlay: P.overlay ?? true, // selection outline and light handles
	sel: { kind: null, shape: 0, bone: 0, key: 0, mat: null, light: 0, lightKind: "live", clipSel: null },
	lights: P.lights ?? DEFAULT_LIGHTS(),
	env: P.env ?? DEFAULT_ENV(),
	out: null, // { meta, set, images } of the last main render
	busy: false,
	findings: null, // the engine check of the project asset shown: { model: { state, report }, clips: { id: { state, report } } }
	timing: null, // the sheet's frame settings from the board: { all, busy, rows: [{ id, own, fps, sec, n }] } (setSheetTiming)
	timingSet: null, // (anim, key, value) changes them as the sheet stage does
	goStage: null, // (stage) shows a stage of the board: "image" (request) or "sheet"
	sheet: null, // the board's sheet settings for a project asset: { height, elev, view, palette, paletteName } (setSheetTiming)
	error: "",
	panel: { left: 252, right: 332, bottom: 256, leftOpen: true, rightOpen: true, bottomOpen: {}, assetsOpen: true, assetsH: 252, ...(P.panel ?? {}) },
	sections: P.sections ?? {}, // collapsed inspector sections by id
	treeQuery: "",
	tlZoom: 0, // px per frame; 0 = fit
	tlBones: P.tlBones ?? true,
	hover: null, // { x, y, hex, mat } under the pointer
	focusMode: false, // viewport only
};

// Each workspace remembers its own channels: lighting opens on the lit view, the others on the baked sprite
const DEFAULT_CHAN = { model: ["baked", "normal"], style: ["baked", "albedo"], anim: ["baked", "lit"], light: ["lit", "baked"] };
export const chan = (i = 0) => ST.chan[ST.ws]?.[i] ?? DEFAULT_CHAN[ST.ws][i];
export function setChan(i, v) {
	ST.chan[ST.ws] = [chan(0), chan(1)];
	ST.chan[ST.ws][i] = v;
	savePrefs();
	// the model workspace sets up the game lights while its pixel view shows the live light
	if (ST.ws === "model" && i === 0) bus.paint("inspector", "vpbar");
}
// Live lights are placed in the views: in the lighting workspace, and in the model workspace while its pixel view
// shows the live light (the game lights button)
export const lightMode = () => ST.ws === "light" || (ST.ws === "model" && chan(0) === "lit");
export function toggleGameLights() {
	if (chan(0) === "lit") setChan(0, ST.chanBeforeLit && ST.chanBeforeLit !== "lit" ? ST.chanBeforeLit : "baked");
	else (ST.chanBeforeLit = chan(0)), setChan(0, "lit");
}
Object.defineProperty(ST, "view", { get: () => chan(0), set: (v) => setChan(0, v), enumerable: false });
Object.defineProperty(ST, "viewB", { get: () => chan(1), set: (v) => setChan(1, v), enumerable: false });

let saveTimer = 0;
export function savePrefs() {
	clearTimeout(saveTimer);
	saveTimer = setTimeout(() => {
		const { cur, ws, chan, layout, sizesShown, sizesTrue, modelCam, speed, grid, bg, overlay, lights, env, panel, sections, tlBones, mouse, splitAt } = ST;
		try {
			localStorage.setItem(PREF_KEY, JSON.stringify({ cur, res: ST.style.res, ws, chan, layout, sizesShown, sizesTrue, modelCam: { res: modelCam.res }, speed, grid, bg, overlay, lights, env, panel, sections, tlBones , splitAt, mouse}));
		} catch {}
	}, 300);
}
export const resetLights = () => ((ST.lights = DEFAULT_LIGHTS()), (ST.env = DEFAULT_ENV()));

export const cur = () => ST.assets.find((a) => a.id === ST.cur) ?? null;
export const curClip = () => cur()?.doc.clips?.[ST.clip] ?? null;
export const isDirty = (a) => !!a && JSON.stringify(a.doc) !== a.saved;
export const DEFAULT_LAYOUT = { model: "split", style: "single", anim: "single", light: "split" };
export const layoutNow = () => ST.layout[ST.ws] ?? DEFAULT_LAYOUT[ST.ws];
export const bottomOpen = () => ST.panel.bottomOpen[ST.ws] ?? ST.ws === "anim";

// ---------- Repaint requests ----------
// The shell registers one painter per region; modules ask for regions by name. Requests in one tick are merged.
const painters = {};
let asked = new Set(), flushing = false;
export const perf = { paint: 0, paintMax: 0, paints: 0, draw: 0, drawMax: 0, gap: 0, gapMax: 0, frames: 0 };
export const perfReset = () => Object.assign(perf, { paint: 0, paintMax: 0, paints: 0, draw: 0, drawMax: 0, gap: 0, gapMax: 0, frames: 0 });
export const bus = {
	register: (name, fn) => (painters[name] = fn),
	paint(...names) {
		for (const n of names) if (n) asked.add(n);
		if (flushing) return;
		flushing = true;
		queueMicrotask(() => {
			flushing = false;
			const list = asked.has("all") ? Object.keys(painters) : [...asked];
			asked = new Set();
			const t0 = performance.now();
			for (const n of list) painters[n]?.();
			// UI timing, separate from the engine's render time: how long the panels took to redraw
			const ms = performance.now() - t0;
			(perf.paint = ms), (perf.paintMax = Math.max(perf.paintMax, ms)), perf.paints++;
		});
	},
	// set by the engine layer: ask for a new render of the current asset
	render: () => {},
	edited: () => {},
};

// ---------- Editing the asset document, with undo ----------
const UNDO_MAX = 120;
export function pushUndo(a, snapshot) {
	(a.undo ??= []).push(snapshot);
	if (a.undo.length > UNDO_MAX) a.undo.shift();
}
// key: edits with the same key within a second form one undo step (a slider drag, typing in one field)
export function edit(fn, { key = null, structural = false, quiet = false } = {}) {
	const a = cur();
	if (!a) return;
	const now = performance.now();
	const before = JSON.stringify(a.doc);
	try {
		fn(a.doc);
	} catch (e) {
		// a change that fails half way is taken back whole: the document and its history stay as they were
		a.doc = JSON.parse(before);
		throw e;
	}
	if (!(key && a.lastKey === key && now - (a.lastAt ?? 0) < 1000)) pushUndo(a, before);
	a.redo = [];
	a.lastKey = key;
	a.lastAt = now;
	a.dirty = isDirty(a);
	a.rev = (a.rev ?? 0) + 1;
	bus.edited(a);
	bus.render(structural ? 30 : 90);
	if (!quiet) bus.paint("header", "left", "timeline", "status", structural && "inspector");
}
// The next edit starts a new undo step even if it has the same key (after save, revert, a change of asset)
export const endEditRun = () => ST.assets.forEach((a) => (a.lastKey = null));
function swap(from, to) {
	const a = cur();
	if (!a?.[from]?.length) return false;
	(a[to] ??= []).push(JSON.stringify(a.doc));
	a.doc = JSON.parse(a[from].pop());
	a.lastKey = null;
	a.dirty = isDirty(a);
	a.rev = (a.rev ?? 0) + 1;
	bus.edited(a);
	clampSel();
	bus.render(30);
	bus.paint("all");
	return true;
}
export const undo = () => swap("undo", "redo");
export const redo = () => swap("redo", "undo");
export const canUndo = () => !!cur()?.undo?.length;
export const canRedo = () => !!cur()?.redo?.length;

// Selection indices stay inside the document after structural changes
export function clampSel() {
	const d = cur()?.doc;
	if (!d) return;
	const s = ST.sel;
	// the engine fills in lists a document leaves out, so they may be missing here
	s.shape = Math.max(0, Math.min((d.shapes?.length ?? 0) - 1, s.shape ?? 0));
	s.bone = Math.max(0, Math.min((d.bones?.length ?? 0) - 1, s.bone ?? 0));
	if (ST.clip && !d.clips?.[ST.clip]) ST.clip = Object.keys(d.clips ?? {})[0] ?? null;
	const keys = d.clips?.[ST.clip]?.keys ?? [];
	s.key = Math.max(0, Math.min(keys.length - 1, s.key ?? 0));
	if (s.mat && !d.materials?.[s.mat]) s.mat = null;
	s.light = Math.max(0, Math.min(ST.lights.length - 1, s.light ?? 0));
}

// ---------- Style values ----------
export const STYLE_DEFAULT = { res: 64, angle: 0, elev: 15, projection: "ortho", light: [-0.55, 0.6, 0.58], shadow_hue: 265, light_hue: 75, hue_shift: 1, bands: 0, outline: "outer", outline_color: "selout", outline_dark: "#1a1423", inner_lines: "auto", palette: [], dither: 0, ss: 0, clean: true, stable: true, snap: true, ao: 1, shadows: true, rim: 1, normal_px: 0.9, saturation: 1, contrast: 1 };
// Value in effect: preview override, then the asset's own style, then the engine default
// A project asset's sheet is drawn with the board's view angle and palette (engine project.rs style_for): the
// preview starts from them too, so what the model stage shows is what the next sheet holds
// How the sprite is drawn (outline, inner lines, tones) is a setting of the sheet, like its palette: on a project's
// asset these are kept with the sheet settings, not in the asset, so changing them never edits the model
export const SHEET_STYLE_KEYS = ["outline", "outline_color", "outline_dark", "inner_lines", "bands"];
const onSheet = () => !!(cur()?.project && ST.sheet && ST.sheetStyleSet);
export const sheetStyle = () => (cur()?.project && ST.sheet ? { elev: ST.sheet.elev, ...(ST.sheet.palette?.length ? { palette: ST.sheet.palette } : {}), ...(ST.sheet.style ?? {}) } : {});
// The style the views render with: the preview overrides over the sheet's values (the asset's own come from the engine)
export const viewStyle = () => ({ ...sheetStyle(), ...ST.style });
export const styleNow = (k) => ST.style[k] ?? sheetStyle()[k] ?? cur()?.doc.style?.[k] ?? STYLE_DEFAULT[k];
export const styleSource = (k) => (ST.style[k] !== undefined ? "preview" : sheetStyle()[k] !== undefined ? "sheet" : cur()?.doc.style?.[k] !== undefined ? "asset" : "default");
// Size and camera are view settings (not saved with the asset); every other style value is edited in the asset
export function setStyle(k, v, { key = `style.${k}` } = {}) {
	if (k === "res" || CAMERA_KEYS.includes(k)) {
		if (v === undefined) delete ST.style[k];
		else ST.style[k] = v;
		if (k === "res") (ST.zoom = 0), (ST.pan = [0, 0]);
		savePrefs();
		bus.render(k === "res" ? 10 : 60);
		bus.paint("vpbar", "status");
		return;
	}
	delete ST.style[k];
	if (SHEET_STYLE_KEYS.includes(k) && onSheet()) {
		ST.sheetStyleSet(k, v);
		bus.render(30);
		bus.paint("vpbar", "inspector", "status");
		return;
	}
	edit((d) => {
		d.style = { ...(d.style && typeof d.style === "object" ? d.style : {}) };
		if (v === undefined) delete d.style[k];
		else d.style[k] = v;
	}, { key });
}
// Preview overrides other than the size (set by the camera controls or the MCP engine tool)
export const overrides = () => Object.keys(ST.style).filter((k) => k !== "res");
export function keepOverrides() {
	const ks = overrides();
	if (!ks.length) return;
	const sheet = onSheet() ? ks.filter((k) => SHEET_STYLE_KEYS.includes(k)) : [];
	for (const k of sheet) ST.sheetStyleSet(k, ST.style[k]);
	const vals = Object.fromEntries(ks.filter((k) => !sheet.includes(k)).map((k) => [k, ST.style[k]]));
	ST.style = { res: ST.style.res };
	if (Object.keys(vals).length) edit((d) => (d.style = { ...(d.style && typeof d.style === "object" ? d.style : {}), ...vals }), { structural: true });
	else bus.render(30);
	bus.paint("vpbar");
}
export function dropOverrides() {
	ST.style = { res: ST.style.res };
	bus.render(30);
	bus.paint("vpbar", "inspector", "status");
}

export const uniqueName = (base, taken) => {
	if (!taken.includes(base)) return base;
	let i = 2;
	while (taken.includes(`${base}_${i}`)) i++;
	return `${base}_${i}`;
};
export const fmt = (v, digits = 3) => (typeof v === "number" ? String(+v.toFixed(digits)) : String(v ?? ""));
export const tt = t;
