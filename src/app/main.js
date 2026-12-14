// Sprite-making app — starts with a chat; you work through tool panels the agent opens in it. A project is a folder; each asset is a folder in it, written as it changes.
// This file: dialogs · menus · toasts · keys · playback · startup
import "./log.js";
import "./app.css";
import { startMcp } from "./mcp.js";
import { IS_MAC } from "./native-menu.js";
// macOS: menus use the system menu bar and window buttons are the system ones (top left)
if (IS_MAC) document.documentElement.classList.add("mac");
import { checkInstalled } from "./agent.js";
import { mount as mountChat, mountInspector } from "../chat/mount";
import * as io from "./io.js";
import { fromGrid, sheetSize } from "./sheet.js";
import { pickFrames, toPix, toSpriteFrames, stripRGBA, sheetJson, toGif } from "./exporters.js";
import { $, ASSETS, DIRS, EXT, ENGINE_KEY, GAME_DIR_KEY, MOD, S, STAGES, doc, frameIndex, frameMs, h, img, kbd, put, sheetOf, tagFor } from "./state.js";
import { LAST_PROJECT_KEY, curVer, dropProject, pristine, fileName, newDoc, openProjectFolder, pickProjectFolder, recentProjects, refreshAssets, saveAll, saveDoc, touch } from "./files.js";
import { exportDirs, promptAction, realBuild, runPromptAction, say, stopJob } from "./flow.js";
import { gameLight } from "./render-panel.js";
import { info } from "./log.js";
import { listen } from "@tauri-apps/api/event";
import { closeNode, initBoardDrop } from "./graph.js";
import { SIZES, drawers, fitView, layoutStage, renderAll, renderApp, setSize, setStage, sizeOf, step, toggleExplorer, toggleTool, zoomBy } from "./view.js";
import { openStudio, studioKeydown, studioMenus, studioDirty, studioSaveAll } from "./studio.js";
import { chatEl, chatHost, inspEl } from "./host.js";
import { LANGS, lang, onLang, setLang, t } from "../i18n/i18n.js";
// ---------- Dialogs ----------
export let dialogClose = null;
export function dialog({ title, sub, body = [], buttons, wide = false, onEnter }) {
	return new Promise((resolve) => {
		const prev = document.activeElement;
		const done = (v) => {
			if (S.dialog?.done === done) S.dialog = null;
			put($("#layer"));
			$("#window").inert = false;
			dialogClose = null;
			removeEventListener("keydown", key, true);
			prev?.focus?.();
			resolve(v);
		};
		const key = (e) => {
			if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), done(null));
			if (e.key === "Enter" && !e.shiftKey && e.target.tagName !== "TEXTAREA" && onEnter !== false) {
				const p = buttons.find((b) => b.primary);
				if (p && !p.disabled?.()) (e.preventDefault(), done(p.value));
			}
		};
		dialogClose = done;
		// Open dialog for the MCP dialog tool: a connected agent reads it and presses a button by its label
		S.dialog = { title, sub: sub ?? "", buttons, done };
		addEventListener("keydown", key, true);
		const btns = buttons.map((b) => {
			const el = h("button", { type: "button", className: `${b.primary ? "primary" : ""}${b.danger ? " danger" : ""}${b.left ? " left" : ""}`, onclick: () => done(b.value) }, b.label);
			if (b.disabled) {
				const upd = () => (el.disabled = b.disabled());
				upd();
				$("#layer").addEventListener("input", upd);
				$("#layer").addEventListener("change", upd);
			}
			return el;
		});
		put($("#layer"), h("div", { className: "scrim", onclick: (e) => e.target === e.currentTarget && done(null) }, h("div", { className: `dialog${wide ? " wide" : ""}`, role: "dialog", "aria-modal": "true", "aria-labelledby": "dlg-title" }, h("h2", { id: "dlg-title" }, title), sub ? h("p", { className: "sub" }, sub) : null, h("div", { className: "dlg-body" }, ...body), h("div", { className: "dlg-buttons" }, ...btns))));
		$("#window").inert = true;
		($("#layer [autofocus]") ?? $("#layer .dialog button.primary") ?? $("#layer .dialog button"))?.focus();
	});
}
export const confirmBox = (title, sub, ok, danger = false) => dialog({ title, sub, buttons: [{ label: t("Cancel"), value: false }, { label: ok, value: true, primary: true, danger }] });

// Save: assets are written shortly after every change; this writes the asset now
export const save = (d) => (closeMenu(), d ? saveDoc(d, { force: true }).catch(() => false) : Promise.resolve(false));
// Suggested export names: file name · version · version name · single anim. Godot convention is snake_case file names, so lowercase
const fileSafe = (s, engine) => {
	const x = s.trim().replace(/[\\/:*?"<>|.]+/g, "").replace(/\s+/g, "_");
	return engine === "godot" ? x.toLowerCase().replace(/-+/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "") : x;
};
export function exportNames(d, e) {
	const base = d.name;
	const v = d.versions.find((x) => x.n === e.ver);
	const list = [base, `${base}_v${e.ver}`];
	if (v?.name) list.push(`${base}_${v.name}`);
	if (d.anims.length && e.anims.length === 1) list.push(`${base}_${e.anims[0]}`);
	return [...new Set(list.map((x) => fileSafe(x, e.engine)).filter(Boolean))];
}

// Export: opens the export panel in the chat. The game folder is remembered by the app
export async function pickGameDir(d) {
	const dir = await io.pickFolder(d.ex?.dir ?? localStorage.getItem(GAME_DIR_KEY), t("Game folder to export to"));
	if (!dir) return null;
	localStorage.setItem(GAME_DIR_KEY, dir);
	if (d.ex) (d.ex.dir = dir), checkExport(d);
	renderAll();
	return dir;
}
// Export files: generic (pix · png + json · gif) or Godot 4 (png + SpriteFrames .tres). Unshaded color and normal maps only for png-based formats
const mapsOn = (e) => e.engine === "godot" || e.fmt === "png";
export function exportFiles(e) {
	const b = `${e.dir}/${e.name.trim()}`;
	const extra = mapsOn(e) ? [...(e.albedo ? [`${b}_albedo.png`] : []), ...(e.normal ? [`${b}_n.png`] : [])] : [];
	if (e.engine === "godot") return [`${b}.png`, ...extra, `${b}.tres`];
	return [`${b}${EXT[e.fmt]}`, ...(e.fmt === "png" ? [`${b}.json`] : []), ...extra];
}
export async function checkExport(d) {
	const e = d.ex;
	if (!e || e.done) return;
	if (!e.dir || !e.name.trim()) return void (e.exists = false);
	const key = exportFiles(e).join("|");
	const found = (await Promise.all(exportFiles(e).map((p) => io.exists(p)))).some(Boolean);
	if (d.ex === e && exportFiles(e).join("|") === key && e.exists !== found) (e.exists = found), renderAll();
}
export function openExport(d) {
	closeMenu();
	if (!d) return;
	if (!d.versions.length) return toast(t("There is no version to export."));
	// With the game-light preview on, the export has the unshaded color and the normal map by default
	const live = !!gameLight(d) && !!d.versions.find((v) => v.n === d.current)?.maps;
	d.ex = { engine: localStorage.getItem(ENGINE_KEY) ?? "basic", fmt: live ? "png" : "pix", albedo: live, normal: live, ver: d.current, anims: [...d.anims], name: "", auto: true, dir: localStorage.getItem(GAME_DIR_KEY), exists: false, busy: false, done: null };
	d.ex.name = exportNames(d, d.ex)[0];
	checkExport(d);
	renderAll();
}
export function closeExport(d) {
	if (!d?.ex || d.ex.busy) return;
	d.ex = null;
	renderAll();
}
// Read a version sheet as a pixel array
export function sheetPixels(src) {
	const m = sheetOf(src);
	const im = img(src);
	const cv = Object.assign(document.createElement("canvas"), sheetSize(m));
	const ctx = cv.getContext("2d", { willReadFrequently: true });
	ctx.drawImage(im, 0, 0);
	// Exporters read frames side by side in one row (plain memory, so no size limit)
	return { ...m, rgba: fromGrid(ctx.getImageData(0, 0, cv.width, cv.height).data, m) };
}
export async function pngBytes({ w, h: hh, rgba }) {
	const cv = Object.assign(document.createElement("canvas"), { width: w, height: hh });
	cv.getContext("2d").putImageData(new ImageData(rgba, w, hh), 0, 0);
	const blob = await new Promise((res) => cv.toBlob(res, "image/png"));
	return new Uint8Array(await blob.arrayBuffer());
}
export async function runExport(d) {
	const e = d.ex;
	if (!e || e.done || e.busy || !e.name.trim() || (d.anims.length && !e.anims.length)) return;
	if (!e.dir && !(await pickGameDir(d))) return;
	const v = d.versions.find((x) => x.n === e.ver);
	e.busy = true;
	renderAll();
	try {
		const sheet = sheetPixels(v.src);
		const sel = pickFrames(sheet, d.anims.length ? e.anims : [], exportDirs(d));
		if (!sel.frames.length) throw new Error(t("No frames match the selected animations and directions."));
		const files = exportFiles(e);
		const main = files[0], base = main.replace(/\.[^./]+$/, "");
		const fname = (p) => p.split("/").pop();
		// Unshaded color · normal map: cut the sheets drawn alongside the version with the same frames
		const albFile = files.find((f) => f.endsWith("_albedo.png")), nmFile = files.find((f) => f.endsWith("_n.png"));
		if ((albFile || nmFile) && !v.maps) throw new Error(t("This version has no unshaded color sheet or normal map. A new version renders both."));
		if (albFile) await io.writeBytes(albFile, await pngBytes(stripRGBA(sheetPixels(`${v.src}:alb`), sel, 1)));
		if (nmFile) await io.writeBytes(nmFile, await pngBytes(stripRGBA(sheetPixels(`${v.src}:nm`), sel, 1)));
		if (e.engine === "godot") {
			await io.writeBytes(main, await pngBytes(stripRGBA(sheet, sel, 1)));
			// When lighting with a normal map, use unshaded color instead of baked shading as the base (if enabled)
			await io.writeText(`${base}.tres`, toSpriteFrames(sheet, sel, { image: fname(nmFile && albFile ? albFile : main), normal: nmFile ? fname(nmFile) : null }));
		} else {
			if (e.fmt === "pix") await io.writeText(main, toPix(sheet, sel));
			if (e.fmt === "png") {
				await io.writeBytes(main, await pngBytes(stripRGBA(sheet, sel, 1)));
				await io.writeText(`${base}.json`, sheetJson(sheet, sel, fname(main), { albedo: albFile && fname(albFile), normal: nmFile && fname(nmFile) }));
			}
			// GIF is for viewing, so scale it 4x
			if (e.fmt === "gif") await io.writeBytes(main, toGif(sheet, sel, 4));
		}
		e.done = main;
		say(d, { who: "system", text: t("Exported: {files} (v{ver})", { files: `${main}${files.length > 1 ? ` · ${files.slice(1).map(fname).join(" · ")}` : ""}`, ver: e.ver }) });
		touch(d);
	} catch (err) {
		say(d, { who: "system", text: t("Could not export: {err}", { err: err.message ?? err }), error: true });
	} finally {
		e.busy = false;
		renderAll();
	}
}

// Close · quit
export async function closeDoc(d) {
	closeMenu();
	if (!d || d.blank) return;
	if (d.job) {
		const ok = await confirmBox(t("Close file with a running task"), t("The agent is working on {file}. Closing it stops the task.", { file: fileName(d) }), t("Stop and close"), true);
		if (!ok) return;
		stopJob(d);
	}
	// Whatever was made is written to the asset's folder before the tab goes
	if (!pristine(d) && !(await save(d)) && d.dirty) {
		const ok = await confirmBox(t("{file} could not be saved", { file: fileName(d) }), S.project ? t("Closing the tab loses the changes that were not written.") : t("No project folder is open, so this asset has nowhere to be saved."), t("Close without saving"), true);
		if (!ok) return;
	}
	const i = S.docs.indexOf(d);
	S.docs.splice(i, 1);
	dropProject(d);
	if (S.active === d.id) S.active = (S.docs[i] ?? S.docs[i - 1])?.id ?? null;
	renderAll();
}
export async function quit() {
	closeMenu();
	S.closingAll = true;
	// The hidden blank file has nothing to save, and closeDoc skips it, so leaving it in would read as "cancelled"
	for (const d of S.docs.filter((x) => !x.blank)) {
		S.active = d.id;
		// A redraw error (e.g. a broken image) must not leave the app unable to quit
		try {
			renderAll();
		} catch (err) {
			console.error("Redraw failed while quitting", err);
		}
		const before = S.docs.length;
		await closeDoc(d);
		if (S.docs.length === before) {
			S.closingAll = false; // cancelled
			return renderAll();
		}
	}
	S.closingAll = false;
	// Engine assets edited in the studio and not saved yet
	// a value still being typed in a studio field is committed before the check
	if (S.studio) document.activeElement?.blur?.();
	const unsaved = studioDirty();
	if (unsaved.length) {
		const v = await dialog({ title: t("Save changes to {n} engine assets?", { n: unsaved.length }), sub: unsaved.map((a) => a.doc.name).join(", "), buttons: [{ label: t("Don't save"), value: "drop", danger: true, left: true }, { label: t("Cancel"), value: null }, { label: t("Save all"), value: "save", primary: true }] });
		if (!v) return renderAll();
		if (v === "save" && !(await studioSaveAll())) return renderAll();
	}
	S.quit = true;
	await io.win.destroy();
}

// ---------- Menus ----------
export function MENUS() {
	return S.studio ? studioMenus(boardMenus()) : boardMenus();
}
function boardMenus() {
	const d = doc();
	return [
		{ name: t("File"), items: [[t("New asset"), `${MOD}N`, newDoc, !S.project], [t("Open project folder…"), `${MOD}O`, pickProjectFolder], ...(recentProjects.filter((p) => p !== S.project?.dir).length ? [["-"], ...recentProjects.filter((p) => p !== S.project?.dir).slice(0, 4).map((p) => [t("Recent: {file}", { file: p.split("/").pop() }), "", () => openProjectFolder(p)])] : []), ["-"], [t("Save now"), `${MOD}S`, () => save(d), !d || d.blank || !S.project], [t("Export"), `${MOD}E`, () => openExport(d), !d?.versions.length], ["-"], [t("Close"), `${MOD}W`, () => closeDoc(d), !d || d.blank], [t("Quit"), `${MOD}Q`, quit]] },
		{ name: t("Edit"), edit: true, items: [[t("Clear all marks"), "", () => d && ((d.marks = []), renderAll()), !d?.marks.length], [t("Stop agent task"), "", () => stopJob(d), !d?.job]] },
		{ name: t("View"), items: [[t("Engine studio"), "", openStudio], ["-"], [S.explorer ? t("Hide file explorer") : t("Show file explorer"), `${MOD}B`, toggleExplorer, !d], ["-"], [t("2D image"), "1", () => setStage(d, "image"), !d], [t("3D model"), "2", () => setStage(d, "voxel"), !d], [t("2D animation"), "3", () => setStage(d, "anim"), !d], ["-"], [t("Zoom"), `${MOD}+`, () => zoomBy(d, 1), !d], [t("Zoom out"), `${MOD}−`, () => zoomBy(d, -1), !d], [t("Fit to screen"), `${MOD}0`, () => fitView(d), !d], ["-"], [t("Show all 8 directions"), "G", () => d && ((d.view.all = !d.view.all), renderAll()), !d], [t("Compare with previous version"), "C", () => d && ((d.view.compare = !d.view.compare), renderAll()), !d]] },
		// Language names are always written in their own language
		{ name: t("Settings"), items: Object.entries(LANGS).map(([k, n]) => [`${k === lang ? "✓ " : "　"}${n}`, "", () => setLang(k)]) },
		{ name: t("Help"), items: [[t("Keyboard shortcuts"), "?", showKeys], ["-"], [t("Open log folder"), "", () => io.openLogDir().catch((err) => toast(t("Could not open the log folder: {err}", { err })))]] },
	];
}
export function openMenu(m, btn) {
	if (S.menu === m.name) return closeMenu();
	S.menu = m.name;
	for (const b of document.querySelectorAll(".menu-btn")) b.setAttribute("aria-expanded", String(b === btn));
	const r = btn.getBoundingClientRect();
	const items = m.items.map(([label, key, run, off]) =>
		label === "-" ? h("div", { className: "menu-sep", role: "separator" }) : h("button", { type: "button", role: "menuitem", className: "menu-item", disabled: !!off, onclick: () => (closeMenu(), run?.()) }, h("span", {}, label), key ? h("kbd", {}, key) : null),
	);
	// Buttons at the bottom of the screen (status bar) open upward
	const pos = r.bottom > innerHeight - 160 ? `left:${Math.min(r.left, innerWidth - 220)}px;bottom:${innerHeight - r.top + 4}px` : `left:${r.left}px;top:${r.bottom + 4}px`;
	put($("#layer"), h("div", { className: "menu-catch", onclick: closeMenu }), h("div", { className: "menu", role: "menu", style: pos }, ...items));
	$(".menu .menu-item:not(:disabled)")?.focus();
}
export function closeMenu(redraw = true) {
	if (!S.menu) return;
	S.menu = null;
	if (!dialogClose) put($("#layer"));
	if (redraw) for (const b of document.querySelectorAll(".menu-btn")) b.setAttribute("aria-expanded", "false");
}
export function showKeys() {
	const rows = [[`${MOD}N`, t("New asset")], [`${MOD}O`, t("Open project folder")], [`${MOD}S`, t("Save now")], [`${MOD}E`, t("Export")], [`${MOD}W`, t("Close")], [`${MOD}B`, t("File explorer")], ["1 · 2 · 3", t("Image · 3D model · Animation")], ["Space", t("Play · Pause")], ["← →", t("Previous · Next frame")], ["[ ]", t("Rotate direction")], ["G", t("All 8 directions")], ["C", t("Compare with previous version")], ["M", t("Mark")], [t("Wheel"), t("Zoom at cursor")], [t("Space + drag · middle button"), t("Pan")], [`${MOD}Enter`, t("Send")]];
	dialog({ title: t("Keyboard shortcuts"), body: [h("table", { className: "keys" }, ...rows.map(([k, what]) => h("tr", {}, h("td", {}, kbd(k)), h("td", {}, what))))], buttons: [{ label: t("Close"), value: null, primary: true }] });
}

// ---------- Toasts ----------
export const menuBlocked = () => !!dialogClose;
export function toast(text, action) {
	const el = h("div", { className: "toast" }, h("span", {}, text), action ? h("button", { type: "button", className: "link", onclick: () => (el.remove(), action.run()) }, action.label) : null);
	$("#toasts").append(el);
	setTimeout(() => el.classList.add("out"), 4200);
	setTimeout(() => el.remove(), 4600);
}

// ---------- Keys ----------
addEventListener("keydown", (e) => {
	if (dialogClose) return;
	if (e.key === "Escape" && S.menu) return closeMenu();
	// The studio has its own shortcuts; keys it does not use fall through to the app's
	if (S.studio && studioKeydown(e)) return;
	const d = doc();
	const mod = e.metaKey || e.ctrlKey;
	const k = e.key.toLowerCase();
	// On macOS the system menu shortcuts do the same thing (avoid doing it twice)
	if (IS_MAC && mod && "seonwqb0=+-".includes(k)) return;
	// In the studio the board's own shortcuts (close file, explorer, board zoom) do nothing; quitting still works
	if (S.studio && mod && k !== "q") return;
	if (mod && k === "s") return e.preventDefault(), save(d);
	if (mod && k === "e") return e.preventDefault(), openExport(d);
	if (mod && k === "o") return e.preventDefault(), pickProjectFolder();
	if (mod && k === "n") return e.preventDefault(), S.project && newDoc();
	if (mod && k === "w") return e.preventDefault(), closeDoc(d);
	if (mod && k === "q") return e.preventDefault(), quit();
	if (mod && k === "b" && d) return e.preventDefault(), toggleExplorer();
	// The main button of the board: start from the chosen candidate, or the prompt's plan / draw step
	if (mod && k === "enter" && d && !d.job && !e.target.closest("input, textarea, select, .chat-root")) {
		if (d.phase === "pick" && !d.voxel && d.candSel != null) return e.preventDefault(), realBuild(d, d.candSel);
		if (d.node === "prompt" && promptAction(d)) return e.preventDefault(), runPromptAction(d);
	}
	if (mod && k === "0" && d) return e.preventDefault(), fitView(d);
	if (mod && (k === "=" || k === "+") && d) return e.preventDefault(), zoomBy(d, 1);
	if (mod && k === "-" && d) return e.preventDefault(), zoomBy(d, -1);
	if (mod || e.altKey || !d || S.studio || e.target.closest("input, textarea, select, .chat-root")) return;
	if (k === "escape" && d.focus) return e.preventDefault(), closeNode(d);
	if (k === "1" || k === "2" || k === "3") return setStage(d, STAGES[+k - 1][0]);
	// Space: hold and drag to pan; release without dragging to play/pause
	if (k === " ") return e.preventDefault(), !e.repeat && ((S.space = true), (S.spaceUsed = false), $(".canvas-area")?.classList.add("space"));
	if (k === "arrowleft") return step(d, -1);
	if (k === "arrowright") return step(d, 1);
	if (k === "[" || k === "]") {
		const i = DIRS.indexOf(d.view.dir);
		d.view.dir = DIRS[(i + (k === "]" ? 1 : 7)) % 8];
		d.view.turn = (d.view.turn + (k === "]" ? 1 : 7)) % 8;
		return renderAll();
	}
	if (k === "g") return (d.view.all = !d.view.all), renderAll();
	if (k === "c") return (d.view.compare = !d.view.compare), renderAll();
	if (k === "m") return toggleTool("mark");
	if (k === "?") return showKeys();
});
addEventListener("keyup", (e) => {
	if (e.key !== " " || !S.space) return;
	S.space = false;
	$(".canvas-area")?.classList.remove("space");
	const d = doc();
	if (d && !S.spaceUsed) (d.view.playing = !d.view.playing), renderAll();
});
addEventListener("blur", () => ((S.space = false), $(".canvas-area")?.classList.remove("space")));
// Window: frameless, so title bar buttons control it. Alt+F4 and taskbar close also ask to save, like quit
$("#win-close").addEventListener("click", quit);
$("#win-min").addEventListener("click", () => io.win.minimize());
$("#win-max").addEventListener("click", () => io.win.toggleMaximize());
io.win.onCloseRequested((e) => {
	if (S.quit) return;
	e.preventDefault();
	quit();
});
// Language: update index.html's static text and redraw the whole UI
function staticLabels() {
	document.documentElement.lang = lang;
	document.title = io.APP_NAME;
	$("#window").setAttribute("aria-label", io.APP_NAME);
	$("#menus").setAttribute("aria-label", t("Menu"));
	$("#win-min").setAttribute("aria-label", t("Minimize"));
	$("#win-max").setAttribute("aria-label", t("Maximize"));
	$("#win-close").setAttribute("aria-label", t("Quit"));
}
staticLabels();
onLang(() => (closeMenu(), staticLabels(), renderAll()));
// Install check: at startup and when the window regains focus (picks up installs done outside the app)
const recheck = () => checkInstalled().then((changed) => changed && renderAll());
recheck();
addEventListener("focus", () => (refreshAssets(), recheck()));

// ---------- Playback ----------
export let last = 0;
export let lastSec = 0;
export function loop(t) {
	const d = doc();
	// A version whose sheet image is still being drawn again has nothing to play yet
	const v = d && [curVer(d)].find((x) => x && ASSETS.has(x.src));
	// The frame on screen sets the wait: each animation plays at its own fps, not the sheet's first frame's
	let ms = v ? frameMs(v.src, d.view.anim, d.view.dir, d.view.frame) : 200;
	// A motion that plays once rests on its last frame before the preview starts it again
	const tag = v && tagFor(sheetOf(v.src), d.view.anim, d.view.dir);
	if (tag?.loop === false && frameIndex(v.src, d.view.anim, d.view.dir, d.view.frame) === tag.to) ms = Math.max(ms, 700);
	if (t - last >= ms) {
		last = t;
		if (d?.view.playing && d.stage === "anim") d.view.frame++;
		for (const x of drawers) if (!x.every) x.tick();
		for (const x of drawers) if (x.every === 200) x.tick();
	}
	if (t - lastSec >= 1000) {
		lastSec = t;
		for (const x of drawers) if (x.every === 1000) x.tick();
	}
	requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
addEventListener("resize", () => doc() && renderApp());
// Keep images, links and buttons from being dragged out. Places that use dragging (palette color order) are marked draggable="true"
addEventListener("dragstart", (e) => {
	const el = e.target instanceof Element ? e.target : e.target.parentElement;
	if (!el?.closest('[draggable="true"], input, textarea')) e.preventDefault();
});
addEventListener("contextmenu", (e) => !e.target.closest("input, textarea") && e.preventDefault());
// Work folders (<app data>/work/<id>) pile up: one per file the agent ever ran on, saved or not.
// Keep those of open assets; delete the rest after 30 days untouched. An asset opened later gets its folder back:
// workDir rewrites the tools and restores images from the asset
const WORK_MAX_AGE_DAYS = 30;
async function pruneWork(alsoKeep = []) {
	const keep = [...S.docs.map((d) => d.workId), ...alsoKeep].filter(Boolean);
	try {
		await io.pruneWork(keep, WORK_MAX_AGE_DAYS);
	} catch (err) {
		console.error("Could not clean up work folders", err);
	}
}
// Startup: open the project folder that was open last
(async () => {
	info(`UI started (${navigator.userAgent})`);
	// The app opens where it was left: the engine studio (also on the first run) or the pipeline board
	S.studio = localStorage.getItem("zoetropixel-mode") !== "board";
	renderAll();
	const last = localStorage.getItem(LAST_PROJECT_KEY);
	if (last && (await io.exists(`${last}/zpx.project.json`))) await openProjectFolder(last);
	// A project folder from the command line, the Dock or a second launch: those that came before the page was ready, then each new batch
	const openAsked = async () => {
		for (const p of await io.takeOpens()) await openProjectFolder(p);
	};
	listen("open-files", openAsked);
	openAsked();
	pruneWork();
	initBoardDrop();
	await startMcp();
	renderAll();
})();

// Dev-only test helpers: open a project and an asset without dialogs
if (import.meta.env.DEV)
	window.__studio = {
		engine: () => import("./studio.js"),
		project: (dir) => openProjectFolder(dir),
		open: (rel) => import("./files.js").then((f) => f.openAsset(rel)),
		save: () => saveAll({ force: true }),
	};
for (const k of Object.keys(SIZES)) if (sizeOf(k)) setSize(k, sizeOf(k), false);
mountChat(chatEl, chatHost);
// The request bar grows with its text and answer: refit the canvas to the space left
new ResizeObserver(() => doc() && chatEl.isConnected && layoutStage(doc())).observe(chatEl);
mountInspector(inspEl, chatHost);
