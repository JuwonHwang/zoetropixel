// Engine studio shell: header (workspaces, asset, undo, save), the three panels around the viewport, the
// timeline, status line, keyboard shortcuts, and the file operations (new, open, save, revert, export).
import { invoke } from "@tauri-apps/api/core";
import { $, S, h, put } from "../state.js";
import * as io from "../io.js";
import { t } from "../../i18n/i18n.js";
import "./studio.css";
import { ST, BUILTIN, WORKSPACES, LEGACY_TAB, CHANNELS, CHANNEL_NAME, bus, cur, isDirty, undo, redo, canUndo, canRedo, savePrefs, clampSel, bottomOpen, layoutNow, uniqueName, overrides, edit, styleNow, perf, perfReset, endEditRun, expClips } from "./core.js";
import { schedule, rerender, seek, setPlaying, resetClock, startLoop, invalidate, unwant, auxBusy, onRendered } from "./engine.js";
import { ibtn, icon, popup, closePopup, splitter } from "./widgets.js";
import { viewport, rebuildViewport, setActions as setViewActions, setZoom, zoomBy, setMouse, toggleGrid, setLayout, cycleChannel, setSpace, paintBar } from "./viewport.js";
import { timeline, setTimelineActions, gotoKey, addKeyAtPlayhead, deleteKey, paintTimeline } from "./timeline.js";
import { leftPanel, setLeftActions, revealSelection, expandTo } from "./left.js";
import { inspector, setInspectorActions } from "./inspector.js";
import * as ops from "./ops.js";
import { loadProjectAsset, removeProjectAsset, flushProjectEdits } from "./project.js";
import { syncNativeMenu } from "../native-menu.js";

export { ST, flushProjectEdits };
const MOD = /Mac/.test(navigator.platform) ? "⌘" : "Ctrl+";
const IS_MAC = /Mac/.test(navigator.platform);
let root = null, headEl = null, statusEl = null;
const main = () => import("../main.js");
const userDir = async () => `${await io.homeDir()}/assets`;
const note = (text, action) => main().then((m) => m.toast(text, action));
function fail(e, what) {
	ST.error = "";
	main().then((m) => m.dialog({ title: what, sub: String(e), buttons: [{ label: t("Close"), value: null, primary: true }] }));
}
function blurField() {
	if (root?.contains(document.activeElement)) document.activeElement.blur?.();
}

// ---------- Assets: list, pick, save, open, new, revert, delete ----------
const fileName = (n) => String(n).replace(/[\\/:*?"<>|]/g, "_").trim() || "asset";
// A name no listed asset has and no file in the asset folder uses
async function freeName(dir, want) {
	const taken = ST.assets.map((x) => x.doc.name);
	let n = fileName(want);
	for (let i = 2; taken.includes(n) || (await io.exists(`${dir}/${n}.zpa.json`)); i++) n = `${fileName(want)}_${i}`;
	return n;
}
const isDoc = (d) => !!d && typeof d === "object" && !Array.isArray(d) && typeof d.name === "string";
async function loadUserAssets() {
	try {
		const list = await invoke("engine_list", { dir: await userDir() });
		const found = [];
		for (const [p] of list) {
			const path = io.normPath(p), id = `file:${path}`;
			try {
				const doc = JSON.parse(await io.readText(p));
				if (!isDoc(doc)) continue;
				const saved = JSON.stringify(doc);
				const have = ST.assets.find((a) => a.id === id);
				// an asset being edited, or one whose file did not change, keeps its object (and its undo history)
				found.push(have && (have.dirty || have.saved === saved) ? have : { id, path, doc, saved });
			} catch {}
		}
		const rest = ST.assets.filter((a) => !a.builtin && !found.some((f) => f.id === a.id) && (a.project || a.dirty || a.opened));
		ST.assets = [...ST.assets.filter((a) => a.builtin), ...found, ...rest];
		if (ST.wantCur && ST.assets.some((a) => a.id === ST.wantCur) && ST.cur !== ST.wantCur) pick(ST.wantCur);
		ST.wantCur = null;
	} catch {}
}
export function pick(id) {
	const a = ST.assets.find((x) => x.id === id);
	if (!a) return;
	if (a.project || cur()?.project) ST.error = a.projectError ?? "";
	ST.cur = id;
	const clips = Object.keys(a.doc.clips ?? {});
	ST.clip = clips.includes("idle") ? "idle" : (clips[0] ?? null);
	ST.sel = { ...ST.sel, kind: null, shape: 0, bone: 0, key: 0, mat: null, poseBone: null, fx: null };
	ST.note = "";
	resetClock();
	ST.playing = true;
	ST.style = { res: ST.style.res }; // the camera goes back to the asset's own
	ST.modelCam = { res: ST.modelCam.res, channel: ST.modelCam.channel };
	(ST.zoom = 0), (ST.pan = [0, 0]);
	unwant("size:"), unwant("model"), unwant("mask:");
	savePrefs();
	bus.paint("all");
	rebuildViewport();
	rerender();
}
function pickClip(name) {
	if (name === undefined) return;
	ST.clip = name;
	resetClock();
	ST.sel.key = 0;
	ST.sel.fx = null;
	ST.playing = !!name;
	bus.paint("left", "inspector", "timeline", "status");
	rerender();
}
// One save at a time: a second request waits for the first, so two writes never choose the same path
let saving = Promise.resolve();
function saveAsset(copy = false, as = null) {
	const run = saving.then(() => saveNow(copy, as));
	saving = run.catch(() => {});
	return run;
}
async function saveNow(copy, as) {
	// a value still being typed is committed first, so the file holds what the field shows
	blurField();
	const a = cur();
	if (!a) return null;
	try {
		if (a.project && !copy) {
			if (!(await flushProjectEdits(a.project))) return false;
			return await a.hooks.save();
		}
		const dir = await userDir();
		await io.ensureDir(dir);
		const inPlace = !!a.path && !copy && !as;
		const rev0 = a.rev ?? 0;
		const name = inPlace ? a.doc.name : await freeName(dir, as ?? (copy ? `${a.doc.name}_copy` : a.doc.name));
		const doc = { ...structuredClone(a.doc), name };
		const saved = JSON.stringify(doc);
		await invoke("engine_check", { asset: saved });
		const path = inPlace ? a.path : io.normPath(`${dir}/${name}.zpa.json`);
		await io.writeText(path, saved);
		const id = `file:${io.normPath(path)}`;
		if (inPlace) {
			// edits made while the file was being written stay unsaved
			a.saved = saved;
			a.dirty = JSON.stringify(a.doc) !== saved;
		} else {
			// a built-in asset or a copy becomes a new entry with its own history
			const fresh = { id, path: io.normPath(path), doc, saved, undo: [], redo: [], rev: 0, dirty: false };
			// saving a built-in asset moves the work to the new file: the built-in goes back to its original,
			// unless it was edited again while the file was being written
			if (!copy && (a.rev ?? 0) === rev0) (a.doc = JSON.parse(a.saved)), (a.dirty = false), (a.undo = []), (a.redo = []), (a.rev = rev0 + 1);
			ST.assets = ST.assets.filter((x) => x.id !== id).concat(fresh);
			endEditRun();
		}
		await loadUserAssets();
		if (ST.cur !== id && ST.assets.some((x) => x.id === id)) {
			ST.cur = id;
			savePrefs();
			rerender();
		}
		ST.note = t("Saved: {path}", { path });
		note(t("Saved {name}", { name }));
		bus.paint("all");
		return path;
	} catch (e) {
		fail(e, t("The asset could not be saved"));
		return null;
	}
}
async function openFile() {
	const picked = await io.pickAsset(await userDir()).catch(() => null);
	if (!picked) return;
	const path = io.normPath(picked), id = `file:${path}`;
	const have = ST.assets.find((x) => x.id === id);
	// a file that is already open with unsaved changes is shown as it is; it is not read again over the edits
	if (have?.dirty) return pick(id);
	try {
		const doc = JSON.parse(await io.readText(path));
		if (!isDoc(doc)) throw new Error(t("The file holds no asset document."));
		await invoke("engine_check", { asset: JSON.stringify(doc) });
		ST.assets = ST.assets.filter((x) => x.id !== id).concat({ id, path, doc, saved: JSON.stringify(doc), opened: true });
		pick(id);
	} catch (e) {
		fail(e, t("This file is not a valid engine asset"));
	}
}
const BLANK = (name) => ({ name, desc: "", view: { size: 2, pivot: [0.5, 0.9] }, bones: [{ name: "root", pos: [0, 0.5, 0] }], materials: { base: { kind: "matte", color: "#8aa0c8" } }, groups: { body: { blend: 0.05 } }, shapes: [{ name: "body", bone: "root", group: "body", material: "base", prim: { type: "sphere", r: 0.5 }, pos: [0, 0.5, 0] }], springs: [], ik: [], clips: {} });
async function prompt(title, initial, done, { label = t("Name") } = {}) {
	const m = await main();
	const input = h("input", { type: "text", value: initial, autofocus: true, spellcheck: "false", "aria-label": label });
	const ok = await m.dialog({ title, body: [input], buttons: [{ label: t("Cancel"), value: false }, { label: t("OK"), value: true, primary: true, disabled: () => !input.value.trim() }] });
	if (ok && input.value.trim()) return done(input.value.trim());
}
async function newAsset(from = null) {
	const taken = ST.assets.map((x) => x.doc.name);
	await prompt(from ? t("Duplicate {name} as a new asset", { name: from.doc.name }) : t("New asset"), uniqueName(from ? from.doc.name : "asset", taken), async (name) => {
		try {
			const dir = await userDir();
			await io.ensureDir(dir);
			name = await freeName(dir, name);
			const doc = from ? { ...structuredClone(from.doc), name } : BLANK(name);
			await invoke("engine_check", { asset: JSON.stringify(doc) });
			const path = io.normPath(`${dir}/${name}.zpa.json`);
			await io.writeText(path, JSON.stringify(doc));
			await loadUserAssets();
			ST.assetFilter = "all";
			pick(`file:${path}`);
			if (!from) (ST.ws = "model"), (ST.sel.kind = "shape"), bus.paint("all"), rebuildViewport();
			note(t("Created {name}", { name }));
		} catch (e) {
			fail(e, t("The asset could not be created"));
		}
	});
}
async function revert(a = cur()) {
	if (!a?.dirty || a.project) return;
	const m = await main();
	if (!(await m.confirmBox(t("Discard changes to {name}?", { name: a.doc.name }), t("The asset goes back to its last saved state. This cannot be undone."), t("Discard changes"), true))) return;
	a.doc = JSON.parse(a.saved);
	(a.dirty = false), (a.undo = []), (a.redo = []), (a.rev = (a.rev ?? 0) + 1);
	endEditRun();
	clampSel();
	bus.paint("all");
	rerender();
}
async function removeAsset(a) {
	if (a.project || a.builtin || !a.path) return;
	const m = await main();
	if (!(await m.confirmBox(t("Move {name} to the Trash?", { name: a.doc.name }), a.dirty ? t("{path}\nThe unsaved changes of this asset are lost; the Trash receives the file as it was last saved.", { path: a.path }) : a.path, t("Move to Trash"), true))) return;
	try {
		await io.trashFile(a.path);
		ST.assets = ST.assets.filter((x) => x !== a);
		if (ST.cur === a.id) pick(ST.assets[0]?.id);
		await loadUserAssets();
		bus.paint("left", "header");
	} catch (e) {
		fail(e, t("The file could not be moved to the Trash"));
	}
}
const assetMenu = (a, inList = false) => [
	[t("Duplicate as new asset…"), () => newAsset(a)],
	[a.builtin ? t("Save edited copy") : t("Save"), () => (ST.cur === a.id ? saveAsset(false) : (pick(a.id), saveAsset(false))), { disabled: !a.dirty && !a.builtin, key: `${MOD}S` }],
	[t("Discard changes"), () => revert(a), { disabled: !!a.project || !a.dirty }],
	"-",
	[t("Copy file path"), () => navigator.clipboard?.writeText(a.path), { disabled: !!a.project || !a.path }],
	...(a.project && inList ? [] : [[t("Move to Trash"), () => removeAsset(a), { disabled: !!a.project || a.builtin || !a.path, danger: true }]]),
];
const newMenu = () => [[t("Blank asset"), () => newAsset(null), { key: `${MOD}N` }], [t("Duplicate {name}", { name: cur()?.doc.name ?? "" }), () => newAsset(cur()), { disabled: !cur() }]];

// ---------- Export ----------
export async function runExport() {
	const a = cur(), e = ST.exp;
	if (!a || ST.exporting || !e.sizes.length) return;
	// the lock is taken before the first wait; every size is rendered from one snapshot of the asset and options
	ST.exporting = { i: 0, n: e.sizes.length };
	const done = [];
	try {
		if (!e.dir) e.dir = `${await io.homeDir()}/export`;
		const asset = JSON.stringify(a.doc), name = a.doc.name, style = { ...ST.style }, base = e.dir, sizes = [...e.sizes], frames = e.frames, gifScale = e.gif;
		const names = Object.keys(a.doc.clips ?? {});
		const picked = expClips();
		const clips = picked === null ? null : picked.filter((c) => names.includes(c));
		ST.exported = [];
		for (const [i, res] of sizes.entries()) {
			ST.exporting = { i: i + 1, n: sizes.length };
			bus.paint("inspector", "status");
			const dir = `${base}/${name}_${res}`;
			const t0 = performance.now();
			try {
				const meta = await invoke("engine_export", { asset, style: { ...style, res }, dir, name, clips, frames, gifScale });
				ST.exported.push({ res, dir, ms: performance.now() - t0, frames: meta?.frames?.length ?? 0 });
				done.push(dir);
			} catch (err) {
				ST.exported.push({ res, dir, error: String(err) });
			}
		}
		const bad = ST.exported.filter((x) => x.error);
		ST.error = bad.length ? bad[0].error : "";
		ST.note = bad.length ? "" : t("Exported to {dir}", { dir: base });
		if (!bad.length) note(t("Exported {n} sprite sets", { n: done.length }), { label: t("Copy path"), run: () => navigator.clipboard?.writeText(base) });
	} finally {
		ST.exporting = null;
		savePrefs();
		bus.paint("inspector", "status");
	}
	return done;
}

// ---------- Selection ----------
function select(kind, i) {
	ST.sel.kind = kind;
	if (kind === "shape") ST.sel.shape = i;
	if (kind === "bone") ST.sel.bone = i;
	bus.paint("left", "inspector");
	invalidate();
}
function pickShape(i) {
	if (i === null || i === undefined) {
		if (ST.ws === "model") select(null);
		return;
	}
	const d = cur()?.doc;
	// a pick that finished after the asset changed may name a shape this asset does not have
	if (!d?.shapes?.[i]) return;
	if (ST.ws === "anim") {
		// in the animation workspace a click on the sprite picks the bone that carries the shape
		ST.sel.poseBone = d.shapes[i].bone;
		return bus.paint("inspector", "timeline");
	}
	expandTo(d.shapes[i].bone);
	select("shape", i);
	requestAnimationFrame(revealSelection);
}
function selectMaterial(name) {
	ST.sel.mat = name;
	bus.paint("left", "inspector");
	requestAnimationFrame(revealSelection);
}
function gotoMaterial(name) {
	setWorkspace("style");
	selectMaterial(name);
}
function gotoShape(i) {
	setWorkspace("model");
	pickShape(i);
}
function selectLight(kind, i) {
	(ST.sel.lightKind = kind), (ST.sel.light = i);
	bus.paint("left", "inspector");
	invalidate();
}
function lightsChanged() {
	clampSel();
	savePrefs();
	bus.paint("left", "inspector", "handles");
	invalidate();
}
async function renameClipPrompt(n) {
	await prompt(t("Rename animation"), n, (name) => (ops.renameClip(n, name), bus.paint("all"), rerender()));
}
async function deleteClipAsk(n) {
	const m = await main();
	if (!(await m.confirmBox(t("Delete the animation {name}?", { name: n }), t("Its keys and effects are removed. Undo brings it back until the asset is closed."), t("Delete"), true))) return;
	ops.deleteClip(n);
	if (ST.clip === n || !cur().doc.clips[ST.clip]) pickClip(Object.keys(cur().doc.clips)[0] ?? null);
	bus.paint("all");
}

// ---------- Workspaces and panels ----------
export function setWorkspace(ws) {
	if (!WORKSPACES.some(([k]) => k === ws) || ws === ST.ws) return;
	ST.ws = ws;
	(ST.zoom = 0), (ST.pan = [0, 0]);
	savePrefs();
	applyLayout();
	bus.paint("header", "left", "inspector", "timeline", "status");
	rebuildViewport();
}
function applyLayout() {
	if (!root) return;
	const p = ST.panel;
	root.style.setProperty("--zs-left", ST.focusMode || !p.leftOpen ? "0px" : `${p.left}px`);
	root.style.setProperty("--zs-right", ST.focusMode || !p.rightOpen ? "0px" : `${p.right}px`);
	root.style.setProperty("--zs-bottom", ST.focusMode ? "0px" : bottomOpen() ? `${p.bottom}px` : "32px");
	root.classList.toggle("no-left", ST.focusMode || !p.leftOpen);
	root.classList.toggle("no-right", ST.focusMode || !p.rightOpen);
	root.classList.toggle("focus", ST.focusMode);
	root.dataset.ws = ST.ws;
}
function togglePanel(which) {
	if (which === "bottom") ST.panel.bottomOpen[ST.ws] = !bottomOpen();
	else ST.panel[`${which}Open`] = !ST.panel[`${which}Open`];
	ST.focusMode = false;
	savePrefs();
	applyLayout();
	bus.paint("header", "timeline", "vpbar");
}
function toggleFocus() {
	ST.focusMode = !ST.focusMode;
	applyLayout();
	bus.paint("header", "vpbar");
}

// ---------- Header (drawn in the window's title bar) ----------
async function renderProject(a) {
	if (a.rendering) return;
	a.rendering = true;
	try {
		blurField();
		bus.paint("header");
		if (await flushProjectEdits(a.project)) await a.hooks.render();
	} catch (e) {
		fail(e, t("The sheet could not be rendered"));
	} finally {
		a.rendering = false;
		bus.paint("header");
	}
}
function paintHeader() {
	if (!headEl) return;
	const a = cur();
	const dirtyCount = ST.assets.filter((x) => x.dirty).length;
	put(headEl,
		h("div", { className: "zs-mode", role: "group", "aria-label": t("Mode") }, h("button", { type: "button", title: t("Pipeline board"), onclick: closeStudio }, icon("board", 14), h("span", {}, t("Board"))), h("button", { type: "button", className: "on", "aria-pressed": "true" }, icon("box", 14), h("span", {}, t("Studio")))),
		h("button", { type: "button", className: "zs-doc", title: a?.path ?? (a?.builtin ? t("Built-in asset: saving makes your own copy") : ""), onclick: (e) => a && popup(e.currentTarget, assetMenu(a)) }, h("b", {}, (a?.title || a?.doc.name) ?? "—"), a?.dirty ? h("i", { className: "dot", title: t("Unsaved changes") }) : null, a?.project ? h("em", { className: "project" }, t("Project")) : a?.builtin ? h("em", {}, t("Built-in")) : null, icon("chevDown", 11)),
		h("nav", { className: "zs-ws", role: "tablist", "aria-label": t("Workspace") }, WORKSPACES.map(([k, name], i) => h("button", { type: "button", role: "tab", "aria-selected": String(ST.ws === k), className: ST.ws === k ? "on" : "", title: `${t(name)} (⇧${i + 1})`, onclick: () => setWorkspace(k) }, t(name)))),
		h("span", { className: "grow", "data-tauri-drag-region": "" }),
		ibtn("undo", `${t("Undo")} (${MOD}Z)`, undo, { disabled: !canUndo() }),
		ibtn("redo", `${t("Redo")} (⇧${MOD}Z)`, redo, { disabled: !canRedo() }),
		h("button", { type: "button", className: `zs-save${a?.dirty ? " dirty" : ""}`, disabled: !a || (!a.dirty && !a.builtin), title: `${a?.builtin ? t("Save edited copy") : t("Save")} (${MOD}S)${dirtyCount > 1 ? ` · ${t("{n} assets have unsaved changes", { n: dirtyCount })}` : ""}`, onclick: () => saveAsset(false) }, icon("save", 14), h("span", {}, a?.project || a?.dirty ? t("Save") : a?.builtin ? t("Save copy") : t("Saved"))),
		a?.project ? h("button", { type: "button", disabled: !!a.rendering, onclick: () => renderProject(a) }, icon("sheet", 14), h("span", {}, t("Render sheet"))) : null,
		h("span", { className: "zs-sep" }),
		ibtn("panelL", `${t("Assets and lists")} (${MOD}1)`, () => togglePanel("left"), { on: ST.panel.leftOpen && !ST.focusMode }),
		ibtn("panelB", `${t("Timeline tracks")} (T)`, () => togglePanel("bottom"), { on: bottomOpen() && !ST.focusMode }),
		ibtn("panelR", `${t("Properties")} (${MOD}2)`, () => togglePanel("right"), { on: ST.panel.rightOpen && !ST.focusMode }),
		ibtn("help", `${t("Keyboard shortcuts")} (?)`, showKeys),
	);
	// the system menu shows Undo, Redo, Save and Discard with the same enabled state (it rebuilds only when something changed)
	if (IS_MAC) main().then((m) => syncNativeMenu(m.MENUS, m.quit, m.menuBlocked));
}
// What the title bar shows: the studio header, or the way into the studio from the board
export function titleContent() {
	if (!S.studio) {
		headEl = null;
		return h("div", { className: "zs-head board" }, h("div", { className: "zs-mode", role: "group", "aria-label": t("Mode") }, h("button", { type: "button", className: "on", "aria-pressed": "true" }, icon("board", 14), h("span", {}, t("Board"))), h("button", { type: "button", title: t("Engine studio: model, style, animate, light and export pixel-art assets"), onclick: openStudio }, icon("box", 14), h("span", {}, t("Studio")))));
	}
	headEl ??= h("div", { className: "zs-head" });
	paintHeader();
	return headEl;
}

// ---------- Status line (drawn in the window's status bar) ----------
function paintStatus() {
	if (!statusEl) return;
	const m = ST.out?.meta, a = cur();
	const exporting = ST.exporting;
	put(statusEl,
		ST.error ? h("span", { className: "err", role: "alert", title: ST.error }, icon("warn", 12), ST.error) : null,
		m ? h("span", { title: t("Size of one frame · frames in this animation") }, `${m.frame}×${m.frame} · ${m.frames} ${t("frames")}`) : null,
		m ? h("span", { title: t("Engine render time of the whole animation, and per frame") }, `${m.render_ms.toFixed(0)} ms · ${(m.render_ms / m.frames).toFixed(2)} ms/${t("frame")}`) : null,
		h("span", {}, `${t(CHANNEL_NAME[ST.view])}`),
		exporting ? h("span", { className: "busy" }, h("i", { className: "spin" }), t("Exporting {i} / {n}", exporting)) : ST.busy || auxBusy() ? h("span", { className: "busy" }, h("i", { className: "spin" }), t("Rendering")) : null,
		h("span", { className: "zs-hover" }),
		!ST.error && ST.note ? h("span", { className: "note selectable" }, ST.note) : null,
		a?.dirty ? h("span", { className: "warn" }, t("Unsaved changes")) : null,
	);
	paintHover();
}
function paintHover() {
	const el = statusEl?.querySelector(".zs-hover");
	if (!el) return;
	const hv = ST.hover;
	put(el, hv ? [h("span", {}, `x ${hv.x}  y ${hv.y}`), hv.hex ? h("i", { className: "sw", style: `background:${hv.hex}` }) : null, hv.hex ? h("span", {}, hv.hex) : null, hv.mat ? h("b", {}, hv.mat) : null] : null);
}
export function statusContent() {
	statusEl ??= h("div", { className: "zs-status" });
	paintStatus();
	return statusEl;
}

// ---------- Keyboard ----------
const KEYS = () => [
	[`⇧1 – ⇧5`, t("Workspaces: Model, Style, Animate, Light setup, Export")],
	["1 – 0", t("Channel: Baked, Live light, Albedo, Normal, …")],
	["Space", t("Play · Pause")],
	["← →", t("Previous · Next frame")],
	["⇧← ⇧→", t("Previous · Next key")],
	["Home · End", t("First · Last frame")],
	["K", t("Add key at playhead")],
	["F", t("Fit to screen")],
	["+ −", t("Zoom in · Zoom out")],
	["Q · R · H", t("Mouse: Select · Rotate · Pan")],
	["G", t("Pixel grid")],
	["V", t("Next view layout")],
	["B", t("Hold: show the baked sprite")],
	["[ ]", t("Rotate the camera by 45°")],
	["T", t("Timeline tracks")],
	["⇧F", t("Viewport only")],
	[`${MOD}1 · ${MOD}2`, t("Left panel · Right panel")],
	[`${MOD}Z · ⇧${MOD}Z`, t("Undo · Redo")],
	[`${MOD}S · ⇧${MOD}S`, t("Save · Save as copy")],
	[`${MOD}N · ${MOD}O · ${MOD}E`, t("New asset · Open file · Export")],
	[`${MOD}D · ⌫`, t("Duplicate · Delete the selection")],
	[t("Wheel · Pinch"), t("Zoom at the pointer")],
	[t("Space + drag · Middle drag"), t("Pan")],
	[t("Alt + drag"), t("Orbit (Shift: 15° steps)")],
	[t("Rotate in the model view"), t("Turns only the model view")],
	[t("Rotate in the pixel result"), t("Turns the sprite camera")],
	[t("Double-click"), t("Fit to screen")],
	[t("Drag a number"), t("Change it (Shift: fine, Alt: coarse)")],
];
async function showKeys() {
	const m = await main();
	const kbd = (k) => h("kbd", {}, k);
	m.dialog({ title: t("Keyboard shortcuts"), wide: true, body: [h("table", { className: "keys zs-keys" }, ...KEYS().map(([k, what]) => h("tr", {}, h("td", {}, kbd(k)), h("td", {}, what))))], buttons: [{ label: t("Close"), value: null, primary: true }] });
}
let heldChannel = null;
function deleteSelection() {
	if (ST.ws === "model" && ST.sel.kind === "shape") return ops.deleteShape();
	if (ST.ws === "model" && ST.sel.kind === "bone") return ops.deleteBone();
	if (ST.ws === "anim" && ST.clip) return deleteKey();
	if (ST.ws === "style" && ST.sel.mat) return ops.deleteMaterial(ST.sel.mat);
	if (ST.ws === "light" && ST.sel.lightKind === "live" && ST.lights[ST.sel.light]) return ST.lights.splice(ST.sel.light, 1), lightsChanged();
}
function duplicateSelection() {
	if (ST.ws === "model" && ST.sel.kind === "shape") return ops.duplicateShape();
	if (ST.ws === "style" && ST.sel.mat) return ops.addMaterial(ST.sel.mat);
	if (ST.ws === "anim" && ST.clip) return import("./timeline.js").then((m) => m.duplicateKey());
	if (ST.ws === "light" && ST.sel.lightKind === "live" && ST.lights[ST.sel.light] && ST.lights.length < 8) return ST.lights.splice(ST.sel.light + 1, 0, structuredClone(ST.lights[ST.sel.light])), lightsChanged();
}
// Called first by the app's key handler while the studio is open. Returns true when the key was used.
export function studioKeydown(e) {
	if (!S.studio || !root?.isConnected || e.defaultPrevented) return false;
	const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
	// a focused control keeps the keys it works with: Space and Enter on buttons and checkboxes, arrows on sliders and lists
	const ctl = e.target.closest?.("button, input, select, a[href], summary, [role=slider]");
	const ranged = e.target.closest?.("input[type=range], select, [role=slider]");
	const typing = !!e.target.closest?.("input:not([type=checkbox]):not([type=range]), textarea, select, [contenteditable=true]");
	const use = () => (e.preventDefault(), true);
	if (e.key === "Escape" && document.querySelector(".zs-pop-layer")) return closePopup(), use();
	if (mod) {
		// on macOS the system menu runs S, N, O, E (see studioMenus); handling them here too would run them twice
		if (!IS_MAC && k === "s") return saveAsset(e.shiftKey), use();
		if (!IS_MAC && k === "n") return newAsset(null), use();
		if (!IS_MAC && k === "o") return openFile(), use();
		if (!IS_MAC && k === "e") return exportShortcut(), use();
		if (k === "z" && !typing) return e.shiftKey ? redo() : undo(), use();
		if (k === "y" && !typing) return redo(), use();
		if (k === "d" && !typing) return duplicateSelection(), use();
		if (k === "1" && !e.shiftKey) return togglePanel("left"), use();
		if (k === "2" && !e.shiftKey) return togglePanel("right"), use();
		if ((k === "=" || k === "+") && !IS_MAC) return zoomBy(1), use();
		if (k === "-" && !IS_MAC) return zoomBy(-1), use();
		if (k === "0" && !IS_MAC) return setZoom(0), use();
		return false;
	}
	if (typing || e.altKey) return false;
	if (e.key === "Escape") {
		if (ST.focusMode) return toggleFocus(), use();
		if (ST.ws === "model" && ST.sel.kind) return select(null), use();
		return false;
	}
	if (e.shiftKey && /^Digit[1-5]$/.test(e.code)) return setWorkspace(WORKSPACES[+e.code.slice(5) - 1][0]), use();
	if (!e.shiftKey && /^Digit[0-9]$/.test(e.code)) return cycleChannel((+e.code.slice(5) + 9) % 10), use();
	if ((k === " " || k === "enter") && ctl) return false;
	if (k.startsWith("arrow") && ranged) return false;
	if (k === " ") return !e.repeat && (setSpace(true), (spaceHeld = true), (spaceUsed = false)), use();
	if (k === "arrowleft") return e.shiftKey ? gotoKey(-1) : seek(ST.frame - 1), use();
	if (k === "arrowright") return e.shiftKey ? gotoKey(1) : seek(ST.frame + 1), use();
	if (k === "home") return seek(0), use();
	if (k === "end") return seek((ST.out?.meta.frames ?? 1) - 1), use();
	if (k === "k" && ST.clip) return (ST.ws !== "anim" && setWorkspace("anim")), addKeyAtPlayhead(), use();
	if (k === "f") return e.shiftKey ? toggleFocus() : setZoom(0), use();
	if (k === "=" || k === "+") return zoomBy(1), use();
	if (k === "-") return zoomBy(-1), use();
	if (k === "g") return toggleGrid(), use();
	if (k === "q") return setMouse("select"), use();
	if (k === "r") return setMouse("orbit"), use();
	if (k === "h") return setMouse("pan"), use();
	if (k === "v") return setLayout(["single", "split", "sizes", "maps", "sheet"][(["single", "split", "sizes", "maps", "sheet"].indexOf(layoutNow()) + 1) % 5]), use();
	if (k === "t") return togglePanel("bottom"), use();
	if (k === "[" || k === "]") return import("./core.js").then((m) => m.setStyle("angle", (((Math.round(styleNow("angle") / 45) + (k === "]" ? 1 : -1)) * 45) % 360 + 360) % 360)), use();
	if (k === "b" && !e.repeat && ST.view !== "baked") return (heldChannel = ST.view), cycleChannel(0), use();
	if (k === "delete" || k === "backspace") return deleteSelection(), use();
	if (k === "?") return showKeys(), use();
	return false;
}
let spaceUsed = false, spaceHeld = false;
addEventListener("keyup", (e) => {
	if (!S.studio) return;
	if (e.key === " ") {
		const was = spaceHeld;
		spaceHeld = false;
		setSpace(false);
		// released without panning: play or pause
		if (was && !document.querySelector(".zs-pane-body.panning") && !spaceUsed) setPlaying(!ST.playing), bus.paint("transport");
	}
	if (e.key.toLowerCase() === "b" && heldChannel) (cycleChannel(CHANNELS.indexOf(heldChannel)), (heldChannel = null));
});
addEventListener("pointerdown", (e) => spaceHeld && e.target.closest?.(".zs-pane-body") && (spaceUsed = true), true);
addEventListener("blur", () => ((spaceHeld = false), setSpace(false)));
function exportShortcut() {
	if (ST.ws === "export") runExport();
	else setWorkspace("export");
}
// Menus of the app while the studio is open (the system menu bar on macOS, the in-window menu elsewhere)
export function studioMenus(base) {
	const a = cur();
	const keep = (name) => base.find((m) => m.name === name);
	return [
		{ name: t("File"), items: [[t("New asset"), `${MOD}N`, () => newAsset(null)], [t("Duplicate as new asset…"), "", () => newAsset(a), !a], [t("Open asset file…"), `${MOD}O`, openFile], ["-"], [a?.builtin ? t("Save edited copy") : t("Save"), `${MOD}S`, () => saveAsset(false), !a], [t("Save as copy"), `⇧${MOD}S`, () => saveAsset(true), !a], [t("Discard changes"), "", () => revert(), !!a?.project || !a?.dirty], ["-"], [t("Export"), `${MOD}E`, exportShortcut, !a], ["-"], [t("Back to board"), "", closeStudio], ...keep(t("File")).items.filter((x) => x[0] === t("Quit"))] },
		{ name: t("Edit"), edit: true, items: [[t("Undo edit"), "", undo, !canUndo()], [t("Redo edit"), "", redo, !canRedo()], ["-"], [t("Duplicate selection"), "", duplicateSelection], [t("Delete selection"), "", deleteSelection]] },
		{ name: t("View"), items: [...WORKSPACES.map(([k, n]) => [`${ST.ws === k ? "✓ " : "　"}${t(n)}`, "", () => setWorkspace(k)]), ["-"], [t("Zoom"), `${MOD}+`, () => zoomBy(1)], [t("Zoom out"), `${MOD}−`, () => zoomBy(-1)], [t("Fit to screen"), `${MOD}0`, () => setZoom(0)], ["-"], [t("Pixel grid"), "", toggleGrid], [t("Viewport only"), "", toggleFocus], [t("Timeline tracks"), "", () => togglePanel("bottom")], ["-"], [t("Back to board"), "", closeStudio]] },
		keep(t("Settings")),
		{ name: t("Help"), items: [[t("Keyboard shortcuts"), "", showKeys], ...keep(t("Help")).items.slice(1)] },
	].filter(Boolean);
}

// ---------- Screen ----------
export function studioScreen() {
	if (root) return root;
	// the panels paint as they are built, so their actions are set first
	setViewActions({ pickShape, pickMaterial: (n) => (ST.ws === "export" ? null : selectMaterial(n)), selectLight, toggleFocus });
	setTimelineActions({ pickClip, toggleBottom: () => togglePanel("bottom"), openEffect: (kind, i = 0) => ((ST.sel.fx = { kind, i }), (ST.sections[`anim.fx.${kind}`] = false), ST.ws !== "anim" ? setWorkspace("anim") : bus.paint("inspector"), requestAnimationFrame(() => root.querySelector(`[data-fx="${kind}.${i}"]`)?.scrollIntoView({ block: "nearest" }))) });
	setLeftActions({ pickAsset: pick, pickClip, assetMenu, newMenu, newAsset: () => newAsset(null), openFile, select, selectMaterial, gotoMaterial, selectLight, lightsChanged, renameClip: renameClipPrompt, deleteClip: deleteClipAsk });
	setInspectorActions({ select, gotoMaterial, gotoShape, pickClip, deleteClip: deleteClipAsk, lightsChanged, prompt, runExport, chooseExportDir: async () => { const p = await io.pickFolder(ST.exp.dir || (await io.homeDir()), t("Export folder")); if (p) (ST.exp.dir = p), savePrefs(), bus.paint("inspector"); }, defaultExportDir: () => `${t("Documents")}/${io.APP_NAME}/export`, reveal: (dir) => (navigator.clipboard?.writeText(dir), note(t("Path copied"))) });
	const center = h("div", { className: "zs-center" }, viewport(), splitter("y", (dy) => bottomOpen() && ((ST.panel.bottom = Math.max(96, Math.min(520, ST.panel.bottom - dy))), applyLayout()), () => (savePrefs(), paintTimeline())), timeline());
	root = h("div", { className: "zs" },
		leftPanel(),
		splitter("x", (dx) => ((ST.panel.left = Math.max(180, Math.min(420, ST.panel.left + dx))), applyLayout()), savePrefs),
		center,
		splitter("x", (dx) => ((ST.panel.right = Math.max(260, Math.min(520, ST.panel.right - dx))), applyLayout()), savePrefs),
		inspector(),
	);
	bus.register("header", paintHeader);
	bus.register("status", paintStatus);
	bus.register("hover", paintHover);
	bus.register("auxdone", paintStatus);
	onRendered(() => bus.paint("header"));
	applyLayout();
	if (!cur()?.project) {
		const clips = Object.keys(cur()?.doc.clips ?? {});
		ST.clip = clips.includes("idle") ? "idle" : (clips[0] ?? null);
	}
	loadUserAssets().then(() => bus.paint("left", "header"));
	rerender();
	startLoop();
	return root;
}
const redrawApp = () => import("../view.js").then((m) => m.renderAll());
export function openStudio() {
	S.studio = true;
	localStorage.setItem("zoetropixel-mode", "studio");
	return redrawApp();
}
export async function closeStudio() {
	const a = cur();
	closePopup();
	blurField();
	await flushProjectEdits();
	if (!S.studio) return;
	S.studio = false;
	localStorage.setItem("zoetropixel-mode", "board");
	a?.hooks?.closed?.();
	await redrawApp();
}
export async function openProjectAsset({ id, name, clip = null, hooks }) {
	const a = await loadProjectAsset({ id, name, hooks });
	if (!a) return false;
	ST.wantCur = null;
	pick(a.id);
	const animate = clip !== null && Object.hasOwn(a.doc.clips ?? {}, clip);
	if (animate) {
		pickClip(clip);
		ST.playing = true;
	}
	setWorkspace(animate ? "anim" : "model");
	await openStudio();
	return true;
}
export function closeProjectAsset(id) {
	const a = removeProjectAsset(id);
	if (!a) return;
	if (ST.cur === a.id) {
		ST.cur = null;
		ST.error = "";
		pick(ST.assets[0]?.id);
	}
	bus.paint("all");
}
// Assets with unsaved changes (the app asks before quitting)
export const studioDirty = () => ST.assets.filter((a) => !a.project && a.dirty);
export async function studioSaveAll() {
	for (const a of studioDirty()) {
		ST.cur = a.id;
		if (!(await saveAsset(false))) return false;
	}
	return true;
}

// ---------- For the MCP engine tool and tests: state, and changes by the same paths the controls use ----------
const legacyTab = () => ({ model: "model", style: ST.sel.mat ? "mats" : "render", anim: "anim", light: "light", export: "export" })[ST.ws];
export function projectAssetState() {
	const a = cur();
	return a?.project ? { open: !!S.studio, id: a.project, clip: ST.clip, uncommitted: !!a.dirty } : null;
}
export const studioState = () => ({ open: !!S.studio, asset: cur()?.doc.name ?? null, path: cur()?.path ?? null, builtin: !!cur()?.builtin, unsaved: !!cur()?.dirty, project: cur()?.project ?? null, uncommitted: !!(cur()?.project && cur().dirty), assets: ST.assets.map((a) => a.doc.name), clip: ST.clip, clips: Object.keys(cur()?.doc.clips ?? {}), view: ST.view, workspace: ST.ws, layout: layoutNow(), tab: legacyTab(), style: ST.style, frame: ST.frame, frames: ST.out?.meta.frames ?? 0, render_ms: ST.out?.meta.render_ms ?? null, error: ST.error, busy: ST.busy || auxBusy(), sel: ST.sel, canUndo: canUndo(), canRedo: canRedo(), ui: { roundtrip_ms: ST.out?.roundtrip ?? null, panel_paint_ms: perf.paint, panel_paint_max_ms: perf.paintMax, panel_paints: perf.paints, draw_ms: perf.frames ? perf.draw / perf.frames : 0, draw_max_ms: perf.drawMax, frame_gap_ms: perf.frames ? perf.gap / perf.frames : 0, frame_gap_max_ms: perf.gapMax, frames_drawn: perf.frames } });
export function studioSet(a = {}) {
	if (a.asset) {
		const x = ST.assets.find((s) => s.doc.name === a.asset);
		if (!x) throw new Error(`no asset named ${a.asset}`);
		if (x.id !== ST.cur) pick(x.id);
	}
	if (a.clip !== undefined) (ST.clip = a.clip), resetClock();
	// edits of the current asset document: [{ path: "materials.jelly.color", value: "#ff5a1f" }, ...] (numbers index lists)
	if (a.edit?.length) {
		if (!cur()) throw new Error("no asset is selected");
		const apply = (doc) => {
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
		};
		// tried on a copy first: a path that fails leaves the asset and its history untouched
		apply(structuredClone(cur().doc));
		edit(apply, { structural: true });
	}
	if (a.perfReset) perfReset();
	if (a.undo) undo();
	if (a.redo) redo();
	if (a.lights) ST.lights = a.lights.slice(0, 8).map((l) => ({ on: true, color: "#ffffff", intensity: 1, ...(l.kind === "dir" ? { dir: [-0.55, 0.6, 0.58] } : { pos: [l.x ?? 0.5, l.y ?? 0.5, l.z ?? 0.3], radius: 1.2 }), ...l })), clampSel();
	if (a.env) Object.assign(ST.env, a.env);
	if (a.sel) Object.assign(ST.sel, a.sel);
	if (a.zoom !== undefined) ST.zoom = a.zoom;
	if (a.style) Object.assign(ST.style, a.style);
	if (a.view) ST.view = a.view;
	if (a.tab && LEGACY_TAB[a.tab]) ST.ws = LEGACY_TAB[a.tab];
	if (a.workspace && WORKSPACES.some(([k]) => k === a.workspace)) ST.ws = a.workspace;
	if (a.layout) ST.layout[ST.ws] = a.layout;
	if (a.playing !== undefined) ST.playing = !!a.playing;
	if (a.frame !== undefined) seek(a.frame);
	if (a.speed) ST.speed = a.speed;
	if (root) applyLayout(), bus.paint("all"), rebuildViewport(), schedule(10);
	return studioState();
}
export const studioSave = ({ copy = false, name } = {}) => saveAsset(copy, name);
export { BUILTIN };
