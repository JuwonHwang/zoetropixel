// Screen drawing: window · center board (image · voxel 3D · anim) · file explorer · version list · resizing
import { mcpPort } from "./mcp.js";
import { runAgent, genImage, kill as killProc, AGENT_NAMES, ENGINE_NAMES, withInstall } from "./agent.js";
import { cellGuide, render as renderVoxel, renderSheet, restHeight } from "./voxel.js";
import { createViewer } from "./voxel3d.js";
import { VOX_TOOLS, canUndoVox, editVoxel, undoVoxel, voxColor, voxColors } from "./voxel-edit.js";
import { COMPASS, STAGES, $, isEngine, isMesh, animLabel, slotOf, tagFor, ASSETS, DIRS, DIR_NAME, HOME_DIR, MOD, S, STAGE_NAME, animLen, candKey, clock, doc, drawFrame, frameIndex, h, icon, img, put, sheetOf, verAnims } from "./state.js";
import { APP_NAME } from "./io.js";
import { files, activate, curVer, fileName, newDoc, openPath, prevVer, pristine, touch, trashSprite } from "./files.js";
import { lightHandle, paintFrame, renderPending, shownSheet } from "./render-panel.js";
import { AGENT_LABEL, effAgent, isAuto, lightOf, nextVer, outlineColor, renderKey, shadingOf, verLabel, saveSettings, say, settings, styleOf, engineRestore } from "./flow.js";
import { agentPanel, chatEl, chatHost, chatPublish, inspEl } from "./host.js";
import { MENUS, closeDoc, closeMenu, confirmBox, menuBlocked, openExport, openFile, openMenu, quit, save, toast } from "./main.js";
import { IS_MAC, syncNativeMenu } from "./native-menu.js";
import { closeNode, graphBoard, methodName, miniMap, nodeName, nodeStage, stageNode } from "./graph.js";
import { dropVersion, engineStill } from "./project.js";
import { t } from "../i18n/i18n.js";
import { studioScreen, titleContent, statusContent } from "./studio.js";
// ---------- Drawing: whole app ----------
export let drawers = []; // redrawn during playback
export function renderAll() {
	closeMenu(false);
	renderTitle();
	renderApp();
	renderStatus();
	chatPublish();
}

// Tab drag: reorder by dragging, like VS Code. The bar is rebuilt on every render, so the drag lives here and on window, not on a tab element.
// Pointer events, not HTML drag and drop: the window takes native drops for files
let tabDrag = null; // { id, x0, moved }
function tabPointerDown(e, id) {
	tabDrag = { id, x0: e.clientX, moved: false };
	addEventListener("pointermove", tabPointerMove);
	addEventListener("pointerup", tabPointerUp);
	addEventListener("pointercancel", tabPointerUp);
}
function tabPointerMove(e) {
	const g = tabDrag;
	if (!g) return;
	if (!g.moved && Math.abs(e.clientX - g.x0) < 5) return;
	if (!g.moved) (g.moved = true), document.body.classList.add("tab-dragging");
	// Insert before the first other tab whose middle is right of the pointer
	const tabs = [...document.querySelectorAll(".tabs .tab")].filter((el) => +el.dataset.id !== g.id);
	const before = tabs.find((el) => {
		const r = el.getBoundingClientRect();
		return e.clientX < r.left + r.width / 2;
	});
	const d = S.docs.find((x) => x.id === g.id);
	if (!d) return tabPointerUp();
	const rest = S.docs.filter((x) => x !== d);
	const at = before ? rest.findIndex((x) => x.id === +before.dataset.id) : rest.length;
	if (S.docs[at] === d) return;
	rest.splice(at, 0, d);
	S.docs.splice(0, S.docs.length, ...rest);
	$(".tabs")?.replaceWith(tabsBar());
	// Keep the dragged tab in view while the bar scrolls
	$(`.tabs .tab[data-id="${g.id}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
function tabPointerUp() {
	if (tabDrag?.moved) document.body.classList.remove("tab-dragging");
	tabDrag = null;
	removeEventListener("pointermove", tabPointerMove);
	removeEventListener("pointerup", tabPointerUp);
	removeEventListener("pointercancel", tabPointerUp);
}

// Open file tabs: right of the file explorer, spanning the center image and right chat (one tab = image + chat)
export function tabsBar() {
	return h(
		"div",
		{ className: "tabs", role: "tablist", "aria-label": t("Open files") },
		...S.docs
			.filter((x) => !x.blank)
			.map((x) =>
				h(
					"div",
					{ className: `tab${x.id === S.active ? " on" : ""}${x.dirty ? " dirty" : ""}${tabDrag?.moved && tabDrag.id === x.id ? " dragging" : ""}`, role: "tab", "aria-selected": String(x.id === S.active), tabindex: "0", "data-id": x.id, title: x.path ?? t("New unsaved file"), onpointerdown: (e) => e.button === 0 && !e.target.closest(".tab-x") && (tabPointerDown(e, x.id), activate(x.id)), onauxclick: (e) => e.button === 1 && (e.preventDefault(), closeDoc(x)), onkeydown: (e) => e.key === "Enter" && activate(x.id) },
					x.job ? h("span", { className: "tab-busy", "aria-label": t("Agent working") }) : icon("file", 13),
					h("span", { className: "tab-name" }, fileName(x)),
					h("button", { type: "button", className: "tab-x", "aria-label": t("Close {name}", { name: fileName(x) }), title: x.dirty ? t("This file has unsaved changes.") : t("Close"), onclick: (e) => (e.stopPropagation(), closeDoc(x)) }, h("i", { className: "dot" }), icon("x", 12)),
				),
			),
	);
}

export function renderTitle() {
	const d = doc();
	if (S.quit) {
		put($("#menus"));
		document.title = APP_NAME;
		return;
	}
	// The title bar carries the mode switch (board / studio) and, in the studio, its workspaces and file state
	const fill = $(".title-fill");
	const head = titleContent();
	if (fill.firstChild !== head) put(fill, head);
	document.body.classList.toggle("studio-on", !!S.studio);
	if (IS_MAC) syncNativeMenu(MENUS, quit, menuBlocked);
	else put($("#menus"), ...MENUS().map((m) => h("button", { type: "button", className: "menu-btn", "aria-haspopup": "menu", "aria-expanded": String(S.menu === m.name), onclick: (e) => openMenu(m, e.currentTarget), onmouseenter: (e) => S.menu && S.menu !== m.name && openMenu(m, e.currentTarget) }, t(m.name))));
	document.title = d && !d.blank ? `${fileName(d)}${d.dirty ? ` — ${t("Edited")}` : ""} — ${APP_NAME}` : APP_NAME;
}

export function renderStatus() {
	const d = doc();
	if (S.quit) return put($("#statusbar"));
	if (S.studio) return put($("#statusbar"), statusContent(), h("span", { className: "grow" }), engineButtons(null));
	if (!d || d.blank) return put($("#statusbar"), h("span", {}, t("No open file")), h("span", { className: "grow" }), engineButtons(null));
	const v = curVer(d);
	const m = v ? sheetOf(v.src) : null;
	put(
		$("#statusbar"),
		h("span", { className: "st-file" }, d.path ? d.path : t("New unsaved file")),
		m ? h("span", {}, t("{w}×{h} · {dirs} directions · animations: {anims} · frames: {frames}", { w: m.w, h: m.h, dirs: d.dirs, anims: d.anims.length, frames: m.frames })) : null,
		// the 3D method, once the model is being made with it
		d.created ? h("span", { title: t("3D method") }, methodName(d)) : null,
		h("span", { className: "grow" }),
		d.job ? h("span", { className: "st-agent" }, h("i"), t("Agent working · {step}", { step: d.job.steps.at(-1)?.label ?? t("Starting") })) : h("span", {}, t("Agent idle")),
		engineButtons(d),
	);
}
// App-wide default engine (status bar). Per-doc override is in the chat's tool panel
export function engineButtons(d) {
	const pick =
		(title, cur, names, set, off = {}) =>
		(e) =>
			openMenu({ name: title, items: Object.entries(names).map(([k, n]) => [`${k === cur ? "✓ " : "　"}${t(n)}${off[k] ? ` (${t(off[k])})` : ""}`, "", () => (set(k), saveSettings(), renderAll()), !!off[k]]) }, e.currentTarget);
	const agents = withInstall(AGENT_LABEL);
	const engines = withInstall(ENGINE_NAMES);
	return [
		h("button", { type: "button", className: "st-engine menu-btn", title: t("Default agent (whole app)"), onclick: pick("Agent", settings.agent, agents, (k) => (settings.agent = k)) }, t("Agent: {name}", { name: t(agents[settings.agent]) })),
		h("button", { type: "button", className: "st-engine menu-btn", title: t("Default image engine (whole app)"), onclick: pick("Image", settings.engine, engines, (k) => (settings.engine = k), { local: "Not available yet" }) }, t("Image: {name}", { name: t(engines[settings.engine]) })),
		mcpButton(),
	];
}
// Address for connected agents (MCP). Click to copy the address and connect command
function mcpButton() {
	if (!mcpPort) return h("span", { className: "st-engine", title: t("Could not start the MCP server. Ports 7319–7328 are all in use.") }, t("MCP off"));
	const url = `http://127.0.0.1:${mcpPort}/mcp`;
	const copy = (text, what) => () =>
		navigator.clipboard.writeText(text).then(
			() => toast(t("Copied: {what}", { what })),
			() => toast(t("Could not copy.")),
		);
	return h(
		"button",
		{
			type: "button",
			className: "st-engine menu-btn",
			title: t("Address that connected agents use to control this app (this computer only): {url}", { url }),
			onclick: (e) =>
				openMenu(
					{
						name: "MCP",
						items: [
							[t("Copy address"), "", copy(url, t("Address"))],
							[t("Copy Claude Code connect command"), "", copy(`claude mcp add --transport http zoetropixel ${url}`, t("Claude Code connect command"))],
							[t("Copy Codex settings (config.toml)"), "", copy(`[mcp_servers.zoetropixel]\nurl = "${url}"`, t("Codex settings"))],
						],
					},
					e.currentTarget,
				),
		},
		`MCP :${mcpPort}`,
	);
}

export function renderApp() {
	drawers = [];
	const app = $("#app");
	if (S.quit) return put(app, quitScreen());
	// Engine studio takes the whole work area; the board is rebuilt when it closes
	if (S.studio) return void (app.firstChild === studioScreen() || put(app, studioScreen()));
	const d = doc();
	if (!d) return S.closingAll ? put(app) : newDoc({ blank: true });
	const keep = captureFocus();
	if ($(".doc", app) && chatEl.isConnected) {
		// The request bar (React) loses focus if detached, so keep it in place and replace only the rest
		$(".rail", app).replaceWith(toolRail(d));
		$(".explorer", app).replaceWith(explorer());
		$(".tabs", app).replaceWith(tabsBar());
		$(".stage-bar", app).replaceWith(stageBar(d));
		$(".split", app).classList.toggle("solo", !showCanvas(d));
		$(".work", app).classList.toggle("exp-open", S.explorer);
		$(".canvas-area", app).replaceWith(canvasArea(d));
		$(".side-tabs", app).replaceWith(sideTabs(d));
		$(".versions", app).replaceWith(versionsPanel(d));
		$("#side-panel-agent", app).hidden = S.sideTab !== "agent"; // by id: history rows also carry the class "agent"
	} else put(app, docScreen(d));
	placeInspector(d);
	restoreFocus(keep);
	requestAnimationFrame(() => layoutStage(d));
}

// Keep input focus and caret across redraws
export function captureFocus() {
	const a = document.activeElement;
	if (!a?.id || !$("#app").contains(a)) return null;
	return { id: a.id, s: a.selectionStart, e: a.selectionEnd };
}
export function restoreFocus(k) {
	if (!k) return;
	const el = document.getElementById(k.id);
	if (!el) return;
	el.focus({ preventScroll: true });
	if (k.s != null && el.setSelectionRange) el.setSelectionRange(k.s, k.e);
}

// ---------- Start screen ----------
export function thumbCanvas(src, size = 64) {
	const cv = h("canvas", { className: "thumb-cv", "aria-hidden": "true" });
	const m = sheetOf(src);
	const k = Math.max(1, Math.floor(size / Math.max(m.w, m.h)));
	let f = 0;
	const draw = () => drawFrame(cv, src, frameIndex(src, "idle", "s", f), k);
	draw();
	drawers.push({ tick: () => (f++, draw()), every: 200 });
	return cv;
}
export const quitScreen = () => null; // quitting closes the window

// ---------- Document screen ----------
// The image area opens once creation starts (from the candidate stage). Before that (palette · view · size) it's chat only
// Every file shows the board; a new file starts there with the prompt node as its input
export const showCanvas = (d) => !!d;
export function docScreen(d) {
	return h(
		"div",
		{ className: "doc" },
		h(
			"div",
			{ className: `work${S.explorer ? " exp-open" : ""}` },
			toolRail(d),
			tabsBar(),
			stageBar(d),
			explorer(),
			h("div", { className: `split${showCanvas(d) ? "" : " solo"}` }, h("div", { className: "canvas-col" }, canvasArea(d), chatEl, h("div", { className: "start-slot" })), side(d)),
		),
	);
}

export function stageState(d, s) {
	if (d.job?.stage === s) return "working";
	if (s === "image") return d.cands.length ? "done" : "none";
	if (s === "voxel") return d.voxel ? "done" : "none";
	return d.versions.length ? "done" : "none";
}
const voxTools = () => [
	["paint", "brush", t("Paint"), "B", t("Paints the clicked voxel with the chosen color")],
	["erase", "eraser", t("Delete"), "E", t("Removes the clicked voxel")],
	["add", "boxAdd", t("Add"), "A", t("Adds a voxel of the same part on the clicked face")],
	["pick", "pipette", t("Pick color"), "I", t("Sets the paint color to the clicked voxel's color")],
];
// Voxel tools only work while the voxel 3D view is visible
export const voxEditing = (d) => !!d && d.stage === "voxel" && !!d.model && !isMesh(d) && !isEngine(d) && VOX_TOOLS.includes(S.tool);
// Left toolbox: files on top, then the current stage's own tools (voxel editing in the voxel stage). The mark tool sits by the
// request input; the view is moved with Space-drag or the middle button and zoomed with the wheel or the zoom bar
export function toolRail(d) {
	const btn = ([k, ic, name, key, tip], off = false) => h("button", { type: "button", className: `rail-btn${S.tool === k ? " on" : ""}`, "aria-pressed": String(S.tool === k), disabled: off, title: `${name} (${key}) — ${tip}`, "aria-label": name, onclick: () => toggleTool(k) }, icon(ic, 18));
	const vox = !!d && !d.blank && d.stage === "voxel" && !!d.model && !isMesh(d) && !isEngine(d); // cell tools: voxel models only
	return h(
		"div",
		{ className: "rail", role: "toolbar", "aria-label": t("Tools"), "aria-orientation": "vertical" },
		h("button", { type: "button", className: `rail-btn rail-files${S.explorer ? " on" : ""}`, "aria-pressed": String(S.explorer), title: `${t("File explorer")} (${MOD}B)`, "aria-label": t("File explorer"), onclick: toggleExplorer }, icon("folder", 18)),
		vox ? h("div", { className: "rail-sep", role: "separator" }) : null,
		...(vox ? voxTools().map((x) => btn(x, !!d.job)) : []),
	);
}

// Stage bar: the file's three results (reference image → voxel → animation), each a tab; save and export on the right.
// The dot shows whether a stage has a result; the name of its state is in the tooltip
// The settings live in the right panel; on the start screen (nothing to show yet) the right panel is hidden
// and the first settings (palette · view angle · size) sit under the request bar instead
function placeInspector(d) {
	const slot = showCanvas(d) ? $("#side-panel-agent") : $(".start-slot");
	if (slot && inspEl.parentNode !== slot) slot.append(inspEl);
}
export function stageBar(d) {
	if (!d || d.blank || !showCanvas(d)) return h("div", { className: "stage-bar", hidden: true });
	const v = curVer(d);
	const info = { image: d.concept != null ? t("Reference image: candidate {n}", { n: d.concept + 1 }) : d.cands.length ? t("Candidates: {n}", { n: d.cands.length }) : "", voxel: d.voxel ? t("Rest pose") : "", anim: v ? `v${v.n} · ${sheetOf(v.src).w}×${sheetOf(v.src).h}` : "" }[d.stage];
	// Where you are: the whole board, or one node opened over it (click the first part or press Esc to go back)
	return h(
		"nav",
		{ className: "stage-bar", "aria-label": t("Location") },
		h("button", { type: "button", className: `crumb${d.focus ? "" : " on"}`, "aria-current": d.focus ? null : "page", disabled: !d.focus, title: d.focus ? `${t("Overview")} (Esc)` : null, onclick: () => closeNode(d) }, t("Overview")),
		d.focus ? h("span", { className: "stage-arrow", "aria-hidden": "true" }, icon("right", 12)) : null,
		d.focus ? h("span", { className: "crumb on", "aria-current": "page" }, nodeName(d, d.focus)) : null,
		h("span", { className: "ct-info" }, d.focus ? info : null, d.stage === "anim" && v && renderPending(d) && d.viewing == null ? h("em", { className: "ct-preview", title: t("Settings differ from the current version, so only the first frame is drawn. The other frames are drawn when you make a new version.") }, t("Preview · first frame")) : null),
		d.stage === "anim" && v ? cellWarn(d, sheetOf(v.src)) : null,
		h("span", { className: "grow" }),
		h("button", { type: "button", className: "ghost", onclick: () => openExport(d), disabled: !d.versions.length, title: `${t("Export")} (${MOD}E)` }, icon("export", 15), t("Export")),
		h("button", { type: "button", className: d.dirty ? "primary" : "", onclick: () => save(d), disabled: pristine(d), title: `${t("Save")} (${MOD}S)` }, icon("save", 15), t("Save")),
	);
}

// Frames of a fixed-size version whose pose reached past the frame edge (that part is cut off)
function cellWarn(d, meta) {
	const over = meta.over ?? [];
	if (!over.length) return null;
	const n = over.reduce((a, o) => a + o.frames, 0);
	const anim = (tag) => tag.replace(/_(?:[a-z]+|a\d+)$/, "");
	const dir = (tag) => tag.slice(anim(tag).length + 1);
	const rows = over.map((o) => t("{anim} · {dir}: {n} frames, up to {px}px", { anim: animLabel(d, anim(o.tag)), dir: DIR_NAME[dir(o.tag)] ? t(DIR_NAME[dir(o.tag)]) : dir(o.tag), n: o.frames, px: o.px }));
	return h("span", { className: "ct-warn", title: `${t("Parts outside the frame are cut off. Ask the agent to keep these poses inside it, or make the frame larger.")}\n${rows.join("\n")}` }, icon("warn", 13), t("{n} frames go past the frame edge", { n }));
}

// Switching stages (keys 1–3, voxel tools) opens that stage's node
export function setStage(d, s) {
	d.stage = s;
	d.follow = false;
	d.node = stageNode(d, s);
	if (d.focus) d.focus = d.node;
	renderAll();
}
// The board shows when no node is open; a job that moves to the next stage moves an open node along with it
export function graphMode(d) {
	if (d.focus && nodeStage(d.focus) !== d.stage) d.focus = stageNode(d, d.stage);
	return !d.focus;
}

// ---------- Center board ----------
export function canvasArea(d) {
	if (showCanvas(d) && graphMode(d)) return h("section", { className: "canvas-area graph", "aria-label": t("Pipeline") }, graphBoard(d));
	const bgs = [
		["check", t("Checkered background")],
		["light", t("Gray background (18%)")],
		["dark", t("Black background")],
	];
	return h(
		"section",
		{ className: `canvas-area bg-${d.view.bg} tool-${S.tool}`, "aria-label": t("{stage} view", { stage: t(STAGE_NAME[d.stage]) }) },
		h("div", { className: "stage", id: "stage" }, h("div", { className: "stage-inner", id: "stage-inner", style: `transform:translate(${stageView(d).pan.x}px,${stageView(d).pan.y}px)` })),
		// Background and zoom float at the canvas's bottom right
		h(
			"div",
			{ className: "view-hud" },
			h("div", { className: "hud-bg", role: "radiogroup", "aria-label": t("Background") }, ...bgs.map(([k, n]) => h("button", { type: "button", role: "radio", "aria-checked": String(d.view.bg === k), title: n, "aria-label": n, className: `bg-sw ${k}`, onclick: () => ((d.view.bg = k), renderAll()) }, h("i")))),
			h("span", { className: "hud-sep" }),
			h("button", { type: "button", className: "icon", "aria-label": t("Zoom out"), title: `${t("Zoom out")} (${MOD}−)`, onclick: () => zoomBy(d, -1) }, icon("minus", 14)),
			h("span", { className: "zoom-val", role: "status", "aria-label": t("Zoom level") }, t("Fit")),
			h("button", { type: "button", className: "icon", "aria-label": t("Zoom"), title: `${t("Zoom")} (${MOD}+)`, onclick: () => zoomBy(d, 1) }, icon("plus", 14)),
			h("button", { type: "button", className: "icon", "aria-label": t("Fit to screen"), title: `${t("Fit to screen")} (${MOD}0)`, onclick: () => fitView(d) }, icon("fit", 14)),
		),
		d.focus ? miniMap(d) : null,
	);
}

// Zoom and pan are kept per stage: an image candidate is about 1000 source px wide and a sprite about 40,
// so one zoom value does not suit both. zoom 0 = fit to the board
export const stageView = (d) => ((d.view.byStage ??= {})[d.stage] ??= { zoom: 0, pan: { x: 0, y: 0 } });

// Image candidates zoom relative to source pixels (1 = 100%); sprite boards use screen px per pixel.
// The voxel stage zooms its 3D view (the viewer keeps that zoom)
const ZOOM_STEPS = { image: [0.25, 0.33, 0.5, 0.67, 1, 1.5, 2, 3, 4, 6, 8], other: [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24] };
// An engine project has no 3D viewer: its model view is a picture that zooms like the sprite boards
const view3d = (d) => (d.stage === "voxel" && d.model && !isEngine(d) ? d._v3?.viewer : null);
function nextZoom(d, dir) {
	const cur = stageView(d).zoom || d._fit || 4;
	const steps = ZOOM_STEPS[d.stage === "image" ? "image" : "other"];
	const i = steps.findIndex((s) => s >= cur);
	if (dir > 0) return i < 0 ? steps.at(-1) : steps[Math.min(steps.length - 1, steps[i] === cur ? i + 1 : i)];
	return steps[Math.max(0, (i < 0 ? steps.length : i) - 1)];
}
// at: screen point. Adjusts the pan so the point under it stays put after zooming
export function zoomBy(d, dir, at = null) {
	if (!d) return;
	const v3 = view3d(d);
	if (v3) return v3.zoomStep(dir);
	const sv = stageView(d);
	const old = sv.zoom || d._fit || 4;
	sv.zoom = nextZoom(d, dir);
	const stage = $("#stage");
	if (at && stage) {
		const r = stage.getBoundingClientRect();
		const cx = at.x - r.left - r.width / 2,
			cy = at.y - r.top - r.height / 2;
		const k = sv.zoom / old;
		sv.pan = { x: cx - (cx - sv.pan.x) * k, y: cy - (cy - sv.pan.y) * k };
	}
	renderAll();
}
// Fit to screen: the whole picture fits the board (the current stage only)
export function fitView(d) {
	if (!d) return;
	const sv = stageView(d);
	sv.zoom = 0;
	sv.pan = { x: 0, y: 0 };
	view3d(d)?.fit();
	renderAll();
}
export function showZoom(d) {
	const z = $(".zoom-val");
	if (!z) return;
	const v3 = view3d(d);
	const zoom = v3 ? v3.zoom : stageView(d).zoom;
	z.textContent = v3 ? `${Math.round(zoom * 100)}%` : zoom ? `${Math.round(zoom * 100)}%` : `${t("Fit")} ${Math.round((d._fit ?? 1) * 100)}%`;
}

// Draw once the board size is known
export function layoutStage(d) {
	const stage = $("#stage");
	if (!stage || !d.focus) return;
	const box = $("#stage-inner");
	const r = stage.getBoundingClientRect();
	$(".anim-bar", stage)?.remove();
	if (d.stage === "anim") animStage(d, box, r);
	else if (d.stage === "image") imageStage(d, box, r);
	else voxelStage(d, box, r);
	showZoom(d);
	bindStage(d, stage);
}

export function placeholder(text, busy) {
	return h("div", { className: "placeholder" }, busy ? h("span", { className: "spinner", "aria-hidden": "true" }) : null, h("p", {}, text));
}

// Marks (pins): put a number at that spot
export function pinsFor(d, match, place) {
	return d.marks
		.map((m, i) => [m, i])
		.filter(([m]) => match(m))
		.map(([m, i]) => {
			const [x, y, faded] = place(m);
			return h("span", { className: `pin${faded ? " faded" : ""}`, style: `left:${x}px;top:${y}px`, title: m.label }, String(i + 1));
		});
}
// Tools toggle on and off. With none on, clicking does nothing and dragging rotates the 3D view
export function toggleTool(k) {
	// Engine models are edited in the studio, not cell by cell
	if (VOX_TOOLS.includes(k) && isEngine(doc())) return;
	S.tool = S.tool === k ? null : k;
	// Paint color and undo live in the inspector
	if (VOX_TOOLS.includes(S.tool)) S.leftTab = "inspect";
	const cd = doc();
	if (cd?.model && VOX_TOOLS.includes(S.tool) && cd.stage !== "voxel") return setStage(cd, "voxel");
	renderAll();
}
export function addMark(d, m) {
	if (d.job) return toast(t("You cannot add marks while the agent is working. You can add them after the work finishes."));
	if (d.marks.length >= 12) return toast(t("You can add up to 12 marks."));
	d.marks.push(m);
	d.view.playing = false;
	renderAll();
	$("#composer-text")?.focus();
}

export function spriteBox(d, v, scale, dir, label) {
	const cv = h("canvas", { className: "sprite-cv", "aria-label": t("{anim} · {dir} direction", { anim: animLabel(d, d.view.anim), dir: t(DIR_NAME[dir]) }) });
	// While render settings are changed, show the preview sheet; with game lighting on, the image lit by the normal map
	const first = v.raw ? v : shownSheet(d, v);
	const m = first.meta;
	const draw = () => {
		const sh = v.raw ? v : shownSheet(d, v);
		const tag = tagFor(sh.meta, d.view.anim, dir);
		const n = tag ? tag.to - tag.from + 1 : 1;
		paintFrame(cv, sh, tag ? tag.from + (((d.view.frame % n) + n) % n) : 0, scale, shadingOf(d) === "live" ? d.view.glight : null);
	};
	draw();
	drawers.push({ tick: draw });
	const len = animLen(v.src, d.view.anim);
	const wrap = h(
		"div",
		{ className: `sprite-wrap${m.cell ? " fixed" : ""}`, title: t("One frame: {w}×{h}px", { w: m.w, h: m.h }), style: `width:${m.w * scale}px;height:${m.h * scale}px` },
		cv,
		shadingOf(d) === "live" && !v.raw && first.maps ? lightHandle(d, scale) : null,
		...pinsFor(
			d,
			(k) => k.kind === "sprite" && k.ver === v.n && k.anim === d.view.anim && k.dir === dir,
			(k) => [(k.x + 0.5) * scale, (k.y + 0.5) * scale, k.frame !== d.view.frame % len],
		),
	);
	cv.addEventListener("click", (e) => {
		if (S.tool !== "mark") return;
		const x = Math.floor(e.offsetX / scale);
		const y = Math.floor(e.offsetY / scale);
		const f = d.view.frame % len;
		addMark(d, { kind: "sprite", ver: v.n, anim: d.view.anim, dir, frame: f, x, y, label: t("{anim} · {dir} · frame {f} · pixel ({x}, {y}) · v{n}", { anim: animLabel(d, d.view.anim), dir: t(DIR_NAME[dir]), f: f + 1, x, y, n: v.n }) });
	});
	return h("figure", { className: "sprite-fig" }, wrap, label ? h("figcaption", {}, label) : null);
}

export function animStage(d, box, r) {
	const v = curVer(d);
	if (!v) return put(box, placeholder(d.job ? "" : t("No versions yet."), !!d.job));
	const m = shownSheet(d, v).meta;
	const p = d.view.compare ? prevVer(d) : null;
	const cols = d.view.all ? 3 : p ? 2 : 1;
	const rows = d.view.all ? 3 : 1;
	const W = (r.width - 48) / (p && d.view.all ? 2 : 1);
	// Largest integer zoom that fits in 80% of the board
	// Leave room for the bottom bar (~160px, plus 48px above the zoom bar on narrow boards) and shift up by that much
	const barSpace = r.width <= 760 ? 220 : 172;
	const fit = Math.max(1, Math.min(24, Math.floor(Math.min(((W / cols - 24) / m.w) * 0.8, ((r.height - 60 - barSpace) / rows / (m.h + (d.view.all ? 4 : 2))) * 0.8))));
	d._fit = fit;
	const scale = stageView(d).zoom || fit;
	const one = (ver, tag) =>
		d.view.all ? h("div", { className: "compass" }, tag ? h("div", { className: "compass-tag" }, tag) : null, ...COMPASS.flat().map((dir) => (dir ? (tagFor(sheetOf(ver.src), d.view.anim, dir) || !verAnims(ver.src).length ? spriteBox(d, ver, scale, dir, t(DIR_NAME[dir])) : h("div", { className: "compass-empty", "aria-hidden": "true" })) : h("div", { className: "compass-mid" }, animLabel(d, d.view.anim))))) : spriteBox(d, ver, scale, d.view.dir, tag);
	put(box, h("div", { className: `anim-stage${p ? " two" : ""}`, style: `padding-bottom:${barSpace}px` }, p ? one(p, t("v{n} (previous version)", { n: p.n })) : null, one(v, p ? `v${v.n}` : null)));
	const bar = animBar(d, v);
	$("#stage").append(bar);
	bar._attached?.();
}

// View bar under the canvas: anim · play · frames · direction · compare previous version (changes the view only, not settings)
let stripPos = { key: "", left: 0 };
function animBar(d, v) {
	const anims = verAnims(v.src);
	if (anims.length && !anims.includes(d.view.anim)) d.view.anim = anims[0];
	const counter = h("span", { className: "v3-frame" });
	// Frame strip: frames of the current anim and direction (the chosen one when all 8 show); click to stop on that frame
	const sh = v.raw ? v : shownSheet(d, v);
	const tag = tagFor(sh.meta, d.view.anim, d.view.dir) ?? sh.meta.tags.find((x) => x.name.startsWith(`${d.view.anim}_`));
	// Preview sheets only have the first frame, so use its duration
	const len = sh.preview && tag ? tag.to - tag.from + 1 : animLen(v.src, d.view.anim);
	const cells = tag
		? Array.from({ length: tag.to - tag.from + 1 }, (_, i) => {
				const cv = h("canvas", {});
				paintFrame(cv, sh, tag.from + i, 1, shadingOf(d) === "live" ? d.view.glight : null);
				return h("button", { type: "button", className: "frame-cell", title: t("Frame {n}", { n: i + 1 }), "aria-label": t("Frame {n}", { n: i + 1 }), onclick: () => ((d.view.frame = i), (d.view.playing = false), renderAll()) }, cv, h("span", {}, String(i + 1)));
			})
		: [];
	const strip = cells.length > 1 ? h("div", { className: "frame-strip" }, ...cells) : null;
	// The bar is rebuilt on every renderAll, so remember and restore scroll per anim and direction
	const stripKey = `${d.id}:${v.n}:${d.view.anim}_${d.view.dir}`;
	strip?.addEventListener("scroll", () => (stripPos = { key: stripKey, left: strip.scrollLeft }), { passive: true });
	const reveal = (c) => {
		if (c && strip.isConnected && (c.offsetLeft < strip.scrollLeft || c.offsetLeft + c.offsetWidth > strip.scrollLeft + strip.clientWidth)) strip.scrollLeft = c.offsetLeft - strip.clientWidth / 2 + c.offsetWidth / 2;
	};
	let shownCell = -1;
	const upd = () => {
		const f = ((d.view.frame % len) + len) % len;
		counter.textContent = `${f + 1} / ${len}`;
		if (!strip || f === shownCell) return;
		cells[shownCell]?.classList.remove("on");
		cells[f]?.classList.add("on");
		shownCell = f;
		reveal(cells[f]);
	};
	upd();
	drawers.push({ tick: upd });
	const btn = (label, on, onclick, extra = {}) => h("button", { type: "button", className: `v3-btn${on ? " on" : ""}`, "aria-pressed": on == null ? null : String(on), onclick, ...extra }, label);
	// Only directions drawn in this version can be chosen
	const has = new Set(sheetOf(v.src).tags.map((x) => (x.angle != null ? slotOf(x.angle) : x.name.split("_").pop())));
	const dial = h(
		"div",
		{ className: "mini-dial", role: "radiogroup", "aria-label": t("Direction") },
		...COMPASS.flat().map((dir) =>
			dir
				? h("button", { type: "button", role: "radio", "aria-checked": String(!d.view.all && d.view.dir === dir), title: t(DIR_NAME[dir]), "aria-label": t(DIR_NAME[dir]), disabled: !has.has(dir), onclick: () => ((d.view.dir = dir), (d.view.all = false), renderAll()) })
				: h("button", { type: "button", className: "all", "aria-pressed": String(!!d.view.all), title: `${t("All 8 directions")} (G)`, "aria-label": t("All 8 directions"), onclick: () => ((d.view.all = !d.view.all), renderAll()) }),
		),
	);
	const p = prevVer(d);
	const bar = h(
		"div",
		{ className: "v3-play anim-bar", role: "toolbar", "aria-label": t("Animation playback") },
		h("div", { className: "anim-row" }, ...(anims.length ? anims.map((a) => btn(animLabel(d, a), d.view.anim === a, () => ((d.view.anim = a), (d.view.frame = 0), renderAll()))) : [h("span", { className: "v3-frame" }, t("Still image"))])),
		strip,
		h(
			"div",
			{ className: "anim-ctrl" },
			btn(d.view.playing && len > 1 ? t("Pause") : t("Play"), null, () => ((d.view.playing = !d.view.playing), renderAll()), { disabled: len < 2, title: `${t("Play")} (Space)` }),
			btn("◀", null, () => step(d, -1), { "aria-label": t("Previous frame"), disabled: len < 2 }),
			counter,
			btn("▶", null, () => step(d, 1), { "aria-label": t("Next frame"), disabled: len < 2 }),
			h("span", { className: "v3-sep" }),
			dial,
			h("span", { className: "dial-name" }, d.view.all ? t("All 8 directions") : t(DIR_NAME[d.view.dir])),
			...(p ? [h("span", { className: "v3-sep" }), btn(t("Compare with v{n}", { n: p.n }), !!d.view.compare, () => ((d.view.compare = !d.view.compare), renderAll()))] : []),
		),
	);
	bar._attached = () => {
		if (!strip) return;
		if (stripPos.key === stripKey) strip.scrollLeft = stripPos.left;
		reveal(cells[shownCell]);
	};
	return bar;
}

const NATURAL = new Map();
export function imageStage(d, box, r) {
	if (!d.cands.length) {
		const n = d.job?.stage === "image" ? 4 : 0;
		if (!n) return put(box, d.created ? placeholder(t("No image candidates yet."), false) : null);
		return put(box, h("div", { className: "cand-skeletons" }, ...Array.from({ length: 4 }, (_, i) => h("div", { className: "skeleton" }, h("span", {}, t("Candidate {n}", { n: i + 1 }))))));
	}
	const sel = d.candSel ?? d.concept ?? d.cands[0];
	const url = ASSETS.get(candKey(sel, d)).url;
	const fitSize = Math.min(r.width - 64, r.height - 48);
	const nat = NATURAL.get(url);
	d._fit = nat ? fitSize / nat : 1;
	const zoom = stageView(d).zoom;
	const size = zoom && nat ? nat * zoom : fitSize;
	const imgEl = h("img", { src: url, alt: t("Candidate {n}", { n: sel + 1 }), draggable: "false", style: `width:${size}px;height:${size}px${size > (nat ?? Infinity) ? ";image-rendering:pixelated" : ""}` });
	// The source size is needed to show zoom as % (once)
	if (!nat) imgEl.addEventListener("load", () => (NATURAL.set(url, imgEl.naturalWidth), renderAll()), { once: true });
	const frame = h(
		"div",
		{ className: "concept", style: `width:${size}px;height:${size}px` },
		imgEl,
		...pinsFor(
			d,
			(k) => k.kind === "image" && k.cand === sel,
			(k) => [(k.px / 100) * size, (k.py / 100) * size],
		),
	);
	frame.addEventListener("click", (e) => {
		if (S.tool !== "mark") return;
		const rr = frame.getBoundingClientRect();
		const px = Math.round(((e.clientX - rr.left) / rr.width) * 100);
		const py = Math.round(((e.clientY - rr.top) / rr.height) * 100);
		addMark(d, { kind: "image", cand: sel, px, py, label: t("{name} · x {px}% · y {py}%", { name: sel === d.concept ? t("Reference image") : t("Candidate {n}", { n: sel + 1 }), px, py }) });
	});
	put(box, frame);
}

export function voxelStage(d, box, r) {
	if (!d.model) return put(box, placeholder(d.job ? "" : t("No 3D model yet."), !!d.job));
	return isEngine(d) ? engineStage(d, box, r) : voxel3d(d, box, r);
}

// Engine model: the rest pose drawn by the engine at the board's height, view angle and palette, turned in steps of 45°.
// The asset itself is edited in the studio
function engineStage(d, box, r) {
	const stage = $("#stage");
	$(".eng-bar", stage)?.remove();
	const turn = (((d.view.turn ?? 0) % 8) + 8) % 8;
	// While the picture of a new direction or revision is being drawn, the last one stays on screen
	const im = engineStill(d, turn * 45) ?? d._engShown ?? null;
	d._engShown = im;
	const barSpace = r.width <= 760 ? 110 : 62;
	if (!im) put(box, placeholder("", true));
	else {
		const w = im.naturalWidth,
			hgt = im.naturalHeight;
		const fit = Math.max(1, Math.min(24, Math.floor(Math.min(((r.width - 48) / w) * 0.8, ((r.height - 60 - barSpace) / hgt) * 0.8))));
		d._fit = fit;
		const scale = stageView(d).zoom || fit;
		const cv = h("canvas", { className: "sprite-cv", width: w * scale, height: hgt * scale, role: "img", "aria-label": `${t("3D model view")} · ${t(DIR_NAME[DIRS[turn]])}` });
		const ctx = cv.getContext("2d");
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(im, 0, 0, cv.width, cv.height);
		put(box, h("div", { className: "anim-stage", style: `padding-bottom:${barSpace}px` }, h("div", { className: "sprite-wrap", style: `width:${cv.width}px;height:${cv.height}px` }, cv)));
	}
	const turnBy = (k) => ((d.view.turn = (turn + k + 8) % 8), renderAll());
	const btn = (label, ic, k) => h("button", { type: "button", className: "v3-btn", title: label, "aria-label": label, onclick: () => turnBy(k) }, icon(ic, 15));
	stage.append(
		h(
			"div",
			{ className: "v3-play eng-bar", role: "toolbar", "aria-label": t("3D model view") },
			btn(t("Rotate left"), "rotl", -1),
			h("span", { className: "dial-name" }, t(DIR_NAME[DIRS[turn]])),
			btn(t("Rotate right"), "rotr", 1),
			h("span", { className: "v3-sep" }),
			h("button", { type: "button", className: "v3-btn", disabled: !!d.job, onclick: () => chatHost.openStudio(null) }, icon("reveal", 14), t("Open in studio")),
		),
	);
}


// Model: center is the 3D cube (drag to rotate · wheel to zoom, view only); the corner shows the sprite drawn at the current angle and view
export function voxel3d(d, box, r) {
	let V = d._v3;
	if (!V) {
		const cv = h("canvas", { className: "v3-cv", "aria-label": t("3D model view") });
		const prev = h("canvas", { className: "v3-prev-cv" });
		const prevLabel = h("span", {});
		const pins = h("div", { className: "v3-pins" });
		const wrap = h("div", { className: "v3-wrap" }, cv, pins);
		// Preview and hints attach to the frame so they stay put when panning with the hand tool
		const bar = h("div", { className: "v3-play", role: "toolbar", "aria-label": t("Animation playback") });
		const hint = h("div", { className: "v3-hint" });
		const hud = h("div", { className: "v3-hud" }, h("div", { className: "v3-prev" }, prev, prevLabel), bar, hint);
		V = d._v3 = { wrap, hud, bar, hint, cv, prev, prevLabel, pins, model: null, prevKey: null, anim: null, playing: false, f: 0, timer: 0, sheet: null };
		V.viewer = createViewer(cv, { yaw: d.view.yaw ?? 0, pitch: d.view.pitch ?? Math.max(15, d.elev), canDrag: () => !S.space, onView: (y, p) => ((d.view.yaw = y), (d.view.pitch = p), v3Overlay(d)), onResize: () => doc() === d && v3Overlay(d), onZoom: () => doc() === d && (showZoom(d), v3Overlay(d)) });
		let down = null;
		cv.addEventListener("pointerdown", (e) => (down = e.button === 0 && !S.space ? { x: e.clientX, y: e.clientY } : null));
		// Voxel tools: outline the cell under the mouse (for add, where it would attach)
		const hover = (e) => {
			const cur = doc();
			if (!cur || !voxEditing(cur) || cur.job || e.buttons) return V.viewer.highlight(null);
			const hit = V.viewer.pick(e.clientX, e.clientY);
			if (!hit) return V.viewer.highlight(null);
			const add = S.tool === "add";
			V.viewer.highlight(hit.part, add ? hit.voxel.map((v, a) => v + hit.face[a]) : hit.voxel, S.tool === "erase" ? [1, 0.35, 0.35] : [1, 1, 1]);
		};
		V.hover = hover;
		cv.addEventListener("pointermove", hover);
		cv.addEventListener("pointerleave", () => V.viewer.highlight(null));
		cv.addEventListener("pointerup", (e) => {
			const g = down;
			down = null;
			if (!g || Math.hypot(e.clientX - g.x, e.clientY - g.y) > 4) return;
			const cur = doc();
			if (cur && voxEditing(cur)) {
				const hit = V.viewer.pick(e.clientX, e.clientY);
				if (!hit) return;
				// Alt + click = pick that cell's color (tool stays)
				if (e.altKey) return ((cur.voxColor = hit.color), renderAll());
				editVoxel(cur, S.tool, hit);
				V.lastPointer = e;
				return;
			}
			if (S.tool !== "mark") return;
			const hit = V.viewer.pick(e.clientX, e.clientY);
			if (!hit) return toast(t("Click on the model to add a mark."));
			if (!hit.voxel) {
				const [x, y, z] = hit.point;
				return addMark(d, { kind: "voxel", part: hit.part, point: hit.point, world: hit.world, label: t("Mesh · part {part} · point ({x}, {y}, {z}) · color {color}", { part: hit.part, x, y, z, color: hit.color }) });
			}
			const [x, y, z] = hit.voxel;
			addMark(d, { kind: "voxel", part: hit.part, voxel: hit.voxel, world: hit.world, label: t("Voxel · part {part} · cell ({x}, {y}, {z}) · color {color}", { part: hit.part, x, y, z, color: hit.color }) });
		});
	}
	if (V.model !== d.model) {
		const keep = !!V.model && d._voxKeep === d.model;
		V.model = d.model;
		V.prevKey = null;
		V.viewer.setModel(d.model, {}, keep);
		if (keep && V.lastPointer) V.hover(V.lastPointer);
		if (V.anim && !d.model.anims[V.anim]) ((V.anim = null), (V.playing = false));
		V.f = 0;
		if (V.anim) V.viewer.setPose(d.model.anims[V.anim].frames[0]);
		v3Bar(d);
	}
	// Frame-size guide: what stays inside the fixed frame in every output direction
	const gKey = d.cell ? JSON.stringify([d.cell, d.angles, d.elev, d.height]) : null;
	if (V.guideKey !== gKey || V.guideModel !== d.model) {
		V.guideKey = gKey;
		V.guideModel = d.model;
		V.viewer.setGuide(d.cell ? cellGuide(d.model, { angles: d.angles, elev: d.elev, height: d.height, cell: d.cell }) : null);
	}
	V.wrap.style.width = `${Math.max(200, r.width - 40)}px`;
	V.wrap.style.height = `${Math.max(200, r.height - 40)}px`;
	put(box, V.wrap);
	const stage = $("#stage");
	if (stage && V.hud.parentNode !== stage) stage.append(V.hud);
	v3Overlay(d);
	v3Edit(d);
	if (V.playing && !V.timer) v3Tick(d);
}
// Picking a voxel tool changes the hint and cursor (paint color and undo are in the inspector)
function v3Edit(d) {
	const V = d._v3,
		on = voxEditing(d);
	const name = on && voxTools().find(([k]) => k === S.tool)[2];
	V.hint.textContent = on ? t("Click = {tool} · Alt-click = pick color · drag to rotate · wheel to zoom · Space-drag to pan", { tool: name }) : t("Drag to rotate · wheel to zoom · Space or middle button drag to pan · double-click to reset");
	V.cv.classList.toggle("editing", on);
	if (!on) V.viewer.highlight(null);
}
function v3Stop(V) {
	clearTimeout(V.timer);
	V.timer = 0;
}
function v3Bar(d) {
	const V = d._v3, names = Object.keys(d.model.anims);
	const pick = (a) => {
		v3Stop(V);
		V.anim = a;
		V.f = 0;
		V.playing = !!a;
		V.viewer.setPose(a ? d.model.anims[a].frames[0] : {});
		v3Bar(d);
		v3Overlay(d);
		if (V.playing) v3Tick(d);
	};
	const toggle = () => {
		V.playing = !V.playing;
		if (V.playing) v3Tick(d);
		else v3Stop(V);
		v3Bar(d);
	};
	const btn = (label, on, onclick, extra = {}) => h("button", { type: "button", className: `v3-btn${on ? " on" : ""}`, "aria-pressed": on == null ? null : String(on), onclick, ...extra }, label);
	const A = V.anim && d.model.anims[V.anim];
	if (!names.length) return put(V.bar, h("span", { className: "v3-frame" }, t("No animations")));
	put(
		V.bar,
		btn(t("Rest pose"), !V.anim, () => pick(null)),
		names.map((a) => btn(animLabel(d, a), V.anim === a, () => pick(a))),
		// Keep the play button's slot even at rest so the centered bar doesn't shift when picking an anim
		h("span", { className: "v3-sep" }),
		btn(V.playing && A ? t("Pause") : t("Play"), null, toggle, { disabled: !A }),
		btn("◀", null, () => v3Step(d, -1), { "aria-label": t("Previous frame"), disabled: !A }),
		h("span", { className: "v3-frame" }, A ? `${V.f + 1} / ${A.frames.length}` : "– / –"),
		btn("▶", null, () => v3Step(d, 1), { "aria-label": t("Next frame"), disabled: !A }),
	);
}
function v3Step(d, k) {
	const V = d._v3, A = d.model.anims[V.anim];
	v3Stop(V);
	V.playing = false;
	V.f = (V.f + k + A.frames.length) % A.frames.length;
	V.viewer.setPose(A.frames[V.f]);
	v3Bar(d);
	v3Overlay(d);
}
function v3Tick(d) {
	const V = d._v3;
	v3Stop(V);
	const A = V.anim && d.model.anims[V.anim];
	// Stop when off screen (resumes when redrawn)
	if (!A || !V.playing || !V.wrap.isConnected) return;
	V.viewer.setPose(A.frames[V.f]);
	v3Overlay(d);
	const span = V.bar.querySelector(".v3-frame");
	if (span) span.textContent = `${V.f + 1} / ${A.frames.length}`;
	V.timer = setTimeout(() => ((V.f = (V.f + 1) % A.frames.length), v3Tick(d)), 1000 / A.fps);
}
export function v3Overlay(d) {
	const V = d._v3;
	if (!V) return;
	const yaw = Math.round(V.viewer.yaw),
		elev = Math.round(V.viewer.pitch);
	const key = `${yaw}:${elev}:${d.height}:${d.palette?.colors?.join()}:${V.anim}:${renderKey(d)}:${JSON.stringify(d.cell ?? null)}`;
	if (V.anim) {
		// Anims draw all frames in one frame box: foot position and body drop show in the preview too
		if (V.prevKey !== key) {
			V.prevKey = key;
			V.sheet = renderSheet(d.model, { angles: [yaw], elev, height: d.height, anims: [V.anim], palette: d.palette?.colors ?? null, outline: outlineColor(d), style: styleOf(d), lightDir: lightOf(d), cell: d.cell ?? null });
			V.prevLabel.textContent = `${t("Sprite · {anim} · {yaw}° · view angle {elev}°", { anim: animLabel(d, V.anim), yaw, elev })}${elev === d.elev ? "" : ` ${t("(set to {elev}°)", { elev: d.elev })}`}`;
		}
		const sh = V.sheet,
			w = sh.meta.w,
			fh = sh.meta.h,
			f = Math.min(sh.meta.frames - 1, V.f);
		const k = Math.max(1, Math.floor(160 / Math.max(w, fh)));
		if (V.prev.width !== w * k || V.prev.height !== fh * k) ((V.prev.width = w * k), (V.prev.height = fh * k));
		const c = Object.assign(document.createElement("canvas"), { width: sh.width, height: sh.height });
		c.getContext("2d").putImageData(new ImageData(sh.data, sh.width, sh.height), 0, 0);
		const ctx = V.prev.getContext("2d");
		ctx.imageSmoothingEnabled = false;
		ctx.clearRect(0, 0, V.prev.width, V.prev.height);
		ctx.drawImage(c, f * w, 0, w, fh, 0, 0, w * k, fh * k);
	} else if (V.prevKey !== key) {
		const im = renderVoxel(d.model, { angle: yaw, elev, scale: Math.max(0.1, d.height / restH(d)), palette: d.palette?.colors ?? null, outline: outlineColor(d), style: styleOf(d), lightDir: lightOf(d) });
		V.prevKey = key; // after drawing, so a failed drawing is tried again
		const k = Math.max(1, Math.floor(160 / Math.max(im.w, im.h)));
		V.prev.width = im.w * k;
		V.prev.height = im.h * k;
		const c = Object.assign(document.createElement("canvas"), { width: im.w, height: im.h });
		c.getContext("2d").putImageData(new ImageData(im.data, im.w, im.h), 0, 0);
		const ctx = V.prev.getContext("2d");
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(c, 0, 0, V.prev.width, V.prev.height);
		V.prevLabel.textContent = `${t("Sprite · {yaw}° · view angle {elev}°", { yaw, elev })}${elev === d.elev ? "" : ` ${t("(set to {elev}°)", { elev: d.elev })}`}`;
	}
	V.pins.replaceChildren(
		...pinsFor(
			d,
			(k) => k.kind === "voxel" && k.world,
			(k) => V.viewer.project(k.world) ?? [-99, -99],
		),
	);
}
export const restH = (d) => restHeight(d.model);

// Canvas input: wheel (with Ctrl · Cmd · Alt) = zoom at cursor; middle button · Space + drag · hand tool = pan; zoom tool = click to zoom (Alt zooms out)
const STAGE_UI = ".anim-bar, .v3-hud, .eng-bar, .view-hud";
let wheelAcc = 0;
export function bindStage(d, stage) {
	const is3d = () => d.stage === "voxel" && !!d.model && !isEngine(d);
	stage.onwheel = (e) => {
		if (e.target.closest(STAGE_UI)) return;
		e.preventDefault();
		if (is3d()) return; // the 3D view zooms its own canvas
		// Trackpads and hi-res wheels send many small deltas: accumulate them into one step
		wheelAcc += e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
		if (Math.abs(wheelAcc) < 50) return;
		const dir = wheelAcc < 0 ? 1 : -1;
		wheelAcc = 0;
		zoomBy(d, dir, { x: e.clientX, y: e.clientY });
	};
	stage.onpointerdown = (e) => {
		if (e.target.closest(STAGE_UI)) return;
		const pan = e.button === 1 || (e.button === 0 && S.space);
		if (!pan) return;
		e.preventDefault();
		if (S.space) S.spaceUsed = true;
		const sv = stageView(d);
		const start = { x: e.clientX, y: e.clientY, pan: { ...sv.pan } };
		stage.setPointerCapture(e.pointerId);
		stage.classList.add("panning");
		stage.onpointermove = (ev) => {
			sv.pan = { x: start.pan.x + ev.clientX - start.x, y: start.pan.y + ev.clientY - start.y };
			$("#stage-inner").style.transform = `translate(${sv.pan.x}px,${sv.pan.y}px)`;
		};
		stage.onpointerup = stage.onpointercancel = () => ((stage.onpointermove = null), stage.classList.remove("panning"));
	};
	// Block middle-click autoscroll
	stage.onauxclick = (e) => e.button === 1 && e.preventDefault();
}

export function step(d, k) {
	const v = curVer(d);
	if (!v) return;
	const len = animLen(v.src, d.view.anim);
	d.view.playing = false;
	d.view.frame = (((d.view.frame + k) % len) + len) % len;
	renderAll();
}

// ---------- Right: versions · agent ----------
export function side(d) {
	return h("aside", { className: "side" }, splitter("side"), sideTabs(d), versionsPanel(d), agentPanel());
}
export function sideTabs(d) {
	const spent = d.thread.reduce((s, m) => s + (m.cost ?? 0), 0);
	const tab = (k, label, extra) =>
		h("button", { type: "button", role: "tab", id: `side-tab-${k}`, className: "side-tab", "aria-selected": String(S.sideTab === k), "aria-controls": `side-panel-${k}`, onclick: () => ((S.sideTab = k), renderAll()) }, label, extra);
	return h(
		"div",
		{ className: "side-tabs", role: "tablist", "aria-label": t("Right panel") },
		tab("agent", t("Settings"), d.job ? h("i", { className: "tab-busy", "aria-label": t("Working") }) : null),
		tab("ver", t("History"), h("span", { className: "count" }, String(d.versions.length))),
		h("span", { className: "grow" }),
		S.sideTab === "ver" && spent ? h("span", { className: "muted small mono", title: t("Usage spent on this file") }, `$${spent.toFixed(2)}`) : null,
	);
}

// ---------- Left: file explorer ----------
export function toggleExplorer() {
	S.explorer = !S.explorer;
	renderAll();
}
export function explorer() {
	const q = S.expQuery.trim().toLowerCase();
	const list = [...files.entries()].map(([p, x]) => ({ p, x })).filter(({ p, x }) => !q || p.toLowerCase().includes(q) || x.brief.toLowerCase().includes(q));
	const dirs = new Map();
	for (const f of list) {
		const dir = f.p.slice(0, f.p.lastIndexOf("/"));
		if (!dirs.has(dir)) dirs.set(dir, []);
		dirs.get(dir).push(f);
	}
	const order = [...dirs.keys()].sort((a, b) => (a === HOME_DIR ? -1 : b === HOME_DIR ? 1 : a.localeCompare(b)));
	const fresh = S.docs.filter((d) => !d.path && (!q || fileName(d).toLowerCase().includes(q) || (d.brief ?? "").toLowerCase().includes(q)));
	const search = h("input", { id: "exp-search", type: "text", placeholder: t("Search"), value: S.expQuery, spellcheck: "false", "aria-label": t("Search files"), oninput: (e) => ((S.expQuery = e.target.value), renderAll()), onkeydown: (e) => e.key === "Escape" && ((S.expQuery = ""), renderAll()) });
	const inspect = false;
	return h(
		"aside",
		{ className: "explorer", "aria-label": t("File explorer"), hidden: !S.explorer },
		splitter("exp"),
		explorerHead(),
		h("div", { className: "exp-search" }, icon("zoom", 13), search),
		inspect
			? null
			: h(
					"div",
					{ className: "exp-body", id: "left-body" },
					fresh.length ? h("section", { className: "exp-group" }, h("div", { className: "exp-group-head static" }, icon("file", 13), h("span", {}, t("New unsaved file"))), h("ul", {}, ...fresh.map((d) => h("li", {}, expRow({ name: fileName(d), brief: d.brief, doc: d, onclick: () => activate(d.id) }))))) : null,
					...order.map((dir) => {
						const closed = S.expClosed.has(dir) && !q;
						return h(
							"section",
							{ className: "exp-group" },
							h(
								"button",
								{ type: "button", className: "exp-group-head", "aria-expanded": String(!closed), title: dir, onclick: () => (closed ? S.expClosed.delete(dir) : S.expClosed.add(dir), renderAll()) },
								icon(closed ? "right" : "down", 12),
								icon("folder", 13),
								h("span", {}, dir),
								h("span", { className: "count" }, String(dirs.get(dir).length)),
							),
							closed
								? null
								: h(
										"ul",
										{},
										...dirs
											.get(dir)
											.sort((a, b) => (b.x.savedAt ?? 0) - (a.x.savedAt ?? 0))
											.map(({ p, x }) =>
												h(
													"li",
													{ className: "exp-item" },
													expRow({ name: p.split(/[\\/]/).pop(), brief: x.brief, src: x.src, info: t("Saved {time} · versions: {n}", { time: clock(x.savedAt), n: x.nver }), path: p, doc: S.docs.find((d) => d.path === p), onclick: () => openPath(p) }),
													h("button", { type: "button", className: "icon small exp-del", title: t("Move to Trash"), "aria-label": t("Move {file} to Trash", { file: p.split("/").pop() }), onclick: () => trashSprite(p) }, icon("trash", 14)),
												),
											),
									),
						);
					}),
					!list.length && !fresh.length ? h("p", { className: "muted small exp-empty" }, q ? t('No files match "{q}".', { q: S.expQuery }) : t("No saved project files.")) : null,
				),
	);
}
function explorerHead() {
	return h(
		"header",
		{},
		h("h2", {}, t("File")),
		h("span", { className: "grow" }),
		h("button", { type: "button", className: "icon small", title: `${t("New")} (${MOD}N)`, "aria-label": t("New"), onclick: () => (closeExplorer(), newDoc()) }, icon("plus", 15)),
		h("button", { type: "button", className: "icon small", title: `${t("Open a file from another folder")} (${MOD}O)`, "aria-label": t("Open"), onclick: () => (closeExplorer(), openFile()) }, icon("open", 15)),
	);
}
// The file list floats over the work area: picking a file or clicking elsewhere closes it
export function closeExplorer() {
	if (S.explorer) toggleExplorer();
}
addEventListener("pointerdown", (e) => S.explorer && e.target instanceof Element && !e.target.closest(".explorer, .rail-files, #layer") && closeExplorer());
export function setLeftTab(k) {
	S.leftTab = k;
	localStorage.setItem("zoetropixel-left-tab", k);
	renderAll();
}
// Voxel editing (one inspector section, mounted by React)
export function voxInspector(d) {
	const cur = voxColor(d).toLowerCase();
	return h(
		"div",
		{ className: "rp" },
		h("h3", {}, t("Paint color")),
		h("div", { className: "insp-cur" }, h("span", { className: "v3-edit-cur", style: `background:${cur}` }), h("code", {}, cur)),
		h(
			"div",
			{ className: "insp-swatches", role: "radiogroup", "aria-label": t("Paint color") },
			...voxColors(d).map((c) => h("button", { type: "button", role: "radio", className: `v3-sw${c.toLowerCase() === cur ? " on" : ""}`, "aria-checked": String(c.toLowerCase() === cur), "aria-label": c, title: c, style: `background:${c}`, onclick: () => ((d.voxColor = c), renderAll()) })),
		),
		h("div", { className: "rp-actions" }, h("button", { type: "button", disabled: !canUndoVox(d) || !!d.job, title: `${t("Undo voxel edit")} (${MOD}Z)`, onclick: () => undoVoxel(d) }, t("Undo"))),
	);
}
export function expRow({ name, brief, src, info, path, doc: d, onclick: pick }) {
	const onclick = () => (closeExplorer(), pick());
	const active = d && d.id === S.active;
	return h(
		"button",
		{ type: "button", className: `exp-row${active ? " on" : ""}`, title: path ?? t("New unsaved file"), "aria-current": active ? "true" : null, onclick },
		h("div", { className: "exp-thumb" }, src ? thumbCanvas(src, 26) : icon("file", 15)),
		h(
			"div",
			{ className: "exp-meta" },
			h("b", {}, name, d?.job ? h("i", { className: "tab-busy", title: t("Agent working") }) : d?.dirty ? h("i", { className: "exp-dirty", title: t("Unsaved changes") }) : null, d && !active ? h("em", {}, t("Opened")) : null),
			h("span", { title: brief }, brief),
			info ? h("small", {}, info) : null,
		),
	);
}

// ---------- Resizing (app setting, kept in localStorage) ----------
export const SIZES = { side: { css: "--side-w", def: 360, min: 280, max: () => Math.max(300, innerWidth * 0.55), axis: "x", sign: -1, label: "Right panel width" }, exp: { css: "--exp-w", def: 280, min: 180, max: () => Math.max(200, innerWidth * 0.3), axis: "x", sign: 1, label: "File explorer width" } };
export function sizeOf(k) {
	const v = Number(localStorage.getItem(`zoetropixel-${k}`));
	return v ? Math.min(SIZES[k].max(), Math.max(SIZES[k].min, v)) : null;
}
export function setSize(k, v, save) {
	const z = SIZES[k];
	const root = document.documentElement;
	if (v == null) {
		root.style.removeProperty(z.css);
		root.classList.remove(`sized-${k}`);
		localStorage.removeItem(`zoetropixel-${k}`);
		return;
	}
	v = Math.round(Math.min(z.max(), Math.max(z.min, v)));
	root.style.setProperty(z.css, `${v}px`);
	root.classList.add(`sized-${k}`);
	if (save) localStorage.setItem(`zoetropixel-${k}`, String(v));
}
export function currentSize(k) {
	return $(k === "side" ? ".side" : ".explorer").getBoundingClientRect().width;
}
export function splitter(k) {
	const z = SIZES[k];
	return h("div", {
		className: `splitter splitter-${k}`,
		role: "separator",
		tabIndex: 0,
		"aria-orientation": z.axis === "x" ? "vertical" : "horizontal",
		"aria-label": t(z.label),
		title: t("Drag to adjust: {label} · Double-click to reset", { label: t(z.label) }),
		onpointerdown: (e) => {
			e.preventDefault();
			const el = e.currentTarget;
			try { el.setPointerCapture(e.pointerId); } catch {}
			const start = z.axis === "x" ? e.clientX : e.clientY;
			const base = currentSize(k);
			document.body.classList.add(`resizing-${z.axis}`);
			el.onpointermove = (m) => setSize(k, base + z.sign * ((z.axis === "x" ? m.clientX : m.clientY) - start), false);
			el.onpointerup = el.onpointercancel = () => {
				el.onpointermove = el.onpointerup = el.onpointercancel = null;
				document.body.classList.remove(`resizing-${z.axis}`);
				setSize(k, currentSize(k), true);
			};
		},
		ondblclick: () => setSize(k, null),
		onkeydown: (e) => {
			const step = e.shiftKey ? 40 : 10;
			const dir = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[e.key];
			if (!dir || (z.axis === "x") !== (e.key === "ArrowLeft" || e.key === "ArrowRight")) return;
			e.preventDefault();
			e.stopPropagation();
			setSize(k, currentSize(k) + z.sign * dir * step, true);
		},
	});
}
// History: the versions, and between them what was asked and what the agent answered, newest first
const isTalk = (m) => !isAuto(m) && (m.who === "user" || m.who === "agent" || (m.who === "system" && m.error));
const plain = (s) => (s ?? "").replace(/\*\*(.+?)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/^#+\s*/gm, "").trim();
function talkRow(m) {
	const who = m.who === "user" ? (m.via ? t("Connected agent") : t("Me")) : m.who === "agent" ? t("Agent") : t("Error");
	return h(
		"li",
		{ className: `talk ${m.who}${m.error ? " error" : ""}` },
		h("div", { className: "talk-head" }, h("b", {}, who), m.stage ? h("span", { className: "talk-stage" }, t(STAGE_NAME[m.stage])) : null, m.marks?.length ? h("span", { className: "talk-stage" }, t("{n} marks", { n: m.marks.length })) : null, h("span", { className: "grow" }), h("time", {}, clock(m.at))),
		h("p", { className: "selectable" }, plain(m.text)),
	);
}
export function versionsPanel(d) {
	const viewing = d.viewing ?? d.current;
	const items = [...d.versions.map((v) => ({ at: v.at, v })), ...d.thread.filter(isTalk).map((m) => ({ at: m.at, m }))].sort((a, b) => b.at - a.at);
	return h(
		"section",
		{ className: "panel versions", role: "tabpanel", id: "side-panel-ver", "aria-labelledby": "side-tab-ver", hidden: S.sideTab !== "ver" },
		h(
			"ol",
			{ className: "ver-list" },
			d.job ? h("li", { className: "ver working" }, h("div", { className: "ver-thumb" }, h("span", { className: "spinner" })), h("div", { className: "ver-meta" }, h("b", {}, `v${nextVer(d)}`), h("span", {}, d.job.steps.at(-1)?.label ?? t("Starting")))) : null,
			...items.map(({ v, m }) => !v ? talkRow(m) :
				S.verEdit === v.n
					? h(
							"li",
							{ className: "ver editing" },
							h("div", { className: "ver-thumb" }, thumbCanvas(v.src, 34)),
							h(
								"div",
								{ className: "ver-meta" },
								h("b", {}, `v${v.n}`),
								h("input", {
									id: "ver-name",
									type: "text",
									value: S.verText ?? v.name ?? "",
									placeholder: v.note,
									oninput: (e) => (S.verText = e.target.value),
									spellcheck: "false",
									"aria-label": t("v{n} name", { n: v.n }),
									onkeydown: (e) => (e.key === "Enter" ? renameVersion(d, v.n, e.target.value) : e.key === "Escape" ? ((S.verEdit = null), (S.verText = null), renderAll()) : null),
									onblur: (e) => S.verEdit === v.n && renameVersion(d, v.n, e.target.value),
								}),
								h("small", {}, t("Leave empty to use the automatic name ({note})", { note: v.note })),
							),
						)
					: h(
							"li",
							{ className: `ver${v.n === viewing ? " on" : ""}` },
							h(
								"button",
								{ type: "button", className: "ver-main", "aria-current": v.n === viewing ? "true" : null, onclick: () => ((d.viewing = v.n === d.current ? null : v.n), (d.stage = "anim"), renderAll()), ondblclick: () => editVersionName(d, v.n) },
								h("div", { className: "ver-thumb" }, thumbCanvas(v.src, 34)),
								h("div", { className: "ver-meta" }, h("b", {}, `v${v.n}`, v.n === d.current ? h("em", {}, t("Current")) : null), h("span", { title: verLabel(v) }, verLabel(v)), h("small", { title: v.name ? v.note : null }, v.name ? `${clock(v.at)} · ${v.note}` : clock(v.at))),
							),
							h(
								"div",
								{ className: "ver-actions" },
								v.n !== d.current ? h("button", { type: "button", className: "small ghost", title: t("Set v{n} as the current version", { n: v.n }), onclick: () => restore(d, v.n) }, icon("undo", 13), t("Undo")) : null,
								h("button", { type: "button", className: "icon small ghost", title: t("Rename"), "aria-label": t("Rename v{n}", { n: v.n }), disabled: !!d.job, onclick: () => editVersionName(d, v.n) }, icon("pencil", 13)),
								h("button", { type: "button", className: "icon small ghost ver-del", title: t("Delete"), "aria-label": t("Delete v{n}", { n: v.n }), disabled: !!d.job, onclick: () => deleteVersion(d, v.n) }, icon("trash", 13)),
							),
						),
			),
			!items.length && !d.job ? h("li", { className: "muted small empty" }, t("Nothing yet. Versions and your requests show here.")) : null,
		),
	);
}
function editVersionName(d, n) {
	if (d.job) return;
	S.verEdit = n;
	S.verText = null;
	renderAll();
	requestAnimationFrame(() => $("#ver-name")?.select());
}
function renameVersion(d, n, name) {
	S.verEdit = null;
	S.verText = null;
	const v = d.versions.find((x) => x.n === n);
	const x = name.trim();
	if (v && (v.name ?? "") !== x) {
		if (x) v.name = x;
		else delete v.name;
		touch(d);
	}
	renderAll();
}
// Delete a version: if it's the current one, the most recent remaining version becomes current
async function deleteVersion(d, n) {
	if (d.job) return toast(t("Versions cannot be deleted while a job is running."));
	const v = d.versions.find((x) => x.n === n);
	if (!v) return;
	const sub = n === d.current ? t("This is the current version. After deleting it, the most recent remaining version becomes current. Deleted versions cannot be restored in the app.") : t("Deleted versions cannot be restored in the app.");
	if (!(await confirmBox(t("Delete v{n} ({name})?", { n, name: verLabel(v) }), sub, t("Delete"), true))) return;
	d.versions.splice(d.versions.indexOf(v), 1);
	dropVersion(d, n).catch(() => {});
	d.marks = d.marks.filter((m) => m.ver !== n);
	if (d.viewing === n) d.viewing = null;
	if (d.current === n) d.current = d.versions.at(-1)?.n ?? null;
	if (d.ex && !d.ex.done && d.ex.ver === n) d.current == null ? (d.ex = null) : (d.ex.ver = d.current);
	say(d, { who: "system", text: t("Deleted version v{n}.", { n }) });
	touch(d);
	renderAll();
}
export function restore(d, n) {
	// An engine project: the asset and the sheet settings of that version become the project's again
	if (isEngine(d) && !d._restored) {
		if (d.job) return toast(t("Versions cannot be restored while a job is running."));
		return engineRestore(d, n).then(
			() => {
				d._restored = true;
				try {
					restore(d, n);
				} finally {
					d._restored = false;
				}
			},
			(err) => toast(t("Could not restore v{n}: {err}", { n, err: err.message ?? err })),
		);
	}
	d.current = n;
	d.viewing = null;
	say(d, { who: "user", text: t("Restore version v{n}.", { n }), version: n, auto: true });
	touch(d);
	renderAll();
	toast(t("Set v{n} as the current version. The next feedback continues from v{n}.", { n }));
}

// The chat is drawn with assistant-ui (React): built from chat-src/ into chat/chat.js
