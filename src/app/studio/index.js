// Engine studio: the model and animation stages of the open asset. Header (workspaces, undo, panels), the three
// panels around the viewport, the timeline, status line and keyboard shortcuts. The asset is the project's, held by
// Rust (project.js); the app writes it to the asset folder.
import { invoke } from "@tauri-apps/api/core";
import { $, S, h, put } from "../state.js";
import * as io from "../io.js";
import { t } from "../../i18n/i18n.js";
import "./studio.css";
import { ST, BUILTIN, WORKSPACES, LEGACY_TAB, CHANNELS, CHANNEL_NAME, bus, cur, undo, redo, canUndo, canRedo, savePrefs, clampSel, bottomOpen, layoutNow, overrides, edit, styleNow, perf, perfReset, expClips } from "./core.js";
import { schedule, rerender, seek, setPlaying, resetClock, startLoop, invalidate, unwant, auxBusy, onRendered } from "./engine.js";
import { ibtn, icon, closePopup, splitter } from "./widgets.js";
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
const note = (text, action) => main().then((m) => m.toast(text, action));
function fail(e, what) {
	ST.error = "";
	main().then((m) => m.dialog({ title: what, sub: String(e), buttons: [{ label: t("Close"), value: null, primary: true }] }));
}
function blurField() {
	if (root?.contains(document.activeElement)) document.activeElement.blur?.();
}

// ---------- The asset ----------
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
// The edits go to Rust, and the asset folder is written
async function saveAsset() {
	blurField();
	const a = cur();
	if (!a?.project) return null;
	try {
		if (!(await flushProjectEdits(a.project))) return false;
		return await a.hooks.save();
	} catch (e) {
		fail(e, t("The asset could not be saved"));
		return null;
	}
}
async function prompt(title, initial, done, { label = t("Name") } = {}) {
	const m = await main();
	const input = h("input", { type: "text", value: initial, autofocus: true, spellcheck: "false", "aria-label": label });
	const ok = await m.dialog({ title, body: [input], buttons: [{ label: t("Cancel"), value: false }, { label: t("OK"), value: true, primary: true, disabled: () => !input.value.trim() }] });
	if (ok && input.value.trim()) return done(input.value.trim());
}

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
	const ws = shownWorkspaces();
	put(headEl,
		ws.length > 1 ? h("nav", { className: "zs-ws", role: "tablist", "aria-label": t("Workspace") }, ws.map(([k, name], i) => h("button", { type: "button", role: "tab", "aria-selected": String(ST.ws === k), className: ST.ws === k ? "on" : "", title: `${t(name)} (⇧${i + 1})`, onclick: () => setWorkspace(k) }, t(name)))) : null,
		h("span", { className: "grow", "data-tauri-drag-region": "" }),
		ibtn("undo", `${t("Undo")} (${MOD}Z)`, undo, { disabled: !canUndo() }),
		ibtn("redo", `${t("Redo")} (⇧${MOD}Z)`, redo, { disabled: !canRedo() }),
		a?.project ? h("button", { type: "button", disabled: !!a.rendering, onclick: () => renderProject(a) }, icon("sheet", 14), h("span", {}, t("Render sheet"))) : null,
		h("span", { className: "zs-sep" }),
		ibtn("panelL", `${t("Lists")} (${MOD}1)`, () => togglePanel("left"), { on: ST.panel.leftOpen && !ST.focusMode }),
		ibtn("panelB", `${t("Timeline tracks")} (T)`, () => togglePanel("bottom"), { on: bottomOpen() && !ST.focusMode }),
		ibtn("panelR", `${t("Properties")} (${MOD}2)`, () => togglePanel("right"), { on: ST.panel.rightOpen && !ST.focusMode }),
		ibtn("help", `${t("Keyboard shortcuts")} (?)`, showKeys),
	);
	// the system menu shows Undo, Redo, Save and Discard with the same enabled state (it rebuilds only when something changed)
	if (IS_MAC) main().then((m) => syncNativeMenu(m.MENUS, m.quit, m.menuBlocked));
}
// The workspaces of the stage the studio shows (model: model, style, light; animation: animate)
let stageWs = null;
const shownWorkspaces = () => WORKSPACES.filter(([k]) => !stageWs || stageWs.includes(k));
export function setStageWorkspaces(list) {
	stageWs = list;
	if (!list.includes(ST.ws)) setWorkspace(list[0]);
	else bus.paint("header");
}
// What the title bar shows while the studio is on: its header
export function titleContent() {
	if (!S.studio) {
		headEl = null;
		return null;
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
	[`⇧1 – ⇧3`, t("Workspaces: Model, Style, Light setup")],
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
	if (e.shiftKey && /^Digit[1-5]$/.test(e.code)) {
		const ws = shownWorkspaces()[+e.code.slice(5) - 1];
		return ws && setWorkspace(ws[0]), use();
	}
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
// Menus of the app while the studio is open (the system menu bar on macOS, the in-window menu elsewhere)
// base: the app's menus; stages: the items that switch the asset's stage
export function studioMenus(base, stages) {
	const keep = (name) => base.find((m) => m.name === name);
	return [
		keep(t("File")),
		{ name: t("Edit"), edit: true, items: [[t("Undo edit"), "", undo, !canUndo()], [t("Redo edit"), "", redo, !canRedo()], ["-"], [t("Duplicate selection"), "", duplicateSelection], [t("Delete selection"), "", deleteSelection]] },
		{ name: t("View"), items: [...stages, ["-"], ...shownWorkspaces().map(([k, n]) => [`${ST.ws === k ? "✓ " : "　"}${t(n)}`, "", () => setWorkspace(k)]), ["-"], [t("Zoom"), `${MOD}+`, () => zoomBy(1)], [t("Zoom out"), `${MOD}−`, () => zoomBy(-1)], [t("Fit to screen"), `${MOD}0`, () => setZoom(0)], ["-"], [t("Pixel grid"), "", toggleGrid], [t("Viewport only"), "", toggleFocus], [t("Timeline tracks"), "", () => togglePanel("bottom")]] },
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
	setLeftActions({ pickClip, select, selectMaterial, gotoMaterial, selectLight, lightsChanged, renameClip: renameClipPrompt, deleteClip: deleteClipAsk });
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
	rerender();
	startLoop();
	return root;
}
export async function openProjectAsset({ id, name, clip = null, hooks }) {
	const a = await loadProjectAsset({ id, name, hooks });
	if (!a) return false;
	if (ST.cur !== a.id) pick(a.id);
	const animate = clip !== null && Object.hasOwn(a.doc.clips ?? {}, clip);
	if (animate) {
		pickClip(clip);
		ST.playing = true;
	}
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
export const studioSave = () => saveAsset();
export { BUILTIN };
