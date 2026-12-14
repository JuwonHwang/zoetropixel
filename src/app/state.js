// App-wide state, constants, palette library, image keys, small helpers. Imports no other app module
import { lang, t } from "../i18n/i18n.js";
import { framePos } from "./sheet.js";
export const DIRS = ["s", "sw", "w", "nw", "n", "ne", "e", "se"];
export const DIR_NAME = { s: "Front", sw: "Front left", w: "Left", nw: "Back left", n: "Back", ne: "Back right", e: "Right", se: "Front right" };
export const COMPASS = [["nw", "n", "ne"], ["w", null, "e"], ["sw", "s", "se"]];
const norm = (a) => ((Math.round(a) % 360) + 360) % 360;
// Direction angle → direction key in sheet tags (same convention as voxel.js dirKey) · nearest 8-way slot
export const dirKeyOf = (a) => (norm(a) % 45 === 0 ? DIRS[norm(a) / 45] : `a${norm(a)}`);
export const slotOf = (a) => DIRS[Math.round(norm(a) / 45) % 8];
// Tag for an anim + compass slot: exact name match, else the tag whose angle falls in that slot (e.g. 75° goes in the left slot)
export const tagFor = (meta, anim, dir) => meta.tags.find((x) => x.name === `${anim}_${dir}`) ?? meta.tags.find((x) => x.angle != null && x.name === `${anim}_${dirKeyOf(x.angle)}` && slotOf(x.angle) === dir);
// Direction label: compass name for the 8 directions, else nearest compass name + angle
export const dirLabel = (a) => (norm(a) % 45 === 0 ? t(DIR_NAME[slotOf(a)]) : `${t(DIR_NAME[slotOf(a)])} ${norm(a)}°`);

// View presets set elevation and the direction list together. Side view also turns the profiles toward the front by `turn`
export const SIDE_TURNS = [0, 15, 30];
// View presets set only the view angle. The directions are a separate setting (any count with any view)
export const VIEW_PRESETS = { side: { elev: 0 }, quarter: { elev: 30 }, top: { elev: 90 } };
// Side view's left/right pair, turned toward the front by turn degrees (a direction shortcut shown with the side preset)
export const sidePair = (turn) => [90 - turn, 270 + turn];
const sameSet = (a, b) => a.length === b.length && [...a].map(norm).sort((x, y) => x - y).join() === [...b].map(norm).sort((x, y) => x - y).join();
// Which preset the current view angle matches. Docs set to 'Custom' stay custom even when values match
export function presetOf(d) {
	if (d.viewPreset === "custom") return { k: "custom" };
	for (const k of ["side", "quarter", "top"])
		if (d.elev === VIEW_PRESETS[k].elev) return k === "side" ? { k, turn: [d.sideTurn ?? 15, ...SIDE_TURNS].find((n) => sameSet(d.angles, sidePair(n))) ?? null } : { k };
	return { k: "custom" };
}
export const ANIM_NAME = { idle: "Idle", walk: "Walk", run: "Run", attack: "Attack", hit: "Hit", down: "Down" };
export const ANIM_DESC = {
	idle: "Stands in place; the body rises and falls slightly as if breathing.",
	walk: "Walks in place. Arms and legs swing back and forth in turn.",
	run: "Runs in place. Strides and arm swings are larger than walking.",
	attack: "Swings a weapon or hand to strike forward.",
	hit: "Takes damage; the body leans back and returns.",
	down: "Loses strength and falls to the ground.",
};
// Built-in anims use the app's name and description; anims added in chat use the model's (k.anim name · desc)
// Where an animation's name and description come from: the model, the agent's suggestions for this model
// (d.animSuggest = [{ id, name, desc }]) or what the user added (d.customAnims = { id: { name, desc } }); old ids fall back to the built-in names
const animMeta = (d, a) => d?.model?.anims?.[a]?.name ? d.model.anims[a] : (d?.animSuggest?.find((x) => x.id === a) ?? d?.customAnims?.[a] ?? null);
export const animLabel = (d, a) => animMeta(d, a)?.name ?? (ANIM_NAME[a] ? t(ANIM_NAME[a]) : a);
export const animDesc = (d, a) => animMeta(d, a)?.desc || (ANIM_DESC[a] ? t(ANIM_DESC[a]) : "");
// Selectable anims: what the model has, what the agent suggested for it, what the user added, and what is selected
// Before a model exists the built-in motions are offered, so motions can be chosen while picking a candidate
export const animIds = (d) => [...new Set([...Object.keys(d?.model?.anims ?? (d?.voxel ? {} : ANIM_NAME)), ...(d?.animSuggest ?? []).map((x) => x.id), ...Object.keys(d?.customAnims ?? {}), ...(d?.anims ?? [])])];
// Stage tabs: candidate images (2D) → 3D model → sprite animation (2D)
export const STAGES = [["image", "2D image"], ["voxel", "3D model"], ["anim", "2D animation"]];
export const STAGE_NAME = Object.fromEntries(STAGES);
// 3D method: "voxel" (cells) or "mesh" (shapes made of triangles). Both use the same stages, renderer and 3D view
// 3D method of a project. "engine": the asset of the Rust engine (shapes on bones, clips), the method of new projects.
// "voxel" and "mesh": model.mjs drawn by the app's own renderer; projects made with them keep that pipeline
export const METHODS = ["engine", "voxel", "mesh"];
export const isMesh = (d) => d?.method === "mesh";
export const isEngine = (d) => d?.method === "engine";
export let HOME_DIR = ""; // Documents/ZoetroPixel (set at startup)
export const setHomeDir = (p) => (HOME_DIR = p);
export const GAME_DIR_KEY = "zoetropixel-game-dir";
export const ENGINE_KEY = "zoetropixel-export-engine";

// ---------- Palette library (kept in the app; docs get a copy of the chosen palette) ----------
export const BUILTIN_PALETTES = [
	{ id: "pico8", name: "PICO-8", origin: "PICO-8 default palette (Lexaloffle)", colors: ["#000000", "#1d2b53", "#7e2553", "#008751", "#ab5236", "#5f574f", "#c2c3c7", "#fff1e8", "#ff004d", "#ffa300", "#ffec27", "#00e436", "#29adff", "#83769c", "#ff77a8", "#ffccaa"] },
	{ id: "sweetie16", name: "Sweetie 16", origin: "GrafxKid (Lospec)", colors: ["#1a1c2c", "#5d275d", "#b13e53", "#ef7d57", "#ffcd75", "#a7f070", "#38b764", "#257179", "#29366f", "#3b5dc9", "#41a6f6", "#73eff7", "#f4f4f4", "#94b0c2", "#566c86", "#333c57"] },
	{ id: "endesga32", name: "Endesga 32", origin: "ENDESGA (Lospec)", colors: ["#be4a2f", "#d77643", "#ead4aa", "#e4a672", "#b86f50", "#733e39", "#3e2731", "#a22633", "#e43b44", "#f77622", "#feae34", "#fee761", "#63c74d", "#3e8948", "#265c42", "#193c3e", "#124e89", "#0099db", "#2ce8f5", "#ffffff", "#c0cbdc", "#8b9bb4", "#5a6988", "#3a4466", "#262b44", "#181425", "#ff0044", "#68386c", "#b55088", "#f6757a", "#e8b796", "#c28569"] },
	{ id: "resurrect64", name: "Resurrect 64", origin: "Kerrie Lake (Lospec)", colors: ["#2e222f", "#3e3546", "#625565", "#966c6c", "#ab947a", "#694f62", "#7f708a", "#9babb2", "#c7dcd0", "#ffffff", "#6e2727", "#b33831", "#ea4f36", "#f57d4a", "#ae2334", "#e83b3b", "#fb6b1d", "#f79617", "#f9c22b", "#7a3045", "#9e4539", "#cd683d", "#e6904e", "#fbb954", "#4c3e24", "#676633", "#a2a947", "#d5e04b", "#fbff86", "#165a4c", "#239063", "#1ebc73", "#91db69", "#cddf6c", "#313638", "#374e4a", "#547e64", "#92a984", "#b2ba90", "#0b5e65", "#0b8a8f", "#0eaf9b", "#30e1b9", "#8ff8e2", "#323353", "#484a77", "#4d65b4", "#4d9be6", "#8fd3ff", "#45293f", "#6b3e75", "#905ea9", "#a884f3", "#eaaded", "#753c54", "#a24b6f", "#cf657f", "#ed8099", "#831c5d", "#c32454", "#f04f78", "#f68181", "#fca790", "#fdcbb0"] },
	{ id: "slso8", name: "SLSO8", origin: "Luis Miguel Maldonado (Lospec)", colors: ["#0d2b45", "#203c56", "#544e68", "#8d697a", "#d08159", "#ffaa5e", "#ffd4a3", "#ffecd6"] },
].map((p) => ({ ...p, builtin: true }));
export const PAL_KEY = "zoetropixel-palettes";
export const myPalettes = JSON.parse(localStorage.getItem(PAL_KEY) ?? "[]");
export const savePalettes = () => localStorage.setItem(PAL_KEY, JSON.stringify(myPalettes));
export const library = () => [...BUILTIN_PALETTES, ...myPalettes];
export const paletteById = (id) => library().find((p) => p.id === id) ?? null;
export const palCopy = (p) => (p ? { id: p.id, name: p.name, colors: [...p.colors] } : null);
export let palSeq = Date.now();
export const nextPalSeq = () => ++palSeq;
export const PANEL_STAGE = { cands: "image", voxel: "voxel", sprite: "anim", anim: "anim" };
export const EXT = { pix: ".pix", png: ".png", gif: ".gif" };
export const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";

// ---------- Images ----------
// Images are kept as key → { url (data URL), meta (sheet info) }. Project files embed the images they use as data URLs
export const ASSETS = new Map();
export const IMG = new Map(); // key → Image
export const loadImg = (src) => Object.assign(new Image(), { src });
export function addAsset(key, url, meta = null) {
	if (ASSETS.has(key)) return;
	ASSETS.set(key, { url, meta });
	IMG.set(key, loadImg(url));
}
export const img = (key) => IMG.get(key);
export const candKey = (i, d) => d?.candKeys?.[i] ?? `cand-${i + 1}`;
export const sheetOf = (src) => ASSETS.get(src).meta;
// Image keys a doc uses
export function assetKeys(d) {
	const keys = new Set(d.versions.flatMap((v) => (v.maps ? [v.src, `${v.src}:alb`, `${v.src}:nm`] : [v.src])));
	for (const i of d.cands) keys.add(candKey(i, d));
	for (const k of d.refs ?? []) keys.add(k);
	return [...keys];
}
export function frameIndex(src, anim, dir, f) {
	const t = tagFor(sheetOf(src), anim, dir);
	if (!t) return 0;
	return t.from + (((f % (t.to - t.from + 1)) + (t.to - t.from + 1)) % (t.to - t.from + 1));
}
// How long frame f of an animation stays on screen (ms). Animations in one sheet can have different fps
export function frameMs(src, anim, dir, f) {
	const m = sheetOf(src);
	return m.ms?.[frameIndex(src, anim, dir, f)] ?? m.ms?.[0] ?? 200;
}
export const animLen = (src, anim) => {
	const t = sheetOf(src).tags.find((x) => x.name === `${anim}_s`) ?? sheetOf(src).tags.find((x) => x.name.startsWith(`${anim}_`));
	return t ? t.to - t.from + 1 : 1;
};
export function drawFrame(cv, src, idx, scale) {
	const m = sheetOf(src);
	cv.width = m.w * scale;
	cv.height = m.h * scale;
	const ctx = cv.getContext("2d");
	ctx.imageSmoothingEnabled = false;
	ctx.clearRect(0, 0, cv.width, cv.height);
	const im = img(src);
	cv._want = `${src}|${idx}|${scale}`;
	const p = framePos(m, idx);
	// complete is also true for a broken image, which drawImage rejects: draw nothing then
	if (im?.complete) im.naturalWidth && ctx.drawImage(im, p.x, p.y, m.w, m.h, 0, 0, m.w * scale, m.h * scale);
	// A just-made version is still loading its images: redraw once loaded (unless another image was drawn meanwhile)
	else im?.addEventListener("load", () => cv._want === `${src}|${idx}|${scale}` && drawFrame(cv, src, idx, scale), { once: true });
}

// ---------- Small helpers ----------
export const $ = (s, el = document) => el.querySelector(s);
export function h(tag, props = {}, ...kids) {
	const e = document.createElement(tag);
	for (const [k, v] of Object.entries(props ?? {})) {
		if (v === undefined || v === null || v === false) continue;
		if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
		else if (["className", "textContent", "value", "checked", "disabled", "hidden", "htmlFor"].includes(k)) e[k] = v;
		else if (k === "style") e.style.cssText = v;
		else e.setAttribute(k, v === true ? "" : v);
	}
	for (const c of kids.flat(3)) if (c !== null && c !== undefined && c !== false) e.append(c);
	return e;
}
export const put = (el, ...kids) => (el.replaceChildren(...kids.flat(3).filter((k) => k !== null && k !== undefined && k !== false)), el);
export const ICONS = {
	brush: '<path d="m14.622 17.897-10.68-2.913"/><path d="M18.376 2.622a1 1 0 1 1 3.002 3.002L17.36 9.643a.5.5 0 0 0 0 .707l.944.944a2.41 2.41 0 0 1 0 3.408l-.944.944a.5.5 0 0 1-.707 0L8.354 7.348a.5.5 0 0 1 0-.707l.944-.944a2.41 2.41 0 0 1 3.408 0l.944.944a.5.5 0 0 0 .707 0z"/><path d="M9 8c-1.804 2.71-3.97 3.46-6.583 3.948a.507.507 0 0 0-.302.819l7.32 8.883a1 1 0 0 0 1.185.204C12.735 20.405 16 16.792 16 15"/>',
	eraser: '<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/>',
	boxAdd: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M8 12h8"/><path d="M12 8v8"/>',
	pipette: '<path d="m2 22 1-1h3l9-9"/><path d="M3 21v-3l9-9"/><path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z"/>',
	plus: '<path d="M5 12h14M12 5v14"/>',
	open: '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
	save: '<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7M7 3v4a1 1 0 0 0 1 1h7"/>',
	export: '<path d="M12 3v12m5-7-5-5-5 5M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>',
	x: '<path d="M18 6 6 18M6 6l12 12"/>',
	pencil: '<path d="M21.17 6.81a1 1 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z"/><path d="m15 5 4 4"/>',
	sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
	trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
	play: '<path d="M7 4.5v15a.6.6 0 0 0 .9.5l12-7.5a.6.6 0 0 0 0-1L7.9 4a.6.6 0 0 0-.9.5z" fill="currentColor" stroke="none"/>',
	pause: '<rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/>',
	left: '<path d="m15 18-6-6 6-6"/>',
	right: '<path d="m9 18 6-6-6-6"/>',
	down: '<path d="m6 9 6 6 6-6"/>',
	pin: '<path d="M20 10c0 5-5.5 10.2-7.4 11.8a1 1 0 0 1-1.2 0C9.5 20.2 4 15 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
	hand: '<path d="M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-6-2.3l-3.6-3.6a2 2 0 0 1 2.8-2.8L7 15"/>',
	zoom: '<circle cx="11" cy="11" r="7.5"/><path d="m21 21-4.3-4.3M11 8v6M8 11h6"/>',
	check: '<path d="M20 6 9 17l-5-5"/>',
	spark: '<path d="M9.9 15.5a2 2 0 0 0-1.4-1.4l-6.1-1.6a.5.5 0 0 1 0-1l6.1-1.6a2 2 0 0 0 1.4-1.4l1.6-6.1a.5.5 0 0 1 1 0l1.6 6.1a2 2 0 0 0 1.4 1.4l6.1 1.6a.5.5 0 0 1 0 1l-6.1 1.6a2 2 0 0 0-1.4 1.4l-1.6 6.1a.5.5 0 0 1-1 0z"/>',
	stop: '<rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" stroke="none"/>',
	compare: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
	grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1"/><rect x="13.5" y="3.5" width="7" height="7" rx="1"/><rect x="13.5" y="13.5" width="7" height="7" rx="1"/><rect x="3.5" y="13.5" width="7" height="7" rx="1"/>',
	undo: '<path d="M3 12a9 9 0 1 0 9-9 9.8 9.8 0 0 0-6.7 2.7L3 8"/><path d="M3 3v5h5"/>',
	send: '<path d="m5 12 7-7 7 7M12 19V5"/>',
	image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
	box: '<path d="M21 8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4a2 2 0 0 0 1-1.7Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/>',
	film: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 3v18M17 3v18M3 7.5h4M3 12h18M3 16.5h4M17 7.5h4M17 16.5h4"/>',
	file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
	list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
	reveal: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
	warn: '<path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3M12 9v4M12 17h.01"/>',
	folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9l-.8-1.2A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
	rotl: '<path d="M3 12a9 9 0 1 0 9-9 9.8 9.8 0 0 0-6.7 2.7L3 8"/><path d="M3 3v5h5"/>',
	rotr: '<path d="M21 12a9 9 0 1 1-9-9 9.8 9.8 0 0 1 6.7 2.7L21 8"/><path d="M21 3v5h-5"/>',
	minus: '<path d="M5 12h14"/>',
	fit: '<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>',
};
export function icon(name, size = 16) {
	const t = document.createElement("template");
	t.innerHTML = `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
	return t.content.firstChild;
}
export const clock = (t) => new Date(t).toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit", hour12: false });
export const secs = (ms) => (ms < 60000 ? t("{s}s", { s: Math.round(ms / 1000) }) : t("{m}m {s}s", { m: Math.floor(ms / 60000), s: Math.round((ms % 60000) / 1000) }));
export const kbd = (k) => h("kbd", {}, k);

export const S = { docs: [], active: null, tool: null, menu: null, quit: false, sideTab: "agent", explorer: false, expQuery: "", expClosed: new Set(), leftTab: localStorage.getItem("zoetropixel-left-tab") ?? "files", dragging: false, verEdit: null };
export const doc = () => S.docs.find((d) => d.id === S.active) ?? null;
// Anims in a version's sheet (empty for a still): shows what was actually drawn, not what settings chose
export function verAnims(src) {
	const tags = sheetOf(src).tags;
	const names = [...new Set(tags.map((x) => x.name.replace(/_(?:[a-z]+|a\d+)$/, "")))];
	return names.length === 1 && names[0] === "idle" && tags.every((x) => x.from === x.to) ? [] : names;
}
