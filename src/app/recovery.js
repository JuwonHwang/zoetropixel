// Crash recovery: every 30 s, files with unsaved changes are copied to <app data>/recovery.
// Saving, closing, or quitting removes a file's copy, so copies found at startup mean the last session ended without quitting
import * as io from "./io.js";
import { S } from "./state.js";
import { fileName, openRecovered, parseSprite } from "./files.js";
import { dialog, snapshot, writeProject } from "./main.js";
import { t } from "../i18n/i18n.js";

const EVERY_MS = 30_000;
let dir = null;
const recDir = async () => (dir ??= await io.recoveryDir());
const nameOf = (d) => `${d.workId}_${d.id}.zpx`;

// d._rec: { name, rev } of the copy on disk
export async function forgetRecovery(d) {
	const name = d._rec?.name;
	if (!name) return;
	d._rec = null;
	await io.removeRecovery(name).catch((err) => console.warn("Could not remove a recovery copy", name, err));
}

// The running autosave pass, if any. Quitting waits for it: a copy it is still writing would otherwise outlive the session
let running = null;
const tick = () => (running ??= pass().finally(() => (running = null)));
export const recoveryIdle = () => running ?? Promise.resolve();
async function pass() {
	for (const d of [...S.docs]) {
		if (d.blank || !d.dirty) {
			await forgetRecovery(d);
			continue;
		}
		if (d._rec?.rev === d.rev) continue;
		const rev = d.rev;
		try {
			await writeProject(d, `${await recDir()}/${nameOf(d)}`, snapshot(d, { recovery: { path: d.path ?? null, name: fileName(d), at: Date.now() } }));
			d._rec = { name: nameOf(d), rev };
		} catch (err) {
			console.warn("Could not write a recovery copy", fileName(d), err);
			continue;
		}
		// Closed or saved while it was being written
		if (!S.docs.includes(d) || !d.dirty) await forgetRecovery(d);
	}
}
export const startAutosave = () => setInterval(tick, EVERY_MS);

// At startup: offer to reopen copies left by a session that did not quit. Returns their work ids while they are kept
// (restored ones are open by then, so the work folder cleanup sees them anyway)
export async function recoverSession() {
	const list = await io.listSprites(await recDir()).catch(() => []);
	const found = [];
	for (const e of list) {
		try {
			found.push({ e, x: parseSprite(await io.readText(e.path), e.path) });
		} catch (err) {
			console.warn("Unreadable recovery copy", e.path, err);
		}
	}
	if (!found.length) return [];
	const names = found.map(({ x }) => (x.recovery?.path ? x.recovery.path.split("/").pop() : x.recovery?.name || t("New unsaved file")));
	const v = await dialog({
		title: t("ZoetroPixel did not quit normally"),
		sub: t("Unsaved changes to {n} file(s) were kept: {files}. Restore them?", { n: found.length, files: names.join(", ") }),
		buttons: [
			{ label: t("Discard"), value: "drop", danger: true, left: true },
			{ label: t("Later"), value: null },
			{ label: t("Restore"), value: "restore", primary: true },
		],
	});
	if (!v) return found.map(({ x }) => x.doc.workId).filter(Boolean);
	for (const { e, x } of found) {
		const base = e.path.split("/").pop();
		if (v === "restore") {
			openRecovered(x);
			// The next autosave writes it again under the new tab's name
			await io.removeRecovery(base).catch((err) => console.warn("Could not remove a recovery copy", base, err));
		} else await io.trashFile(e.path).catch((err) => console.warn("Could not discard a recovery copy", base, err));
	}
	return [];
}
