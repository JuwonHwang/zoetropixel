// Screen drawing: the window of a project. Asset tree on the left; tabs (the project overview, then the open assets);
// the open asset's stage tabs (request → model → animation → sheet) and its stage, with the request bar under it and
// the right panel (settings · history) beside it. The model and animation stages are the engine studio's workspaces
import { mcpPort } from "./mcp.js";
import { runAgent, genImage, kill as killProc, AGENT_NAMES, ENGINE_NAMES, withInstall } from "./agent.js";
import { COMPASS, $, ALT, presetOf, animLabel, dirLabel, slotOf, tagFor, ASSETS, DIR_NAME, MOD, S, animLen, candKey, clock, doc, drawFrame, frameIndex, h, icon, put, sheetOf, verAnims } from "./state.js";
import * as io from "./io.js";
import { APP_NAME } from "./io.js";
import { activate, curVer, fileName, hasSnapshot, newDoc, openAsset, restoreUnsaved, openProjectFolder, pickProjectFolder, prevVer, projectName, recentProjects, showOverview, touch, trashAsset, makeFolder, moveItem, trashFolder, cleanFolderName } from "./files.js";
import { backupOf } from "./backup.js";
import { pixelate } from "./pixelate.js";
import { gameLight, lightHandle, paintFrame, shownSheet } from "./render-panel.js";
import { AGENT_LABEL, effAgent, isAuto, nextVer, verLabel, saveSettings, say, settings, engineRestore, renderReady, setSpriteStyle } from "./flow.js";
import { agentPanel, animBase, chatEl, chatHost, chatPublish, inspEl } from "./host.js";
import { timingOf } from "./timing.js";
import { MENUS, closeDoc, closeMenu, confirmBox, menuBlocked, openExport, openMenu, quit, save, toast } from "./main.js";
import { IS_MAC, syncNativeMenu } from "./native-menu.js";
import { STAGE_IDS, STAGE_LABEL, jobPart, promptCard, setStage, stageOpen, stageState } from "./nodes.js";
import { dropVersion } from "./project.js";
import { t } from "../i18n/i18n.js";
import { dragItem } from "./dnd.js";
import { BUILTIN, flushProjectEdits, projectAssetState, setFindings, setSheetInfo, setRenderable, setStageWorkspaces, studioScreen, titleContent, statusContent } from "./studio.js";
// ---------- Drawing: whole app ----------
export let drawers = []; // redrawn during playback
export function renderAll() {
	closeMenu(false);
	syncStudio();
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
	const tabs = [...document.querySelectorAll(".tabs .tab[data-id]")].filter((el) => +el.dataset.id !== g.id);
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
		{ className: "tabs", role: "tablist", "aria-label": t("Open assets") },
		// The project overview is always the first tab
		h("div", { className: `tab tab-home${S.active == null ? " on" : ""}`, role: "tab", "aria-selected": String(S.active == null), tabindex: "0", title: S.project?.dir ?? "", onclick: showOverview, onkeydown: (e) => e.key === "Enter" && showOverview() }, icon("grid", 13), h("span", { className: "tab-name" }, t("Overview"))),
		...S.docs.map((x) =>
				h(
					"div",
					{ className: `tab${x.id === S.active ? " on" : ""}${x.dirty ? " dirty" : ""}${tabDrag?.moved && tabDrag.id === x.id ? " dragging" : ""}`, role: "tab", "aria-selected": String(x.id === S.active), tabindex: "0", "data-id": x.id, title: x.rel ?? t("Not saved yet"), onpointerdown: (e) => e.button === 0 && !e.target.closest(".tab-x") && (tabPointerDown(e, x.id), activate(x.id)), onauxclick: (e) => e.button === 1 && (e.preventDefault(), closeDoc(x)), onkeydown: (e) => e.key === "Enter" && activate(x.id) },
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
	// The title bar keeps only the window's own controls; the studio's buttons are in the stage bar
	const fill = $(".title-fill");
	if (fill.firstChild) put(fill);
	document.body.classList.toggle("studio-on", !!S.studio);
	if (IS_MAC) syncNativeMenu(MENUS, quit, menuBlocked);
	else put($("#menus"), ...MENUS().map((m) => h("button", { type: "button", className: "menu-btn", "aria-haspopup": "menu", "aria-expanded": String(S.menu === m.name), onclick: (e) => openMenu(m, e.currentTarget), onmouseenter: (e) => S.menu && S.menu !== m.name && openMenu(m, e.currentTarget) }, t(m.name))));
	document.title = [d ? fileName(d) : null, projectName() || null, APP_NAME].filter(Boolean).join(" — ");
}

export function renderStatus() {
	const d = doc();
	if (S.quit) return put($("#statusbar"));
	if (S.studio) return put($("#statusbar"), statusContent(), h("span", { className: "grow" }), engineButtons(doc()));
	if (!d) return put($("#statusbar"), h("span", {}, S.project ? S.project.dir : t("No project folder is open")), h("span", { className: "grow" }), engineButtons(null));
	const v = curVer(d);
	const m = v ? sheetOf(v.src) : null;
	put(
		$("#statusbar"),
		h("span", { className: "st-file" }, d.path ? d.path : t("Not saved yet")),
		m ? h("span", {}, t("{w}×{h} · {dirs} directions · animations: {anims} · frames: {frames}", { w: m.w, h: m.h, dirs: d.dirs, anims: d.anims.length, frames: m.frames })) : null,
		h("span", { className: "grow" }),
		d.job ? h("span", { className: "st-agent" }, h("i"), t("Agent working · {step}", { step: d.job.steps.at(-1)?.label ?? t("Starting") })) : h("span", {}, t("Agent idle")),
		engineButtons(d),
	);
}
// Agent and image engine (status bar): what the open asset uses. The menu sets the app-wide default; an asset that
// has its own setting (the tool panel) keeps it, and the button says so
export function engineButtons(d) {
	const pick =
		(title, cur, names, set, off = {}) =>
		(e) =>
			openMenu({ name: title, items: Object.entries(names).map(([k, n]) => [`${k === cur ? "✓ " : "　"}${t(n)}${off[k] ? ` (${t(off[k])})` : ""}`, "", () => (set(k), saveSettings(), renderAll()), !!off[k]]) }, e.currentTarget);
	const agents = withInstall(AGENT_LABEL);
	const engines = withInstall(ENGINE_NAMES);
	return [
		engineButton(d?.engineOverride?.agent, settings.agent, agents, t("Default agent (whole app)"), "Agent: {name}", pick("Agent", settings.agent, agents, (k) => (settings.agent = k))),
		engineButton(d?.engineOverride?.engine, settings.engine, engines, t("Default image engine (whole app)"), "Image: {name}", pick("Image", settings.engine, engines, (k) => (settings.engine = k), { local: "Not available yet" })),
		mcpButton(),
	];
}
// One engine button: the asset's own choice when it has one (marked), else the app default
function engineButton(own, def, names, defTitle, label, onclick) {
	const name = t(names[own ?? def]);
	const title = own ? t("This asset uses {name} (its own setting). The app default is {def}: click to change the default.", { name, def: t(names[def]) }) : defTitle;
	return h("button", { type: "button", className: "st-engine menu-btn", title, onclick }, own ? t("{label} · this asset", { label: t(label, { name }) }) : t(label, { name }));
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
	if (!S.project) return put(app, welcome());
	const d = doc();
	const keep = captureFocus();
	if (!$(".shell", app)) put(app, shellFrame());
	// The request bar (React), the right panel and the studio keep their state, so the frame stays and its parts are replaced
	const shell = $(".shell", app);
	shell.classList.toggle("tree-hidden", !S.explorer);
	$(".explorer", app).replaceWith(explorer());
	$(".tabs", app).replaceWith(tabsBar());
	$(".stage-bar", app).replaceWith(stageBar(d));
	const split = $(".split", app);
	const studio = !!d && isStudioStage(d);
	split.classList.toggle("on-overview", !d);
	split.classList.toggle("solo", !d || studio);
	// The studio is one long-lived element: it stays in place while it shows the same asset
	const center = $(".center", app);
	const keepStudio = studio && studioOn(d) && center.firstChild?.classList.contains("studio-host") && center.firstChild.firstChild === studioScreen();
	if (!keepStudio) put(center, d ? stageArea(d) : overview());
	if (d) {
		if (!$(".side", split)) split.append(side(d));
		$(".side-tabs", split).replaceWith(sideTabs(d));
		$(".versions", split).replaceWith(versionsPanel(d));
		$("#side-panel-agent", split).hidden = S.sideTab !== "agent"; // by id: history rows also carry the class "agent"
		placeInspector(d);
	}
	restoreFocus(keep);
	if (d && !studio) requestAnimationFrame(() => layoutStage(d));
}
// The window under the title bar: asset tree | open tabs, stage tabs, the stage (or the project overview) with the
// request bar under it, and the right panel
function shellFrame() {
	return h(
		"div",
		{ className: "shell" },
		h("aside", { className: "explorer" }),
		h("div", { className: "main" }, h("div", { className: "tabs" }), h("nav", { className: "stage-bar" }), h("div", { className: "split" }, h("div", { className: "canvas-col" }, h("div", { className: "center" }), chatEl))),
	);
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

// ---------- Stages of the open asset ----------
// Model and animation are the studio's workspaces on the asset's engine model. The model stage is one workspace:
// structure, the sprite's look, the key light and materials are all set from its panels
export const isStudioStage = (d) => d.stage === "model" || d.stage === "motion";
const STUDIO_WS = { model: ["model"], motion: ["anim"] };
// Is the studio showing this asset's model now?
export const studioOn = (d) => !!d && S.active === d.id && isStudioStage(d) && !!d.voxel && projectAssetState()?.id === d.workId;
// The sheet's settings as the studio shows them. timing: every chosen or made motion with its own fps (null: it
// follows the fps for all motions or its clip), the fps it gets and its frame count. sheet: size, view angle, palette
const VIEW_NAME = { side: "Side view", quarter: "Quarter view", top: "Top-down", custom: "Custom" };
function sheetInfo(d) {
	const f = { fps: d.frames?.fps ?? null, per: d.frames?.per ?? {} }, base = animBase(d);
	const ids = [...new Set([...d.anims, ...Object.keys(base)])];
	return {
		timing: { all: f.fps, busy: !!d.job, rows: ids.map((a) => ({ id: a, own: f.per[a]?.fps ?? null, ...timingOf(f, base, a) })) },
		sheet: { height: d.height, elev: d.elev, view: `${t(VIEW_NAME[presetOf(d).k])} ${d.elev}°`, palette: [...(d.palette?.colors ?? [])], paletteName: d.palette ? t(d.palette.name) : null, style: { ...(d.spriteStyle ?? {}) } },
	};
}
// S.studio follows what is shown: the studio's keys, menus, title bar and status line are on while it is
export function syncStudio() {
	const d = doc();
	const on = studioOn(d);
	if (on) setStageWorkspaces(STUDIO_WS[d.stage]), setRenderable(renderReady(d)), setFindings(d.eng?.has_asset ? { model: d.eng.model, clips: Object.fromEntries(d.eng.clips.map((c) => [c.id, { report: c.report ?? [], reported: !!c.reported, current: c.current !== false }])) } : null);
	if (on) setSheetInfo(sheetInfo(d), chatHost.setTiming, (s) => setStage(d, s), (k, v) => setSpriteStyle(d, k, v));
	if (S.studio && !on) flushProjectEdits().catch(() => {});
	S.studio = on;
}
function stageArea(d) {
	if (isStudioStage(d)) return studioArea(d);
	return h("div", { className: `stage-col${d.stage === "image" ? " request" : ""}` }, d.stage === "image" ? promptCard(d) : null, canvasArea(d));
}
function studioArea(d) {
	if (!d.voxel) {
		const building = jobPart(d) === "model";
		if (building && d.live?.views) return h("section", { className: "canvas-area" }, liveModel(d));
		return h("section", { className: "canvas-area" }, placeholder(building ? t("The agent is building the 3D model.") : t("No 3D model yet. Pick a candidate in the request stage and start."), building));
	}
	if (studioOn(d)) return h("section", { className: "studio-host", "aria-label": t(STAGE_LABEL[d.stage]) }, studioScreen());
	// The studio opens this asset's model first (the project's asset, held by Rust)
	if (!d._studioOpening)
		d._studioOpening = chatHost
			.loadStudio(d)
			.catch((err) => toast(t("Could not open the model: {err}", { err: err.message ?? err })))
			.finally(() => ((d._studioOpening = null), renderAll()));
	return h("section", { className: "canvas-area" }, placeholder("", true));
}

// The model as the agent is building it (live.js): its latest drawing from four directions, updated as it changes
function liveModel(d) {
	const L = d.live;
	return h(
		"div",
		{ className: "live-model" },
		h("p", { className: "live-head" }, h("span", { className: "spinner", "aria-hidden": "true" }), t("The agent is building the 3D model. Change {n} at {time}", { n: L.n, time: clock(L.at) })),
		h("div", { className: "live-views" }, ...L.views.map((v) => h("figure", {}, h("img", { src: v.url, alt: dirLabel(v.angle), draggable: "false" }), h("figcaption", {}, dirLabel(v.angle))))),
		L.error ? h("p", { className: "live-error muted small" }, t("The latest change cannot be drawn yet: {err}", { err: L.error })) : null,
	);
}

// Stage tabs of the open asset; export and the saved state on the right
function placeInspector(d) {
	const slot = $("#side-panel-agent");
	if (slot && inspEl.parentNode !== slot) slot.append(inspEl);
}
export function stageBar(d) {
	if (!d) return h("nav", { className: "stage-bar", hidden: true });
	const v = curVer(d);
	const info = { image: d.concept != null ? t("Reference image: candidate {n}", { n: d.concept + 1 }) : d.cands.length ? t("Candidates: {n}", { n: d.cands.length }) : "", model: "", motion: "", sheet: v ? `v${v.n} · ${sheetOf(v.src).w}×${sheetOf(v.src).h}` : "" }[d.stage];
	const STATE = { done: "Done", working: "Working", open: "Waiting for a choice", none: "Not made yet" };
	return h(
		"nav",
		{ className: "stage-bar", "aria-label": t("Stages") },
		h(
			"div",
			{ className: "stage-tabs", role: "tablist" },
			...STAGE_IDS.map((s, i) => {
				const st = stageState(d, s);
				return h(
					"button",
					{ type: "button", role: "tab", className: `stage-tab${d.stage === s ? " on" : ""}`, "aria-selected": String(d.stage === s), disabled: !stageOpen(d, s), title: `${t(STAGE_LABEL[s])} · ${t(STATE[st])} (${ALT}${i + 1})`, "aria-keyshortcuts": `Alt+${i + 1}`, onclick: () => setStage(d, s) },
					h("i", { className: `st-dot ${st}`, "aria-hidden": "true" }),
					t(STAGE_LABEL[s]),
				);
			}),
		),
		h("span", { className: "ct-info" }, info),
		h("span", { className: "grow" }),
		S.studio && studioOn(d) ? [titleContent(), h("span", { className: "stage-sep", "aria-hidden": "true" })] : null,
		h("button", { type: "button", className: "ghost", onclick: () => openExport(d), disabled: !d.versions.length, title: `${t("Export")} (${MOD}E)` }, icon("export", 15), t("Export")),
		h("span", { className: "muted small save-state", title: d.path ?? "" }, d._saving ? t("Saving…") : d.dirty ? t("Unsaved changes") : d.path ? t("Saved") : t("Not saved yet")),
	);
}

// ---------- Center: the stage view ----------
export function canvasArea(d) {
	const bgs = [
		["check", t("Checkered background")],
		["light", t("Gray background (18%)")],
		["dark", t("Black background")],
	];
	return h(
		"section",
		{ className: `canvas-area bg-${d.view.bg} tool-${S.tool}`, "aria-label": t("{stage} view", { stage: t(STAGE_LABEL[d.stage]) }) },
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
	);
}

// ---------- Project overview: every asset of the project as a card ----------
const CARD_PX = 96;
const pictures = new Map(); // "<rel>|<modified>" → Promise<HTMLImageElement>
function picture(x) {
	const k = `${x.rel}|${x.modified}`;
	if (!pictures.has(k))
		pictures.set(
			k,
			io
				.readBytes(`${S.project.dir}/${x.rel}/${x.card.thumb.file}`)
				.then((b) => new Promise((ok, no) => {
					const im = new Image();
					im.onload = () => ok(im);
					im.onerror = no;
					im.src = URL.createObjectURL(new Blob([b]));
				})),
		);
	return pictures.get(k);
}
function cardThumb(x, d) {
	const v = d ? curVer(d) : null;
	if (v) return thumbCanvas(v.src, CARD_PX);
	const th = x?.card?.thumb;
	if (!th) return icon(d?.voxel || x?.card?.model ? "box" : "file", 22);
	const cv = h("canvas", { className: "thumb-cv", "aria-hidden": "true" });
	picture(x)
		.then((im) => {
			const [sx, sy, sw, sh] = th.crop ?? [0, 0, im.naturalWidth, im.naturalHeight];
			// pixel art grows by whole steps; a picture larger than the card is drawn smaller, smoothly
			const k = Math.max(sw, sh) <= CARD_PX ? Math.max(1, Math.floor(CARD_PX / Math.max(sw, sh))) : CARD_PX / Math.max(sw, sh);
			cv.width = Math.round(sw * k);
			cv.height = Math.round(sh * k);
			const ctx = cv.getContext("2d");
			ctx.imageSmoothingEnabled = k < 1;
			ctx.drawImage(im, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
		})
		.catch(() => {});
	return cv;
}
function cardLine(x, d) {
	const c = x?.card ?? {};
	const versions = d ? d.versions.length : c.versions;
	const cur = d ? (d.current ?? d.versions.at(-1)?.n) : c.version;
	const height = d ? d.height : c.height;
	const dirs = d ? d.angles.length : c.dirs;
	if (versions) return t("v{n} · {h}px · {dirs} directions", { n: cur, h: height, dirs });
	if (d ? d.voxel : c.model) return t("3D model");
	return d?.cands.length ? t("Candidates: {n}", { n: d.cands.length }) : t("Request");
}
export function overview() {
	const q = S.expQuery.trim().toLowerCase();
	const assets = S.project.assets.filter((x) => !q || x.rel.toLowerCase().includes(q) || (x.card?.brief ?? "").toLowerCase().includes(q));
	const fresh = S.docs.filter((d) => !d.path);
	const parent = (rel) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
	// Delete and move show on hover (and when a button of the card has focus)
	const card = (x, d) =>
		h(
			"div",
			{ className: "ov-item", ...(x ? dragItem(x.rel, x.name) : {}) },
			h(
				"button",
				{ type: "button", className: `ov-card${d ? " open" : ""}`, title: x?.rel ?? d?.name, onclick: () => (d ? activate(d.id) : openAsset(x.rel)) },
				h("div", { className: "ov-thumb" }, cardThumb(x, d), d?.job ? h("i", { className: "tab-busy", title: t("Agent working") }) : null),
				h("b", {}, d ? fileName(d) : x.name),
				h("span", { className: "muted small" }, cardLine(x, d)),
			),
			x
				? h(
						"div",
						{ className: "ov-acts" },
						h("button", { type: "button", className: "icon", title: t("Move to folder"), "aria-label": t("Move {file} to a folder", { file: x.rel }), onclick: (e) => moveMenu(x.rel, e.currentTarget) }, icon("folder", 13)),
						h("button", { type: "button", className: "icon", title: t("Move to Trash"), "aria-label": t("Move {file} to Trash", { file: x.rel }), onclick: () => trashAsset(x.rel) }, icon("trash", 13)),
					)
				: null,
		);
	// The top of the project first, then each folder (empty ones too), with the assets kept directly in it
	const folders = q ? [...new Set(assets.map((x) => parent(x.rel)).filter(Boolean))].sort() : S.project.folders ?? [];
	const group = (dir) => {
		const list = assets.filter((x) => parent(x.rel) === dir);
		const cards = [...(dir === "" ? fresh.map((d) => card(null, d)) : []), ...list.map((x) => card(x, S.docs.find((d) => d.rel === x.rel)))];
		if (dir === "") return cards.length ? h("div", { className: "ov-grid ov-top", "data-drop-dir": "" }, ...cards) : null;
		return h(
			"section",
			{ className: "ov-folder", "aria-label": dir, "data-drop-dir": dir },
			h(
				"header",
				{ className: "ov-folder-head", ...dragItem(dir, dir) },
				icon("folder", 14),
				h("b", {}, dir),
				h("span", { className: "count" }, String(list.length)),
				h("span", { className: "grow" }),
				h(
					"div",
					{ className: "ov-acts" },
					h("button", { type: "button", className: "icon", title: t("New asset in {folder}", { folder: dir }), "aria-label": t("New asset in {folder}", { folder: dir }), onclick: () => askNewAsset(dir) }, icon("plus", 13)),
					h("button", { type: "button", className: "icon", title: t("Move to folder"), "aria-label": t("Move {file} to a folder", { file: dir }), onclick: (e) => moveMenu(dir, e.currentTarget) }, icon("folder", 13)),
					h("button", { type: "button", className: "icon", title: t("Move to Trash"), "aria-label": t("Move {file} to Trash", { file: dir }), onclick: () => trashFolder(dir) }, icon("trash", 13)),
				),
			),
			cards.length ? h("div", { className: "ov-grid" }, ...cards) : null,
		);
	};
	const groups = ["", ...folders].map(group).filter(Boolean);
	return h(
		"section",
		{ className: "overview", "aria-label": t("Project overview"), "data-drop-dir": "" },
		h(
			"header",
			{ className: "ov-head" },
			h("div", {}, h("h2", {}, projectName()), h("p", { className: "muted small mono selectable" }, S.project.dir)),
			h("span", { className: "grow" }),
			h("span", { className: "muted small" }, t("{n} assets", { n: S.project.assets.length })),
			h("button", { type: "button", onclick: () => askNewFolder() }, icon("folder", 15), t("New folder")),
			h("button", { type: "button", className: "primary", onclick: () => askNewAsset() }, icon("plus", 15), t("New asset")),
		),
		groups.length
			? groups
			: h("div", { className: "ov-empty" }, h("p", { className: "muted" }, q ? t('No assets match "{q}".', { q: S.expQuery }) : t("This project has no assets yet.")), q ? null : h("button", { type: "button", className: "primary", onclick: () => askNewAsset() }, icon("plus", 15), t("New asset"))),
	);
}
// Where an asset or a folder can go: the top of the project or another folder (not itself, not inside itself)
function moveMenu(rel, btn) {
	const here = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
	const targets = ["", ...(S.project.folders ?? [])].filter((f) => f !== here && f !== rel && !f.startsWith(`${rel}/`));
	openMenu({ name: `move:${rel}`, items: targets.length ? targets.map((f) => [f || t("Top of the project"), "", () => moveItem(rel, f)]) : [[t("No other folder"), "", null, true]] }, btn);
}
// A new folder: its name and the folder it goes in
export async function askNewFolder() {
	if (!S.project) return;
	const { dialog } = await import("./main.js");
	const name = h("input", { type: "text", spellcheck: "false", placeholder: t("e.g. monster"), "aria-label": t("Name") });
	const into = h("select", { "aria-label": t("Folder") }, h("option", { value: "" }, t("Top of the project")), ...(S.project.folders ?? []).map((f) => h("option", { value: f }, f)));
	const row = (label, el) => h("label", { className: "na-row" }, h("span", {}, label), el);
	const ok = await dialog({ title: t("New folder"), body: [row(t("Name"), name), row(t("Folder"), into)], buttons: [{ label: t("Cancel"), value: false }, { label: t("Create"), value: true, primary: true }] });
	const n = cleanFolderName(name.value);
	if (ok && n) await makeFolder([into.value, n].filter(Boolean).join("/"));
}

// New asset: a name, the folder it goes in, and what it starts from (a request to the agent, a blank model, an example)
// in: the folder to put it in at first (a folder's + button)
export async function askNewAsset(into = "") {
	if (!S.project) return;
	const { dialog } = await import("./main.js");
	const dirs = [...new Set([...(S.project.folders ?? []), ...S.project.assets.filter((x) => x.rel.includes("/")).map((x) => x.rel.slice(0, x.rel.lastIndexOf("/")))])].sort();
	const name = h("input", { type: "text", spellcheck: "false", placeholder: t("e.g. slime"), "aria-label": t("Name") });
	const dir = h("input", { type: "text", spellcheck: "false", list: "na-dirs", placeholder: t("Top of the project"), "aria-label": t("Folder"), value: typeof into === "string" ? into : "" });
	const from = h(
		"select",
		{ "aria-label": t("Start from") },
		h("option", { value: "" }, t("A request to the agent")),
		h("option", { value: "blank" }, t("A blank model (by hand)")),
		...BUILTIN.map((b) => h("option", { value: b.id }, t("Example: {name}", { name: b.doc.name }))),
	);
	const row = (label, el) => h("label", { className: "na-row" }, h("span", {}, label), el);
	const ok = await dialog({
		title: t("New asset"),
		sub: t("The asset is a folder in the project. Everything made for it is written there."),
		body: [row(t("Name"), name), row(t("Folder"), dir), h("datalist", { id: "na-dirs" }, ...dirs.map((x) => h("option", { value: x }))), row(t("Start from"), from)],
		buttons: [{ label: t("Cancel"), value: false }, { label: t("Create"), value: true, primary: true }],
	});
	if (!ok) return;
	const clean = (s) => s.replace(/\\/g, "/").split("/").map((p) => p.trim()).filter((p) => p && p !== "." && p !== "..").join("/");
	const model = from.value === "blank" ? BLANK_MODEL(name.value.trim() || "asset") : (BUILTIN.find((b) => b.id === from.value)?.doc ?? null);
	await newDoc({ name: name.value.trim(), dir: clean(dir.value), model });
}
export const BLANK_MODEL = (name) => ({ name, desc: "", view: { size: 2, pivot: [0.5, 0.9] }, bones: [{ name: "root", pos: [0, 0.5, 0] }], materials: { base: { kind: "matte", color: "#8aa0c8" } }, groups: { body: { blend: 0.05 } }, shapes: [{ name: "body", bone: "root", group: "body", material: "base", prim: { type: "sphere", r: 0.5 }, pos: [0, 0.5, 0] }], springs: [], ik: [], clips: {} });

// Zoom and pan are kept per stage: an image candidate is about 1000 source px wide and a sprite about 40,
// so one zoom value does not suit both. zoom 0 = fit to the board
export const stageView = (d) => ((d.view.byStage ??= {})[d.stage] ??= { zoom: 0, pan: { x: 0, y: 0 } });

// Image candidates zoom relative to source pixels (1 = 100%); the model view and the sprite boards use screen px per pixel
const ZOOM_STEPS = { image: [0.25, 0.33, 0.5, 0.67, 1, 1.5, 2, 3, 4, 6, 8], other: [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24] };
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
	renderAll();
}
export function showZoom(d) {
	const z = $(".zoom-val");
	if (!z) return;
	const zoom = stageView(d).zoom;
	z.textContent = zoom ? `${Math.round(zoom * 100)}%` : `${t("Fit")} ${Math.round((d._fit ?? 1) * 100)}%`;
}

// Draw once the board size is known
export function layoutStage(d) {
	const stage = $("#stage");
	if (!stage) return;
	const box = $("#stage-inner");
	const r = stage.getBoundingClientRect();
	$(".anim-bar", stage)?.remove();
	if (d.stage === "sheet") animStage(d, box, r);
	else if (d.stage === "image") imageStage(d, box, r);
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
// The mark tool toggles on and off. With it off, clicking the canvas does nothing
export function toggleTool(k) {
	S.tool = S.tool === k ? null : k;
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
	// With the game-light preview on, the frame is the unshaded color lit by the normal map
	const sh = shownSheet(d, v);
	const m = sh.meta;
	const draw = () => {
		const tag = tagFor(m, d.view.anim, dir);
		const n = tag ? tag.to - tag.from + 1 : 1;
		paintFrame(cv, sh, tag ? tag.from + (((d.view.frame % n) + n) % n) : 0, scale, gameLight(d));
	};
	draw();
	drawers.push({ tick: draw });
	const len = animLen(v.src, d.view.anim);
	const wrap = h(
		"div",
		{ className: "sprite-wrap", title: t("One frame: {w}×{h}px", { w: m.w, h: m.h }), style: `width:${m.w * scale}px;height:${m.h * scale}px` },
		cv,
		gameLight(d) && sh.maps ? lightHandle(d, scale) : null,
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
	const sh = shownSheet(d, v);
	const tag = tagFor(sh.meta, d.view.anim, d.view.dir) ?? sh.meta.tags.find((x) => x.name.startsWith(`${d.view.anim}_`));
	const len = animLen(v.src, d.view.anim);
	const cells = tag
		? Array.from({ length: tag.to - tag.from + 1 }, (_, i) => {
				const cv = h("canvas", {});
				paintFrame(cv, sh, tag.from + i, 1, gameLight(d));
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
		if (d.voxel) return put(box, placeholder(t("Model made by hand"), false));
		const n = d.job?.stage === "image" ? 4 : 0;
		if (!n) return put(box, d.created ? placeholder(t("No image candidates yet."), false) : null);
		return put(box, h("div", { className: "cand-skeletons" }, ...Array.from({ length: 4 }, (_, i) => h("div", { className: "skeleton" }, h("span", {}, t("Candidate {n}", { n: i + 1 }))))));
	}
	const sel = d.candSel ?? d.concept ?? d.cands[0];
	const url = ASSETS.get(candKey(sel, d)).url;
	// The pixel example beside the picture, at a whole-number zoom about half the stage's height
	const spriteH = d.height || 32;
	const px = pixelExample(url, spriteH, d.palette?.colors ?? []);
	const pxZoom = Math.max(1, Math.floor(Math.min(256, (r.height - 48) / 2) / spriteH));
	const pxSize = spriteH * pxZoom;
	const fitSize = Math.min(r.width - 64 - pxSize - 24, r.height - 48);
	const nat = NATURAL.get(url);
	d._fit = nat ? Math.max(1, fitSize) / Math.max(nat.w, nat.h) : 1;
	const zoom = stageView(d).zoom;
	const scale = zoom || d._fit;
	const frameSize = nat ? `width:${nat.w * scale}px;height:${nat.h * scale}px` : `width:${fitSize}px;height:${fitSize}px`;
	const imgEl = h("img", { src: url, alt: t("Candidate {n}", { n: sel + 1 }), draggable: "false", style: `width:100%;height:100%;object-fit:contain${scale > 1 ? ";image-rendering:pixelated" : ""}` });
	// The source size is needed to show zoom as % (once)
	if (!nat) imgEl.addEventListener("load", () => (NATURAL.set(url, { w: imgEl.naturalWidth, h: imgEl.naturalHeight }), renderAll()), { once: true });
	const frame = h(
		"div",
		{ className: "concept", style: frameSize },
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
	const example = h(
		"figure",
		{ className: "pixel-example", title: t("Reduced from the picture by fixed rules. The sprite itself is drawn from the 3D model.") },
		px ? h("img", { src: px, alt: t("Pixel example"), draggable: "false", style: `width:${pxSize}px;height:${pxSize}px` }) : h("div", { className: "pixel-example-empty", style: `width:${pxSize}px;height:${pxSize}px` }),
		h("figcaption", {}, t("Pixel example · {h}px", { h: spriteH })),
	);
	if (!d.voxel && !d.job) {
		example.append(h("label", { style: "cursor:pointer;white-space:normal;max-width:220px" },
			h("input", { type: "checkbox", checked: d.makeGuide, onchange: e => {
				d.makeGuide = e.target.checked;
				touch(d);
			} }), t("Generate model views (one extra image)")));
	}
	const guide = d.modelGuide?.source === candKey(sel, d) && ASSETS.get(d.modelGuide.key);
	if (guide) example.append(h("img", { src: guide.url, alt: t("Model views"), style: "max-width:180px;max-height:112px;object-fit:contain" }));
	put(box, h("div", { className: "concept-row" }, frame, example));
}
// A rule-based pixel version of a picture at the sprite height and palette (pixelate.js), as a data URL. Made once
// per picture, height and palette; null until it is ready (the stage is drawn again then)
const PIXEL_EXAMPLES = new Map();
function pixelExample(url, height, colors) {
	const key = `${height}|${colors.join()}|${url}`;
	if (PIXEL_EXAMPLES.has(key)) return PIXEL_EXAMPLES.get(key);
	PIXEL_EXAMPLES.set(key, null);
	if (PIXEL_EXAMPLES.size > 48) PIXEL_EXAMPLES.delete(PIXEL_EXAMPLES.keys().next().value);
	const im = new Image();
	im.onload = () => {
		// Pictures are read at most 512 px on a side: enough for any sprite height, and quick
		const k = Math.min(1, 512 / Math.max(im.naturalWidth, im.naturalHeight));
		const c = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(im.naturalWidth * k)), height: Math.max(1, Math.round(im.naturalHeight * k)) });
		const g = c.getContext("2d", { willReadFrequently: true });
		g.drawImage(im, 0, 0, c.width, c.height);
		const s = pixelate(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { height, colors });
		if (!s) return;
		const o = Object.assign(document.createElement("canvas"), { width: s.w, height: s.h });
		o.getContext("2d").putImageData(new ImageData(s.data, s.w, s.h), 0, 0);
		PIXEL_EXAMPLES.set(key, o.toDataURL("image/png"));
		renderAll();
	};
	im.src = url;
	return null;
}

// Canvas input: wheel (with Ctrl · Cmd · Alt) = zoom at cursor; middle button · Space + drag · hand tool = pan; zoom tool = click to zoom (Alt zooms out)
const STAGE_UI = ".anim-bar, .eng-bar, .view-hud";
let wheelAcc = 0;
export function bindStage(d, stage) {
	stage.onwheel = (e) => {
		if (e.target.closest(STAGE_UI)) return;
		e.preventDefault();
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
	const tab = (k, label, extra) =>
		h("button", { type: "button", role: "tab", id: `side-tab-${k}`, className: "side-tab", "aria-selected": String(S.sideTab === k), "aria-controls": `side-panel-${k}`, onclick: () => ((S.sideTab = k), renderAll()) }, label, extra);
	return h(
		"div",
		{ className: "side-tabs", role: "tablist", "aria-label": t("Right panel") },
		tab("agent", t("Settings"), d.job ? h("i", { className: "tab-busy", "aria-label": t("Working") }) : null),
		tab("ver", t("History")),
	);
}

// ---------- Left: the project's asset tree ----------
export function toggleExplorer() {
	S.explorer = !S.explorer;
	localStorage.setItem("zoetropixel-tree", S.explorer ? "shown" : "hidden");
	renderAll();
}
export function explorer() {
	const q = S.expQuery.trim().toLowerCase();
	const assets = (S.project?.assets ?? []).filter((x) => !q || x.rel.toLowerCase().includes(q) || (x.card?.brief ?? "").toLowerCase().includes(q));
	// Assets grouped by the folder they are in (the project folder itself first)
	const dirs = new Map();
	for (const x of assets) {
		const dir = x.rel.includes("/") ? x.rel.slice(0, x.rel.lastIndexOf("/")) : "";
		if (!dirs.has(dir)) dirs.set(dir, []);
		dirs.get(dir).push(x);
	}
	// folders that keep no asset yet are listed too (not while searching)
	if (!q) for (const f of S.project?.folders ?? []) if (!dirs.has(f)) dirs.set(f, []);
	// by folder name, step by step, so a folder's own folders follow it ("deco", "deco/tree", "deco-old")
	const byPath = (a, b) => {
		const x = a.split("/"), y = b.split("/");
		for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i].localeCompare(y[i]);
		return x.length - y.length;
	};
	const order = [...dirs.keys()].sort(byPath);
	const fresh = S.docs.filter((d) => !d.path && (!q || fileName(d).toLowerCase().includes(q)));
	const search = h("input", { id: "exp-search", type: "text", placeholder: t("Search assets"), value: S.expQuery, spellcheck: "false", "aria-label": t("Search assets"), oninput: (e) => ((S.expQuery = e.target.value), renderAll()), onkeydown: (e) => e.key === "Escape" && ((S.expQuery = ""), renderAll()) });
	const row = (x, depth) => {
		const d = S.docs.find((o) => o.rel === x.rel);
		return h(
			"li",
			{ className: "tree-item", "data-drop-dir": x.rel.includes("/") ? x.rel.slice(0, x.rel.lastIndexOf("/")) : "", ...dragItem(x.rel, x.name) },
			treeRow({ name: x.name, title: [x.rel, x.card?.brief].filter(Boolean).join("\n"), depth, doc: d, model: x.card?.model, versions: x.card?.versions, backup: !d && !!backupOf(x.rel), onclick: () => openAsset(x.rel) }),
			h("button", { type: "button", className: "icon tree-del", title: t("Move to Trash"), "aria-label": t("Move {file} to Trash", { file: x.rel }), onclick: () => trashAsset(x.rel) }, icon("trash", 12)),
		);
	};
	return h(
		"aside",
		{ className: "explorer", "aria-label": t("Assets") },
		splitter("exp"),
		h(
			"header",
			{},
			h("h2", { title: S.project?.dir ?? "" }, projectName() || t("Assets")),
			h("span", { className: "grow" }),
			h("button", { type: "button", className: "icon small", title: `${t("New asset")} (${MOD}N)`, "aria-label": t("New asset"), onclick: () => askNewAsset() }, icon("plus", 14)),
			h("button", { type: "button", className: "icon small", title: `${t("Open project folder")} (${MOD}O)`, "aria-label": t("Open project folder"), onclick: () => pickProjectFolder() }, icon("open", 14)),
		),
		h("div", { className: "exp-search" }, icon("zoom", 12), search),
		h(
			"ul",
			{ className: "tree", id: "left-body", role: "tree", "data-drop-dir": "" },
			h("li", { className: "tree-item" }, h("button", { type: "button", className: `tree-row${S.active == null ? " on" : ""}`, "aria-current": S.active == null ? "page" : null, onclick: showOverview }, icon("grid", 13), h("span", { className: "tree-name" }, t("Overview")), h("span", { className: "count" }, String(S.project?.assets.length ?? 0)))),
			...fresh.map((d) => h("li", { className: "tree-item" }, treeRow({ name: fileName(d), title: t("Not saved yet"), depth: 0, doc: d, onclick: () => activate(d.id) }))),
			// assets never saved that a backup holds (the app ended before they were saved)
			...(S.backups ?? []).filter((b) => !b.meta.rel && (!q || (b.meta.name ?? "").toLowerCase().includes(q))).map((b) => h("li", { className: "tree-item" }, treeRow({ name: b.meta.name, title: t("Not saved yet"), depth: 0, backup: true, onclick: () => restoreUnsaved(b) }))),
			...order.flatMap((dir) => {
				const list = dirs.get(dir);
				if (!dir) return list.map((x) => row(x, 0));
				// a folder inside another is listed under it, one step in, and hidden while a folder above it is closed
				const names = dir.split("/");
				if (!q && names.slice(0, -1).some((_, i) => S.expClosed.has(names.slice(0, i + 1).join("/")))) return [];
				const depth = q ? 0 : names.length - 1;
				const closed = S.expClosed.has(dir) && !q;
				return [
					h("li", { className: "tree-item", "data-drop-dir": dir, ...dragItem(dir, dir) }, h("button", { type: "button", className: "tree-row tree-dir", style: `padding-left:${8 + depth * 14}px`, "aria-expanded": String(!closed), title: dir, onclick: () => (closed ? S.expClosed.delete(dir) : S.expClosed.add(dir), renderAll()) }, icon(closed ? "right" : "down", 11), icon("folder", 13), h("span", { className: "tree-name" }, q ? dir : names.at(-1)), h("span", { className: "count" }, String(list.length)))),
					...(closed ? [] : list.map((x) => row(x, depth + 1))),
				];
			}),
			!assets.length && !fresh.length ? h("li", { className: "muted small exp-empty" }, q ? t('No assets match "{q}".', { q: S.expQuery }) : t("This project has no assets yet.")) : null,
		),
	);
}
function treeRow({ name, title, depth, doc: d, model, versions, backup = false, onclick }) {
	const active = !!d && d.id === S.active;
	const mark = d?.job ? h("i", { className: "tab-busy", title: t("Agent working") }) : d?.dirty ? h("i", { className: "exp-dirty", title: t("Unsaved changes") }) : backup ? h("i", { className: "exp-backup", title: t("Backup of unsaved changes") }) : null;
	const kind = (d ? d.versions.length : versions) ? "film" : (d ? d.voxel : model) ? "box" : "file";
	return h("button", { type: "button", className: `tree-row${active ? " on" : ""}${d ? " open" : ""}`, style: `padding-left:${8 + depth * 14}px`, title, "aria-current": active ? "true" : null, onclick }, icon(kind, 13), h("span", { className: "tree-name" }, name), mark);
}
// No project folder is open: open one (or one of the recent ones)
function welcome() {
	return h(
		"div",
		{ className: "welcome" },
		h(
			"div",
			{ className: "welcome-box" },
			h("h2", {}, t("Open the sprite folder of a game project")),
			h("p", { className: "muted" }, t("A folder is a project. Assets are made inside it, follow its palette, size and view angle, and are exported to the game.")),
			h("button", { type: "button", className: "primary", onclick: pickProjectFolder }, icon("open", 15), t("Open project folder…")),
			recentProjects.length ? h("div", { className: "welcome-recent" }, h("h3", {}, t("Recent projects")), ...recentProjects.slice(0, 6).map((p) => h("button", { type: "button", className: "ghost", title: p, onclick: () => openProjectFolder(p) }, icon("folder", 14), h("span", {}, p.split("/").pop()), h("small", { className: "muted mono" }, p)))) : null,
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
		h("div", { className: "talk-head" }, h("b", {}, who), m.stage ? h("span", { className: "talk-stage" }, t(STAGE_LABEL[m.stage] ?? m.stage)) : null, m.marks?.length ? h("span", { className: "talk-stage" }, t("{n} marks", { n: m.marks.length })) : null, h("span", { className: "grow" }), h("time", {}, clock(m.at))),
		h("p", { className: "selectable" }, plain(m.text)),
	);
}
export function versionsPanel(d) {
	const viewing = d.viewing ?? d.current;
	const spent = d.thread.reduce((s, m) => s + (m.cost ?? 0), 0);
	const items = [...d.versions.map((v) => ({ at: v.at, v })), ...d.thread.filter(isTalk).map((m) => ({ at: m.at, m }))].sort((a, b) => b.at - a.at);
	return h(
		"section",
		{ className: "panel versions", role: "tabpanel", id: "side-panel-ver", "aria-labelledby": "side-tab-ver", hidden: S.sideTab !== "ver" },
		h("div", { className: "ver-head muted small" }, h("span", {}, t("Versions: {n}", { n: d.versions.length })), h("span", { className: "grow" }), spent ? h("span", { className: "mono", title: t("Usage spent on this file") }, `$${spent.toFixed(2)}`) : null),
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
								{ type: "button", className: "ver-main", "aria-current": v.n === viewing ? "true" : null, onclick: () => ((d.viewing = v.n === d.current ? null : v.n), (d.stage = "sheet"), renderAll()), ondblclick: () => editVersionName(d, v.n) },
								h("div", { className: "ver-thumb" }, thumbCanvas(v.src, 34)),
								h("div", { className: "ver-meta" }, h("b", {}, `v${v.n}`, v.n === d.current ? h("em", {}, t("Current")) : null), h("span", { title: verLabel(v) }, verLabel(v)), h("small", { title: v.name ? v.note : null }, v.name ? `${clock(v.at)} · ${v.note}` : clock(v.at))),
							),
							h(
								"div",
								{ className: "ver-actions" },
								// A version made with an earlier 3D method has no asset to go back to: it can be viewed, not set as current
								v.n !== d.current && hasSnapshot(d, v.n) ? h("button", { type: "button", className: "small ghost ver-restore", title: t("Set v{n} as the current version", { n: v.n }), onclick: () => restore(d, v.n) }, icon("undo", 13), t("Undo")) : null,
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
// Version n again as the project's current state: its asset and its sheet settings.
// A version made with an earlier 3D method has no record in Rust: it is only shown
export function restore(d, n) {
	if (!hasSnapshot(d, n)) {
		d.viewing = n === d.current ? null : n;
		d.stage = "sheet";
		return renderAll();
	}
	if (d.job) return toast(t("Versions cannot be restored while a job is running."));
	// One restore at a time, and no job starts until it is done (realJob checks d.restoring): its settings land after
	// the await and would otherwise change a job's settings halfway or race a second restore
	if (d.restoring) return;
	d.restoring = true;
	return engineRestore(d, n).finally(() => (d.restoring = false)).then(
		() => {
			d.current = n;
			d.viewing = null;
			say(d, { who: "user", text: t("Restore version v{n}.", { n }), version: n, auto: true });
			touch(d);
			renderAll();
			toast(t("Set v{n} as the current version. The next feedback continues from v{n}.", { n }));
		},
		(err) => toast(t("Could not restore v{n}: {err}", { n, err: err.message ?? err })),
	);
}

// The chat is drawn with assistant-ui (React): built from chat-src/ into chat/chat.js
