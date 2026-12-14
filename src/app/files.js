// Project files: doc state, opening, recent files, file list
import * as io from "./io.js";
import { $, ASSETS, HOME_DIR, S, addAsset, doc } from "./state.js";
import { adoptVersions, stopJob } from "./flow.js";
import { closeProject, openProject, sheetAgain, watchProjects } from "./project.js";
import { closeProjectAsset } from "./studio.js";
import { renderAll } from "./view.js";
import { GLIGHT } from "./render-panel.js";
import { closeMenu, confirmBox, toast } from "./main.js";
import { t } from "../i18n/i18n.js";
// ---------- Files · docs ----------
// .zpx: a single JSON holding doc (brief, settings, versions, chat) and the images it uses (data URLs)
export const FORMAT = "zoetropixel";
// Bump when the saved shape changes, and add a step to migrate() so older files still open.
// A file from a newer app is refused instead of opened, so saving it here can't drop fields this version doesn't know
// 2: version sheets wrap into rows (meta.cols, see sheet.js). Version 1 sheets are one row, which no cols already means
// 5: the engine pipeline. doc.method may be "engine", and the top-level `engine` section (written and read by Rust,
// engine/src/zpx.rs) holds the asset, the request, the sheet settings and the versions' asset snapshots
// 6: the engine is the only 3D method. Files made with the voxel or mesh method become engine projects (engine/src/zpx.rs
// migrate does the same conversion)
export const FORMAT_VERSION = 6;
// Settings of the earlier methods that the engine does not use
const OLD_FIELDS = ["modelSrc", "model", "fitHeight", "fitCells", "renderer", "renderOpt", "light", "cell"];
export function migrate(x) {
	// 3: the 3D method. Earlier files all hold a voxel model. An older app must not open a mesh file, whose model.mjs
	// it would build as voxels, so files saved from 3 on are refused there
	if ((x.version ?? 1) < 3) {
		x.doc.method ??= "voxel";
		x.version = 3;
	}
	// 4: reference images (refs), the user's own images among the candidates (mine), the plan and where settings came from (src).
	// Nothing to convert; an older app would drop these fields on save, so it must not open these files
	if (x.version < 4) x.version = 4;
	// 5: nothing to convert
	if (x.version < 5) x.version = 5;
	// 6: a voxel or mesh project becomes an engine project that stands before the model step. The prompt, the images,
	// the chosen candidate, the settings and every version with its sheet images stay; the model source is dropped.
	// Start then builds the engine asset from the chosen candidate
	if (x.version < 6) {
		const d = x.doc;
		const old = d.method !== "engine";
		for (const k of OLD_FIELDS) delete d[k];
		if (old) {
			d.method = "engine";
			d.voxel = false;
			d.loops ??= {};
			// The agent session followed the instructions of the earlier method
			delete d.agentSession;
			if (d.src) delete d.src.method;
			const cands = d.cands ?? [];
			d.phase = cands.length ? "pick" : null;
			d.candSel = cands.includes(d.concept) ? d.concept : (cands[0] ?? null);
			// The settings of the file are kept as they are: Start does not run a plan over them
			d.plan ??= { at: x.savedAt ?? Date.now(), quotes: [] };
			// The versions of the file have no record in Rust. New versions are numbered after them, so no sheet key is used twice
			const last = Math.max(d.verSeq ?? 0, ...(d.versions ?? []).map((v) => v.n ?? 0));
			x.engine = { ver_seq: last };
			const thread = (d.thread ??= []);
			thread.push({ id: (thread.at(-1)?.id ?? 0) + 1, at: Date.now(), who: "system", text: t(METHOD_REMOVED) });
			// For the tab that opens this file (not saved)
			x.methodRemoved = true;
		}
		x.version = 6;
	}
	return x;
}
const METHOD_REMOVED = "This project was made with an earlier 3D method that was removed. Its versions are kept. Press Start to build the model again with the engine.";
export const RECENT_KEY = "zoetropixel-recent";
export const recent = [...new Set(JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]").map(io.normPath))]; // recent file paths
export const files = new Map(); // path → { modified, brief, savedAt, nver, src } (for the file explorer)
export let untitled = 0;
export let docSeq = 0;

export function pushRecent(p) {
	p = io.normPath(p);
	const i = recent.indexOf(p);
	if (i >= 0) recent.splice(i, 1);
	recent.unshift(p);
	recent.length = Math.min(recent.length, 12);
	localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
}
export function parseSprite(text, p) {
	let x;
	try {
		x = JSON.parse(text);
	} catch {
		throw new Error(t("{path}: Not a project file (.zpx).", { path: p }));
	}
	if (x?.format !== FORMAT || !x.doc) throw new Error(t("{path}: Not a project file (.zpx).", { path: p }));
	if ((x.version ?? 1) > FORMAT_VERSION) throw new Error(t("{path} was saved by a newer version of ZoetroPixel. Update the app to open it.", { path: p }));
	migrate(x);
	for (const [k, a] of Object.entries(x.assets ?? {})) addAsset(k, a.url, a.meta ?? null);
	return x;
}
export function summarize(x, modified) {
	const v = x.doc.versions?.find((k) => k.n === x.doc.current);
	return { modified, workId: x.doc.workId ?? null, brief: x.doc.brief ?? "", savedAt: x.savedAt ?? modified, nver: x.doc.versions?.length ?? 0, src: v && ASSETS.has(v.src) ? v.src : null };
}
// Re-read the project folder + recent files (changed files only)
export let refreshing = null;
export function refreshFiles() {
	refreshing ??= (async () => {
		const seen = new Set();
		const list = HOME_DIR ? await io.listSprites(HOME_DIR).catch(() => []) : [];
		for (const r of recent) if (!list.some((e) => e.path === r) && (await io.exists(r))) list.push({ path: r, modified: -1 });
		for (const e of list) {
			seen.add(e.path);
			const old = files.get(e.path);
			if (old && (e.modified === -1 || old.modified === e.modified)) continue;
			try {
				files.set(e.path, summarize(parseSprite(await io.readText(e.path), e.path), e.modified));
			} catch {
				files.delete(e.path);
			}
		}
		for (const p of [...files.keys()]) if (!seen.has(p)) files.delete(p);
	})().finally(() => {
		refreshing = null;
		renderAll();
	});
	return refreshing;
}


// Directions are a list of angles (degrees, 0 = front (down), clockwise on screen — 45 = lower left)
export const evenAngles = (n, offset = 0) => Array.from({ length: n }, (_, i) => +(((offset + (360 / n) * i) % 360)).toFixed(1));
export function newDocState(base) {
	if (!base.angles) base.angles = evenAngles(base.dirs ?? 8, 0);
	base.elev ??= 30;
	return {
		id: ++docSeq, dirty: 0, savedAt: null, marks: [], draft: "", target: null, job: null, follow: true, node: null, focus: null, viewing: null, candSel: null, ex: null, created: false, refs: [], mine: [], plan: null, src: {},
		stage: base.versions?.length ? "anim" : "image",
		view: { anim: "idle", dir: "s", frame: 0, playing: true, compare: false, all: false, byStage: {}, bg: "check", turn: 0, glight: { ...GLIGHT } },
		...base,
	};
}
export async function openPath(p, { remember = true } = {}) {
	p = io.normPath(p);
	closeMenu();
	const open = S.docs.find((d) => d.path === p);
	if (open) return activate(open.id);
	let x;
	try {
		x = parseSprite(await io.readText(p), p);
	} catch (err) {
		return toast(t("Could not open: {err}", { err: err.message ?? err }));
	}
	addDoc(x, p, p.split(/[\\/]/).pop().replace(/\.zpx$/, ""));
	if (remember) pushRecent(p);
}
// A parsed project file becomes an open tab
function addDoc(x, path, name) {
	const d = newDocState({ ...x.doc, path, name });
	d.savedAt = x.savedAt ?? null;
	d.workId ??= crypto.randomUUID();
	// A copy of a file that is open has the same work id: the copy gets its own, so the two projects stay apart in Rust
	if (S.docs.some((o) => o.workId === d.workId)) d.workId = crypto.randomUUID();
	d.loops ??= {};
	watchProjects();
	openProject(d, x.engine ?? null)
		// A version whose sheet image is not in the file is drawn again from its asset snapshot. A version made with an
		// earlier 3D method has no snapshot: it is left as it is
		.then(() => Promise.all(d.versions.filter((v) => !ASSETS.has(v.src) && hasSnapshot(d, v.n)).map((v) => sheetAgain(d, v.n).catch(() => {}))))
		.then(() => adoptVersions(d))
		.then(renderAll)
		.catch((err) => toast(t("Could not read the engine asset of the project: {err}", { err: err.message ?? err })));
	if (x.methodRemoved) toast(t(METHOD_REMOVED));
	// An untouched blank new file is replaced by the opened file
	const cur = doc();
	if (cur && pristine(cur)) S.docs.splice(S.docs.indexOf(cur), 1);
	S.docs.push(d);
	activate(d.id);
	return d;
}
// Does Rust hold version n (its asset snapshot and sheet settings)? False for a version made with an earlier 3D method
export const hasSnapshot = (d, n) => !!d.eng?.versions?.some((v) => v.n === n);
// An autosaved copy from a session that ended without quitting: open it as unsaved changes to its file (or as a new file)
export function openRecovered(x) {
	const r = x.recovery ?? {};
	if (!r.path) untitled++;
	const d = addDoc(x, r.path ?? null, r.path ? r.path.split("/").pop().replace(/\.zpx$/, "") : r.name || t("Untitled {n}", { n: untitled }));
	touch(d);
	return d;
}
export const pristine = (d) => !d.created && !d.thread.length && !d.path && !d.refs?.length;
// blank: hidden empty file kept when all tabs are closed. Only the input box shows; sending a message makes it a normal file via claimBlank
export function newDoc({ blank = false } = {}) {
	closeMenu();
	for (const x of S.docs.filter((x) => x.blank)) S.docs.splice(S.docs.indexOf(x), 1);
	if (!blank) untitled++;
	const d = newDocState({ workId: crypto.randomUUID(), name: blank ? "" : t("Untitled {n}", { n: untitled }), path: null, method: "engine", loops: {}, brief: "", palette: null, elev: 30, height: 32, dirs: 8, angles: evenAngles(8, 0), spriteSet: false, phase: null, suggest: null, anims: [], prompt: "", cands: [], concept: null, why: "", voxel: false, versions: [], current: null, thread: [] });
	d.blank = blank;
	watchProjects();
	openProject(d).catch((err) => console.error("Could not register the project", err));
	S.docs.push(d);
	S.sideTab = "agent";
	activate(d.id);
	requestAnimationFrame(() => $("#composer-text")?.focus());
}
export function claimBlank(d) {
	if (!d?.blank) return;
	d.blank = false;
	d.name = t("Untitled {n}", { n: ++untitled });
}
export function activate(id) {
	S.active = id;
	renderAll();
}
// A closed tab: its project leaves Rust and the studio, so opening the file again reads the file
export function dropProject(d) {
	if (!d.workId) return;
	closeProjectAsset(d.workId);
	closeProject(d);
}
export const fileName = (d) => (d.path ? d.path.split("/").pop() : d.name);
export const curVer = (d) => d.versions.find((v) => v.n === (d.viewing ?? d.current)) ?? null;
export const prevVer = (d) => {
	const c = curVer(d);
	return c ? d.versions.filter((v) => v.n < c.n).at(-1) ?? null : null;
};
// Every change: dirty counts unsaved changes (saving subtracts), rev only goes up (autosave compares it)
export function touch(d) {
	d.dirty++;
	d.rev = (d.rev ?? 0) + 1;
}

// Move a saved project file to Trash. Closes its tab if open (stopping any running job)
export async function trashSprite(p) {
	const d = S.docs.find((x) => x.path === p);
	const name = p.split("/").pop();
	const sub = d?.job ? t("The agent is working on this file. Moving it to Trash stops the job and closes the tab.") : d ? t("The open tab also closes. Unsaved changes are lost. You can restore the file from Trash.") : t("You can restore the file from Trash.");
	if (!(await confirmBox(t("Move {file} to Trash?", { file: name }), sub, t("Move to Trash"), true))) return;
	try {
		await io.trashFile(p);
	} catch (err) {
		return toast(t("Could not move to Trash: {err}", { err: err.message ?? err }));
	}
	if (d) {
		if (d.job) stopJob(d);
		dropProject(d);
		const i = S.docs.indexOf(d);
		S.docs.splice(i, 1);
		if (S.active === d.id) S.active = (S.docs[i] ?? S.docs[i - 1])?.id ?? null;
	}
	const i = recent.indexOf(p);
	if (i >= 0) recent.splice(i, 1), localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
	files.delete(p);
	toast(t("Moved to Trash: {file}", { file: name }));
	refreshFiles();
}
