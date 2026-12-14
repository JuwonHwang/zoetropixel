import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ST, bus, clampSel, cur, isDirty, pushUndo } from "./core.js";

const projectEntry = (id) => ST.assets.find((a) => a.project === id);
const isOpen = (a) => ST.assets.includes(a);
let listening;

export async function loadProjectAsset({ id, name, hooks }) {
	listening ??= listen("project-changed", ({ payload }) => projectChanged(payload)).catch((e) => {
		listening = null;
		throw e;
	});
	await listening;
	const { asset, rev } = await invoke("project_asset", { id });
	if (!asset) return null;
	let a = projectEntry(id);
	if (a) {
		if (!a.dirty && !a.commit && rev >= a.projectRev) receiveAsset(a, asset, rev);
		Object.assign(a, { title: name, hooks });
	} else {
		const saved = JSON.stringify(asset);
		a = { id: `project:${id}`, project: id, title: name, doc: asset, saved, base: saved, hooks, projectRev: rev };
		ST.assets.push(a);
	}
	return a;
}

export function removeProjectAsset(id) {
	const a = projectEntry(id);
	if (!a) return null;
	clearTimeout(a.commitTimer);
	ST.assets = ST.assets.filter((x) => x !== a);
	return a;
}

function replaceDoc(a, doc) {
	a.doc = doc;
	a.rev = (a.rev ?? 0) + 1;
	if (cur() === a) {
		clampSel();
		bus.render(0);
	}
	bus.paint("all");
}

function receiveAsset(a, doc, rev, recordUndo = false) {
	const saved = JSON.stringify(doc);
	const before = JSON.stringify(a.doc);
	a.base = a.saved = saved;
	a.projectRev = rev;
	if (before === saved) return;
	a.lastKey = null;
	if (recordUndo) {
		pushUndo(a, before);
		a.redo = [];
	}
	replaceDoc(a, doc);
}

function reportError(a, error) {
	if (cur() === a || error) ST.error = error;
	a.projectError = error;
	bus.paint("status");
}

async function projectChanged({ id, why, rev }) {
	const a = projectEntry(id);
	if (!a || why === "studio") return;
	if (a.commit) await a.commit;
	if (!isOpen(a) || a.dirty || rev < a.projectRev) return;
	try {
		const { asset, rev: latest } = await invoke("project_asset", { id });
		if (asset && isOpen(a) && !a.dirty && !a.commit && latest >= a.projectRev) {
			receiveAsset(a, asset, latest, true);
			if (a.projectError) reportError(a, "");
		}
	} catch (e) {
		if (isOpen(a)) reportError(a, String(e));
	}
}

// Rust merges the model and each clip as separate sections. Keep the sections edited since this request.
function rebaseDoc(sent, doc, merged) {
	const { clips: sentClips, ...sentModel } = sent;
	const { clips, ...model } = doc;
	const { clips: mergedClips, ...mergedModel } = merged;
	const rebased = JSON.stringify(sentModel) === JSON.stringify(model) ? mergedModel : model;
	if (JSON.stringify(sentClips) === JSON.stringify(clips)) {
		if (mergedClips !== undefined) rebased.clips = mergedClips;
	} else if (clips !== undefined && (!clips || Array.isArray(clips) || typeof clips !== "object")) {
		rebased.clips = clips;
	} else {
		const before = new Map(Object.entries(sentClips ?? {}));
		const after = new Map(Object.entries(clips ?? {}));
		const next = new Map(Object.entries(mergedClips ?? {}));
		for (const name of new Set([...before.keys(), ...after.keys()])) {
			if (JSON.stringify(before.get(name)) === JSON.stringify(after.get(name))) continue;
			if (after.has(name)) next.set(name, after.get(name));
			else next.delete(name);
		}
		if (clips !== undefined || next.size) rebased.clips = Object.fromEntries(next);
	}
	return rebased;
}

async function commitEdits(a) {
	while (isOpen(a) && a.dirty) {
		const edited = a.rev;
		try {
			const asset = JSON.stringify(a.doc);
			const result = await invoke("project_edit", { id: a.project, asset, base: a.base, source: "studio" });
			if (!isOpen(a)) break;
			a.base = a.saved = JSON.stringify(result.asset);
			a.projectRev = result.rev;
			let doc = a.doc;
			if (a.rev === edited) doc = result.asset;
			else if (asset !== a.saved) doc = rebaseDoc(JSON.parse(asset), doc, result.asset);
			if (JSON.stringify(doc) !== JSON.stringify(a.doc)) replaceDoc(a, doc);
			a.dirty = isDirty(a);
			// The project changed: the board marks its file as having unsaved changes
			a.hooks?.committed?.();
			if (a.projectError) reportError(a, "");
		} catch (e) {
			if (isOpen(a) && a.dirty) reportError(a, String(e));
		}
		bus.paint("header", "left", "status");
		if (a.rev === edited) break;
	}
	a.commit = null;
}

function commitProject(a) {
	clearTimeout(a.commitTimer);
	if (a.commit) return a.commit;
	if (a.dirty && isOpen(a)) a.commit = Promise.resolve().then(() => commitEdits(a));
	return a.commit;
}

bus.edited = (a) => {
	if (!a.project || a.commit) return;
	clearTimeout(a.commitTimer);
	if (a.dirty) a.commitTimer = setTimeout(() => commitProject(a), 400);
	else if (a.projectError) reportError(a, "");
};

// Commits pending edits now (of one project, or of all). Resolves false when an edit could not be committed
// (the document is not valid yet): the project then still holds the asset from before that edit
export async function flushProjectEdits(id = null) {
	const list = ST.assets.filter((a) => a.project && (id == null || a.project === id));
	await Promise.all(list.map(commitProject));
	return !list.some((a) => a.dirty);
}
