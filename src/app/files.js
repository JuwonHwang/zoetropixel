// Project folder and its assets: opening a folder as the project, opening an asset as a tab, writing an asset to its
// folder when the user saves it (backup.js keeps a copy of the unsaved changes meanwhile). The folder layout is engine/src/folder.rs; an asset folder holds
// pipeline.json (the doc below, the image list and the engine pipeline), the engine asset and plain image files.
import * as io from "./io.js";
import { invoke } from "@tauri-apps/api/core";
import { $, ASSETS, S, addAsset, assetKeys, doc } from "./state.js";
import { adoptVersions, stopJob, bytesToUrl } from "./flow.js";
import { closeProject, deriveModel, editAsset, openProject, sheetAgain, watchProjects } from "./project.js";
import { closeProjectAsset, flushProjectEdits } from "./studio.js";
import { renderAll } from "./view.js";
import { GLIGHT } from "./render-panel.js";
import { closeMenu, confirmBox, dialog, toast } from "./main.js";
import { backupOf, backupSoon, dropBackup, fingerprint, forgetBackups, listBackups, moveBackups } from "./backup.js";
import { t } from "../i18n/i18n.js";

const call = (cmd, args) => invoke(cmd, args).catch((e) => Promise.reject(e instanceof Error ? e : new Error(typeof e === "string" ? e : (e?.message ?? String(e)))));

// The doc fields written to pipeline.json (everything else is state of the open tab)
const DOC_KEEP = ["workId", "autoName", "method", "agentSession", "engineOverride", "candKeys", "candRound", "brief", "setupStep", "style", "palette", "elev", "spriteSet", "height", "dirs", "angles", "anims", "customAnims", "animSuggest", "phase", "suggest", "prompt", "cands", "concept", "why", "voxel", "versions", "current", "thread", "created", "spriteSpec", "shading", "frames", "verSeq", "viewPreset", "sideTurn", "candPal", "candTarget", "refs", "mine", "plan", "src", "loops", "savedAt"];
export const docOf = (d) => Object.fromEntries(DOC_KEEP.map((k) => [k, d[k]]));

// ---------- Project ----------
export const LAST_PROJECT_KEY = "zoetropixel-project";
export const RECENT_KEY = "zoetropixel-recent-projects";
export const recentProjects = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]").map(io.normPath);
function pushRecent(dir) {
	const i = recentProjects.indexOf(dir);
	if (i >= 0) recentProjects.splice(i, 1);
	recentProjects.unshift(dir);
	recentProjects.length = Math.min(recentProjects.length, 8);
	localStorage.setItem(RECENT_KEY, JSON.stringify(recentProjects));
}
// S.project: { dir, data (zpx.project.json), assets: [{ rel, name, modified, card }], folders: [rel] } or null. card:
// what the overview shows of an asset that is not open (engine/src/folder.rs Card); folders: the folders that keep
// assets (monster/, deco/), empty ones too
export async function openProjectFolder(dir) {
	dir = io.normPath(dir);
	closeMenu();
	if (S.project?.dir === dir) return await refreshAssets(), true;
	let x;
	try {
		x = await call("project_folder_open", { dir });
	} catch (err) {
		toast(t("Could not open the project: {err}", { err: err.message }));
		return false;
	}
	// The assets of the project that was open are written and closed first
	if (S.project && !(await closeAll())) return false;
	S.project = { dir, data: x.project, assets: x.assets, folders: x.folders ?? [] };
	await listBackups();
	localStorage.setItem(LAST_PROJECT_KEY, dir);
	pushRecent(dir);
	renderAll();
	return true;
}
export async function pickProjectFolder() {
	closeMenu();
	const dir = await io.pickFolder(S.project?.dir ?? recentProjects[0] ?? null, t("Open a project folder"));
	if (dir) await openProjectFolder(dir);
}
export const projectName = () => S.project?.data?.name ?? "";
// A refresh asked for while a listing runs lists again after it: that listing may have read the folder before the change
let listing = null, again = false;
export function refreshAssets() {
	if (!S.project) return Promise.resolve();
	if (listing) return (again = true), listing;
	const dir = S.project.dir;
	listing = call("project_folder_list", { dir })
		.then((x) => S.project?.dir === dir && ((S.project.assets = x.assets), (S.project.folders = x.folders), renderAll()))
		.catch((err) => console.warn("Could not list the assets", err))
		.finally(() => {
			listing = null;
			if (again) (again = false), refreshAssets();
		});
	return listing;
}
const absDir = (rel) => `${S.project.dir}/${rel}`;

// ---------- Images ----------
// Image key → file in the asset folder. Sheets go with their version; everything else (references, candidates,
// own images) to refs/
const SHEET = /:v(\d+)(:alb|:nm|:fx|:fxb)?$/;
const LAYER_FILE = { ":alb": ".albedo", ":nm": ".normal", ":fx": ".fx", ":fxb": ".fx-back" };
export function imageFile(key, url) {
	const m = SHEET.exec(key);
	if (m) return `versions/v${m[1]}/sheet${LAYER_FILE[m[2]] ?? ""}.png`;
	const ext = /^data:image\/(jpeg|webp|gif)/.exec(url ?? "")?.[1]?.replace("jpeg", "jpg") ?? "png";
	// keys start with the asset's work id ("<work id>:<name>"); the folder already says whose they are
	return `refs/${key.split(":").pop().replace(/[^A-Za-z0-9_-]+/g, "_") || "image"}.${ext}`;
}
export function urlBytes(url) {
	const b = atob(url.slice(url.indexOf(",") + 1));
	const out = new Uint8Array(b.length);
	for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
	return out;
}
const MIME = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
// An image's entry in the image list of pipeline.json. The albedo, normal and FX layer sheets have the layout of the
// color sheet: their meta is not repeated
const LAYER = /:(alb|nm|fx|fxb)$/;
export function imageEntry(key, file) {
	const a = ASSETS.get(key);
	const base = LAYER.test(key) ? ASSETS.get(key.replace(LAYER, ""))?.meta : null;
	const same = !!base && (base === a?.meta || JSON.stringify(base) === JSON.stringify(a?.meta));
	return { file, ...(a?.meta && !same ? { meta: a.meta } : {}) };
}

// ---------- Assets ----------
// Directions are a list of angles (degrees, 0 = front (down), clockwise on screen — 45 = lower left)
export const evenAngles = (n, offset = 0) => Array.from({ length: n }, (_, i) => +(((offset + (360 / n) * i) % 360)).toFixed(1));
export let docSeq = 0;
let untitled = 0;
export function newDocState(base) {
	if (!base.angles) base.angles = evenAngles(base.dirs ?? 8, 0);
	base.elev ??= 30;
	return {
		id: ++docSeq, dirty: 0, savedAt: null, marks: [], draft: "", target: null, job: null, follow: true, node: null, focus: null, viewing: null, candSel: null, ex: null, created: false, refs: [], mine: [], plan: null, src: {},
		stage: base.versions?.length ? "sheet" : base.voxel ? "model" : "image",
		view: { anim: "idle", dir: "s", frame: 0, playing: true, compare: false, all: false, byStage: {}, bg: "check", turn: 0, glight: { ...GLIGHT } },
		...base,
	};
}
// Opens the asset at `rel` (path from the project folder) as a tab
export async function openAsset(rel) {
	closeMenu();
	if (!S.project) return null;
	const path = io.normPath(absDir(rel));
	const open = S.docs.find((d) => d.path === path);
	if (open) return activate(open.id), open;
	// a backup of changes that were not saved (the app ended before they were): restored, discarded or kept for later
	const b = backupOf(rel);
	const choice = b ? await askRestore(b, rel.split("/").pop(), path) : null;
	if (choice === "drop") await forgetBackups(rel);
	let x;
	try {
		x = choice === "restore" ? await call("asset_restore", { from: b.dir, dir: path }) : await call("asset_open", { dir: path });
	} catch (err) {
		toast(t("Could not open: {err}", { err: err.message }));
		return null;
	}
	if (S.docs.some((o) => o.path === path)) return activate(S.docs.find((o) => o.path === path).id);
	const d = await loadDoc(x, choice === "restore" ? b.dir : path, { path, rel, name: rel.split("/").pop() });
	if (choice === "restore") restored(d, b), await forgetBackups(rel, null, b);
	else d._base = await fingerprint(path);
	S.docs.push(d);
	activate(d.id);
	return d;
}
// Restore a backup of rel, open the saved asset (keeping the backup), or discard the backup
async function askRestore(b, name, path) {
	const now = await fingerprint(path);
	const changed = !!b.meta.base && now !== b.meta.base;
	const when = new Date(b.meta.at).toLocaleString();
	const sub = t("A backup from {time} holds changes that were not saved.", { time: when }) + (changed ? ` ${t("The saved asset changed after this backup. Saving the restored asset replaces it.")}` : "");
	const v = await dialog({ title: t("Unsaved changes of {file}", { file: name }), sub, buttons: [{ label: t("Discard backup"), value: "drop", danger: true, left: true }, { label: t("Open saved"), value: "later" }, { label: t("Restore"), value: "restore", primary: true }] });
	return v ?? "later";
}
// A tab restored from backup b: its changes are unsaved, and its next copies go to the same backup
function restored(d, b) {
	d.backupId = b.bid;
	d._base = b.meta.base ?? null;
	d.dirty = 1;
	d.rev = (d.rev ?? 0) + 1;
	// every image is written on the first save; the backup already holds them all
	d._backupFiles = Object.fromEntries(Object.entries(d._files).map(([k, file]) => [k, { url: ASSETS.get(k)?.url, file }]));
	d._files = {};
}
// A backup of an asset that was never saved: restored as a new tab, or discarded
export async function restoreUnsaved(b) {
	const v = await dialog({ title: t("Unsaved asset {file}", { file: b.meta.name }), sub: t("A backup from {time} holds an asset that was never saved.", { time: new Date(b.meta.at).toLocaleString() }), buttons: [{ label: t("Discard backup"), value: "drop", danger: true, left: true }, { label: t("Cancel"), value: null }, { label: t("Restore"), value: "restore", primary: true }] });
	if (v === "drop") return forgetBackups(null, b).then(renderAll);
	if (v !== "restore") return;
	let x;
	try {
		x = await call("asset_restore", { from: b.dir, dir: null });
	} catch (err) {
		return toast(t("Could not open: {err}", { err: err.message }));
	}
	const d = await loadDoc(x, b.dir, { path: null, rel: null, name: b.meta.name });
	restored(d, b);
	await forgetBackups(null, b, b);
	watchProjects();
	S.docs.push(d);
	activate(d.id);
}
// The tab of an asset read by asset_open or asset_restore (x) from the folder `from`
async function loadDoc(x, from, place) {
	// The images the folder names; one that is missing is drawn again below (sheets) or left out
	const files = {};
	for (const [key, im] of Object.entries(x.images ?? {})) {
		files[key] = im.file;
		if (ASSETS.has(key)) continue;
		try {
			const ext = im.file.split(".").pop().toLowerCase();
			addAsset(key, await bytesToUrl(await io.readBytes(`${from}/${im.file}`), MIME[ext] ?? "image/png"), im.meta ?? x.images[key.replace(LAYER, "")]?.meta ?? null);
		} catch {
			delete files[key];
		}
	}
	const d = newDocState({ ...x.doc, workId: x.id, ...place });
	d.loops ??= {};
	d._files = files;
	d.eng = x.summary;
	deriveModel(d);
	watchProjects();
	// A version whose sheet image is missing is drawn again from its asset snapshot
	Promise.all(d.versions.filter((v) => !ASSETS.has(v.src) && hasSnapshot(d, v.n)).map((v) => sheetAgain(d, v.n).catch(() => {})))
		.then(() => adoptVersions(d))
		.then(renderAll)
		.catch((err) => toast(t("Could not read the engine asset of the project: {err}", { err: err.message ?? err })));
	return d;
}
// Does Rust hold version n (its asset snapshot and sheet settings)?
export const hasSnapshot = (d, n) => !!d.eng?.versions?.some((v) => v.n === n);
export const pristine = (d) => !d.created && !d.thread.length && !d.path && !d.refs?.length && !d.wantRel;
// A new asset. name and dir (a folder of the project, "" for its top): the folder is made at once; without a name the
// asset gets its folder when the agent names it or something is made. model: an engine asset to start from (a blank
// model or an example), edited by hand in the studio; without it the asset starts from a request to the agent
export async function newDoc({ name = "", dir = "", model = null } = {}) {
	closeMenu();
	if (!S.project) return null;
	untitled++;
	const d = newDocState({ workId: crypto.randomUUID(), name: name || `untitled-${untitled}`, path: null, method: "engine", loops: {}, brief: "", palette: null, elev: 30, height: 32, dirs: 8, angles: evenAngles(8, 0), spriteSet: false, phase: null, suggest: null, anims: [], prompt: "", cands: [], concept: null, why: "", voxel: false, versions: [], current: null, thread: [] });
	if (name) d.wantRel = [dir, folderName(name)].filter(Boolean).join("/");
	d._files = {};
	watchProjects();
	S.docs.push(d);
	S.sideTab = "agent";
	const opened = openProject(d).catch((err) => console.error("Could not register the project", err));
	if (model) {
		await opened;
		try {
			await editAsset(d, { ...structuredClone(model), name: name || model.name });
		} catch (err) {
			toast(t("Could not start from the model: {err}", { err: err.message ?? err }));
		}
		Object.assign(d, { created: true, phase: "sprite", brief: model.desc ?? "", anims: Object.keys(model.clips ?? {}), stage: "model" });
		// an asset started from a model is a change of its own until it is saved
		if (!d.wantRel) touch(d);
	}
	activate(d.id);
	if (d.wantRel) await saveDoc(d, { force: true }).catch(() => {});
	if (!model) requestAnimationFrame(() => $("#req-prompt")?.focus());
	return d;
}
// S.active: the open asset shown, or null for the project overview
export function activate(id) {
	S.active = id;
	renderAll();
}
export const showOverview = () => activate(null);
// A closed tab: its project leaves Rust and the studio, so opening the asset again reads its folder
export function dropProject(d) {
	if (!d.workId) return;
	closeProjectAsset(d.workId);
	closeProject(d);
}
export const fileName = (d) => d.name;
export const curVer = (d) => d.versions.find((v) => v.n === (d.viewing ?? d.current)) ?? null;
export const prevVer = (d) => {
	const c = curVer(d);
	return c ? d.versions.filter((v) => v.n < c.n).at(-1) ?? null : null;
};

// ---------- Writing ----------
// Every change: dirty counts changes not yet written (writing subtracts), rev only goes up. The asset is written
// only when the user saves it (Save, or the question on closing)
export function touch(d) {
	d.dirty++;
	d.rev = (d.rev ?? 0) + 1;
	backupSoon(d);
}
// An asset gets its folder once it has a name of its own (the agent titles it from the request) or something was made
// (`force`: closing or quitting, when whatever was made must not be lost)
const ready = (d, force = false) => !!S.project && !pristine(d) && (force || d.path || d.wantRel || d.autoName || d.versions.length);
const folderName = (s) => s.replace(/[\\/:*?"<>|\r\n.]+/g, " ").trim().replace(/\s+/g, "_") || "asset";
async function claimFolder(d) {
	const taken = new Set([...S.project.assets.map((a) => a.rel.toLowerCase()), ...S.docs.filter((x) => x.rel).map((x) => x.rel.toLowerCase())]);
	const base = d.wantRel ?? folderName(d.name || "asset");
	let rel = base;
	for (let n = 2; taken.has(rel.toLowerCase()) || (await io.exists(absDir(rel))); n++) rel = `${base}-${n}`;
	d.rel = rel;
	d.path = io.normPath(absDir(rel));
	d.name = rel.split("/").pop();
	delete d.wantRel;
}
// Writes the asset now (one write at a time per asset; a change made meanwhile writes again after it)
export function saveDoc(d, { force = false } = {}) {
	if (!ready(d, force)) return Promise.resolve(false);
	if (d._saving) return (d._again = true), d._saving;
	d._saving = (async () => {
		try {
			// Edits still pending in the studio are part of the asset
			if (!(await flushProjectEdits(d.workId))) throw new Error(t("The asset has an edit in the studio that is not valid yet. Correct it in the studio."));
			const fresh = !d.path;
			if (fresh) await claimFolder(d);
			const was = d.dirty;
			const images = {};
			const files = (d._files ??= {});
			for (const key of assetKeys(d)) {
				const a = ASSETS.get(key);
				if (!a) continue;
				const file = files[key] ?? imageFile(key, a.url);
				if (!files[key]) await io.writeBytes(`${d.path}/${file}`, urlBytes(a.url)), (files[key] = file);
				images[key] = imageEntry(key, file);
			}
			d.savedAt = Date.now();
			await call("asset_write", { id: d.workId, dir: d.path, doc: docOf(d), images });
			d.dirty = Math.max(0, d.dirty - was);
			d._base = await fingerprint(d.path);
			// saved: the backup goes; changes made while saving keep one
			if (d.dirty) backupSoon(d);
			else await dropBackup(d);
			if (fresh) refreshAssets();
			return true;
		} catch (err) {
			toast(t("Could not save {file}: {err}", { file: fileName(d), err: err.message ?? err }));
			throw err;
		} finally {
			d._saving = null;
			if (d._again) (d._again = false), saveDoc(d).catch(() => {});
			renderAll();
		}
	})();
	return d._saving;
}
// Writes every open asset that has changes; false when one could not be written
export async function saveAll({ force = false } = {}) {
	let ok = true;
	for (const d of [...S.docs]) {
		if (!d.dirty && !d._saving) continue;
		await saveDoc(d, { force }).catch(() => (ok = false));
		await d._saving?.catch(() => (ok = false));
	}
	return ok;
}
// Closes every tab (writing them first). False when the user kept a tab open
export async function closeAll() {
	const { closeDoc } = await import("./main.js");
	S.closingAll = true;
	const open = S.docs.length;
	try {
		for (const d of [...S.docs]) {
			const before = S.docs.length;
			await closeDoc(d);
			if (S.docs.length === before) {
				// kept in this project: the tabs closed before this one are read from their folders again
				if (S.docs.length < open) queueMicrotask(refreshAssets);
				return false;
			}
		}
		S.active = null;
		return true;
	} finally {
		S.closingAll = false;
	}
}

// Move an asset folder to Trash. Closes its tab if open (stopping any running job)
// ---------- Folders ----------
const parentOf = (rel) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
// A folder name typed by the user: one name, no "/" and no hidden or reserved name
export const cleanFolderName = (s) => s.trim().replace(/[\\/:*?"<>|]+/g, "-").replace(/^\.+/, "");
export async function makeFolder(rel) {
	if (!S.project || !rel) return false;
	try {
		await call("project_folder_make", { dir: S.project.dir, rel });
	} catch (err) {
		toast(t("Could not make the folder: {err}", { err: err.message ?? err }));
		return false;
	}
	await refreshAssets();
	return true;
}
// Moves an asset or a folder (rel) into the folder `into` ("" = the top of the project). The open tabs of what moves
// follow it to its new place, their unsaved changes with them; a running task blocks the move.
export async function moveItem(rel, into) {
	if (!S.project || parentOf(rel) === into) return false;
	const to = [into, rel.split("/").pop()].filter(Boolean).join("/");
	const moving = S.docs.filter((d) => d.rel && (d.rel === rel || d.rel.startsWith(`${rel}/`)));
	if (moving.some((d) => d.job)) return toast(t("An agent task is running on an asset there. Move it after the task ends.")), false;
	for (const d of moving) await d._saving?.catch(() => {});
	try {
		await call("project_folder_move", { dir: S.project.dir, from: rel, to });
	} catch (err) {
		toast(t("Could not move {file}: {err}", { file: rel, err: err.message ?? err }));
		return false;
	}
	for (const d of moving) {
		d.rel = to + d.rel.slice(rel.length);
		d.path = io.normPath(absDir(d.rel));
		// the backup names where the asset is
		if (d.dirty) backupSoon(d, true);
	}
	await moveBackups(rel, to);
	await refreshAssets();
	return true;
}
// A folder goes to Trash only when it keeps no asset
export async function trashFolder(rel) {
	if (!S.project) return;
	if (S.project.assets.some((x) => x.rel.startsWith(`${rel}/`))) return toast(t("{folder} keeps assets. Move them out first.", { folder: rel }));
	try {
		await io.trashFile(io.normPath(absDir(rel)));
	} catch (err) {
		return toast(t("Could not move to Trash: {err}", { err: err.message ?? err }));
	}
	await refreshAssets();
}
export async function trashAsset(rel) {
	const path = io.normPath(absDir(rel));
	const d = S.docs.find((x) => x.path === path);
	const sub = d?.job ? t("The agent is working on this asset. Moving it to Trash stops the job and closes the tab.") : t("The whole folder goes, with its images and versions. You can restore it from Trash.");
	if (!(await confirmBox(t("Move {file} to Trash?", { file: rel }), sub, t("Move to Trash"), true))) return;
	if (d) {
		if (d.job) stopJob(d);
		await d._saving?.catch(() => {});
		await dropBackup(d, { off: true });
		dropProject(d);
		const i = S.docs.indexOf(d);
		S.docs.splice(i, 1);
		if (S.active === d.id) S.active = (S.docs[i] ?? S.docs[i - 1])?.id ?? null;
	}
	try {
		await io.trashFile(path);
	} catch (err) {
		return toast(t("Could not move to Trash: {err}", { err: err.message ?? err }));
	}
	await forgetBackups(rel);
	toast(t("Moved to Trash: {file}", { file: rel }));
	refreshAssets();
}
