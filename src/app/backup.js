// Backups of unsaved changes. While an asset has changes that were not saved, a copy of it is kept in
// <app data>/backups/<backup id>/ (src-tauri/src/project.rs, backup_*): written 2 s after the last change (at most
// 10 s after the first of a run of changes), dropped when the asset is saved or closed. A crash or a forced quit
// leaves the last complete copy; opening the asset afterwards offers it back (files.js openAsset), and an asset that
// was never saved is listed in the asset tree.
import * as io from "./io.js";
import { invoke } from "@tauri-apps/api/core";
import { ASSETS, S, assetKeys } from "./state.js";
import { docOf, imageEntry, imageFile, pristine, urlBytes } from "./files.js";
import { flushProjectEdits } from "./studio.js";
import { toast } from "./main.js";
import { t } from "../i18n/i18n.js";

const IDLE_MS = 2000;
const MAX_MS = 10000;
const call = (cmd, args) => invoke(cmd, args).catch((e) => Promise.reject(e instanceof Error ? e : new Error(typeof e === "string" ? e : (e?.message ?? String(e)))));

// Asks for a copy of d: after the changes stop, or now (`now`: an agent result came in)
export function backupSoon(d, now = false) {
	if (d._backupOff || !S.project) return;
	clearTimeout(d._backupTimer);
	d._backupFirst ??= Date.now();
	const wait = now ? 0 : Math.max(0, Math.min(IDLE_MS, d._backupFirst + MAX_MS - Date.now()));
	d._backupTimer = setTimeout(() => backup(d), wait);
}

// One copy at a time per asset; a change made meanwhile makes another copy after it. A copy that ends after the
// backup was dropped (saved or discarded meanwhile: the epoch moved on) is dropped too.
function backup(d) {
	d._backupFirst = null;
	if (d._backingUp) return void (d._backupAgain = true);
	if (d._backupOff || !S.project || !d.dirty || pristine(d)) return;
	const epoch = (d._backupEpoch ??= 0);
	d._backingUp = (async () => {
		const bid = (d.backupId ??= crypto.randomUUID());
		try {
			// a studio edit that is not valid yet stays out: the copy has the last asset the engine accepted
			await flushProjectEdits(d.workId).catch(() => false);
			const stage = await call("backup_begin", { bid });
			// images the previous copy holds are linked, new ones written; the doc and the image list are taken
			// together once every image the asset names is in the copy
			const prev = d._backupFiles ?? {}, next = {}, link = [];
			for (;;) {
				const todo = assetKeys(d).filter((k) => ASSETS.has(k) && !next[k]);
				if (!todo.length) break;
				for (const key of todo) {
					const url = ASSETS.get(key).url, file = imageFile(key, url);
					if (prev[key]?.url === url && prev[key].file === file) link.push(file);
					else await io.writeBytes(`${stage}/${file}`, urlBytes(url));
					next[key] = { url, file };
				}
			}
			if (epoch !== d._backupEpoch || d._backupOff) return;
			const images = Object.fromEntries(assetKeys(d).filter((k) => next[k]).map((k) => [k, imageEntry(k, next[k].file)]));
			const meta = { project: S.project.dir, rel: d.rel ?? null, name: d.name, at: Date.now(), base: d._base ?? null };
			await call("backup_commit", { id: d.workId, bid, doc: docOf(d), images, link, meta });
			d._backupFiles = next;
			if (epoch !== d._backupEpoch || d._backupOff) (d._backupFiles = null), await call("backup_drop", { bid }).catch(() => {});
		} catch (err) {
			// the previous copy is gone (removed outside the app): the next copy is written whole
			if (d._backupFiles) return (d._backupFiles = null), void (d._backupAgain = true);
			console.warn("Backup failed", err);
			// told once per tab: the changes are still in the tab, only the copy failed
			if (!d._backupWarned) (d._backupWarned = true), toast(t("Could not back up the unsaved changes of {file}: {err}", { file: d.name, err: err.message ?? err }));
		} finally {
			d._backingUp = null;
			if (d._backupAgain) (d._backupAgain = false), backupSoon(d);
		}
	})();
}

// Drops d's backup (it was saved, or its changes were discarded). off: the tab closes, no more copies are made
export async function dropBackup(d, { off = false } = {}) {
	clearTimeout(d._backupTimer);
	d._backupFirst = null;
	if (off) d._backupOff = true;
	d._backupEpoch = (d._backupEpoch ?? 0) + 1;
	d._backupFiles = null;
	if (d.backupId) await call("backup_drop", { bid: d.backupId }).catch((err) => console.warn("Could not drop the backup", err));
}

// ---------- Backups left by an earlier run ----------
// S.backups: the backups of the open project that no open tab makes: { bid, dir (the copy), meta: { project, rel
// (null: never saved), name, at, base } }, newest first
export async function listBackups() {
	const all = S.project ? await call("backup_list").catch(() => []) : [];
	S.backups = all.filter((b) => b.meta?.project === S.project?.dir && !S.docs.some((d) => d.backupId === b.bid)).sort((a, b) => (b.meta.at ?? 0) - (a.meta.at ?? 0));
}
export const backupOf = (rel) => S.backups?.find((b) => b.meta.rel === rel) ?? null;
// Drops the left backups of rel (null: the one backup b). keep: a backup restored into a tab, which goes on as that
// tab's backup (out of the list, but not dropped)
export async function forgetBackups(rel, b = null, keep = null) {
	const gone = (S.backups ?? []).filter((x) => (b ? x === b : x.meta.rel === rel));
	S.backups = (S.backups ?? []).filter((x) => !gone.includes(x));
	await Promise.all(gone.filter((x) => x !== keep).map((x) => call("backup_drop", { bid: x.bid }).catch(() => {})));
}
// An asset or folder moved from `from` to `to`: the left backups of what moved name the new place
export async function moveBackups(from, to) {
	for (const b of S.backups ?? []) {
		const rel = b.meta.rel;
		if (rel !== from && !rel?.startsWith(`${from}/`)) continue;
		b.meta = { ...b.meta, rel: to + rel.slice(from.length) };
		await call("backup_meta", { bid: b.bid, meta: b.meta }).catch(() => {});
	}
}
// What the saved folder of an asset holds now (null: no asset there), to tell whether it changed after a backup
export const fingerprint = (dir) => call("asset_fingerprint", { dir }).catch(() => null);
