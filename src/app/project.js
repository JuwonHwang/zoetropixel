// Engine projects: the board's side of src-tauri/src/project.rs.
// Rust holds the asset, the job and its stages, the checks and the versions' asset snapshots of every open engine
// project (keyed by the project's work id). The board keeps the settings the user edits and the images; before a job
// or a render it hands the settings to Rust, which validates them. `d.eng` is Rust's summary of the project.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ASSETS, IMG, S, addAsset, animDesc, animLabel, candKey, isEngine } from "./state.js";
import { renderAll } from "./view.js";
import { touch } from "./files.js";

// Output frames per second of a clip the request leaves open, and the most frames one clip has per direction
// (the same values as engine/src/project.rs DEFAULT_FPS and engine/src/sheet.rs CLIP_FRAMES_MAX)
export const ENGINE_FPS = 12;
export const CLIP_FRAMES_MAX = 64;

const fail = (e) => (e instanceof Error ? e : new Error(typeof e === "string" ? e : (e?.message ?? String(e))));
const call = (cmd, args) => invoke(cmd, args).catch((e) => Promise.reject(fail(e)));

// What was asked for: the prompt, the reference images and the chosen image (image keys of the project file)
export const requestOf = (d) => ({ prompt: d.brief ?? "", refs: [...(d.refs ?? [])], concept: d.concept != null ? candKey(d.concept, d) : null });
// A clip as requested: values the user or the plan did not set are null (length and loop: the agent chooses; fps: ENGINE_FPS)
export const clipSpec = (d, a) => {
	const o = d.frames?.per?.[a] ?? {};
	return { id: a, name: animLabel(d, a), desc: animDesc(d, a) ?? "", sec: o.sec ?? null, fps: o.fps ?? d.frames?.fps ?? null, loop: d.loops?.[a] ?? null };
};
// The sheet settings as the engine takes them. The frame is square (height × height); a fixed frame size (d.cell)
// and the board's renderer and shading settings belong to the voxel and mesh pipelines
export const settingsOf = (d) => ({ height: d.height, angles: [...d.angles], elev: d.elev, palette: [...(d.palette?.colors ?? [])], style: {}, clips: d.anims.map((a) => clipSpec(d, a)) });
export const settingsKey = (d) => JSON.stringify(settingsOf(d));

// d.voxel (a model exists) and d.model (which clips exist, with their output timing) as the rest of the board reads them.
// d.model of an engine project is not a voxel model: { engine: true, rev, anims: { id: { frames, fps, base, sec, loop } }, parts: [] }
export function deriveModel(d) {
	const e = d.eng;
	d.voxel = !!e?.has_asset;
	if (!e?.has_asset) return void (d.model = null);
	const anims = {};
	for (const c of e.clips) {
		const fps = clipSpec(d, c.id).fps ?? ENGINE_FPS;
		const n = Math.max(1, Math.min(CLIP_FRAMES_MAX, Math.round(c.sec * fps)));
		anims[c.id] = { frames: Array.from({ length: n }, () => null), fps, base: { frames: n, fps }, sec: c.sec, loop: c.loop };
	}
	// One object per asset revision and timing, so caches keyed by the model object stay valid until something changes
	const key = `${e.rev}|${JSON.stringify(anims)}`;
	if (d.model?.engine && d.model.key === key) return;
	d.model = { engine: true, key, rev: e.rev, anims, parts: [] };
}
function take(d, summary) {
	d.eng = summary;
	deriveModel(d);
	return summary;
}
// Registers the project with Rust. `seed`: the engine section of the file being opened
export async function openProject(d, seed = null) {
	if (!isEngine(d)) return null;
	d.workId ??= crypto.randomUUID();
	return take(d, await call("project_open", { id: d.workId, engine: seed }));
}
export const closeProject = (d) => (isEngine(d) && d.workId ? invoke("project_close", { id: d.workId }).catch(() => {}) : null);
export async function syncProject(d) {
	if (!isEngine(d) || !d.eng) return null;
	return take(d, await call("project_get", { id: d.workId }));
}
// Hands the request and the settings to Rust. Rejects with a message when a value is outside what the engine supports
export async function configure(d) {
	if (!d.eng) await openProject(d);
	return take(d, await call("project_configure", { id: d.workId, request: requestOf(d), settings: settingsOf(d) }));
}
export const startJob = async (d, ask) => {
	const job = await call("project_start", { id: d.workId, ask });
	await syncProject(d);
	return job;
};
export const beginStage = (d, job, stage, dir, files, feedback = null, marks = []) => call("project_begin", { id: d.workId, job, stage, dir, files, feedback, marks });
export async function submitStage(d, job, stage, dir) {
	const r = await call("project_submit", { id: d.workId, job, stage, dir });
	await syncProject(d);
	return r;
}
export const failStage = (d, job, stage, error) => call("project_fail", { id: d.workId, job, stage, error }).then(() => syncProject(d));
// job: the Rust job to cancel (null = whichever runs)
export const cancelJob = (d, job = null) => (d.eng ? call("project_cancel", { id: d.workId, job }).then(() => syncProject(d)) : Promise.resolve());
export const restoreVersion = async (d, n) => take(d, await call("project_restore", { id: d.workId, n }));
export const dropVersion = (d, n) => (isEngine(d) && d.eng ? call("project_drop_version", { id: d.workId, n }).then(() => syncProject(d)) : Promise.resolve());
export const toolPath = () => call("project_tool");
// The project file's text is written by Rust: the board's snapshot plus the engine section
export const saveProject = (d, path, board) => call("project_save", { id: isEngine(d) ? d.workId : null, path, board });
// A length or loop setting changed in the studio becomes the board's setting for that motion: the next sheet
// keeps the studio's value instead of bringing the clip back to the older request
export function adoptTiming(d) {
	const per = { ...(d.frames?.per ?? {}) };
	const loops = { ...d.loops };
	let changed = false;
	for (const c of d.eng?.clips ?? []) {
		const sec = Math.round(c.sec * 100) / 100;
		if (per[c.id]?.sec != null && Math.abs(per[c.id].sec - c.sec) > 0.01) (per[c.id] = { ...per[c.id], sec: Math.max(0.05, Math.min(10, sec)) }), (changed = true);
		if (loops[c.id] != null && loops[c.id] !== c.loop) (loops[c.id] = c.loop), (changed = true);
	}
	if (!changed) return;
	d.frames = { fps: d.frames?.fps ?? null, per };
	d.loops = loops;
	deriveModel(d);
}

const pngUrl = (bytes) =>
	new Promise((res) => {
		const r = new FileReader();
		r.onload = () => res(r.result);
		r.readAsDataURL(new Blob([bytes], { type: "image/png" }));
	});
// u32 little-endian JSON length, the JSON, then the PNG files it names in `images` as [offset, length]
async function decode(buf) {
	const u8 = buf instanceof ArrayBuffer ? new Uint8Array(buf) : new Uint8Array(buf);
	const n = new DataView(u8.buffer, u8.byteOffset, 4).getUint32(0, true);
	const info = JSON.parse(new TextDecoder().decode(u8.subarray(4, 4 + n)));
	const urls = {};
	for (const [k, [off, len]] of Object.entries(info.images)) urls[k] = await pngUrl(u8.subarray(4 + n + off, 4 + n + off + len));
	return { info, urls };
}
function keep(key, x) {
	// A sheet drawn earlier under this key (a version that was discarded without saving) is replaced
	for (const k of [key, `${key}:alb`, `${key}:nm`]) ASSETS.delete(k), IMG.delete(k);
	addAsset(key, x.urls.baked, x.info.meta);
	addAsset(`${key}:alb`, x.urls.albedo, x.info.meta);
	addAsset(`${key}:nm`, x.urls.normal, x.info.meta);
}
// Renders the sheet of the current asset with the settings last handed over and records it as a version in Rust.
// The images are stored under the version's sheet key. Returns Rust's version record
export async function renderSheet(d, note) {
	const x = await decode(await call("project_render", { id: d.workId, note, at: Date.now() }));
	keep(x.info.version.sheet, x);
	await syncProject(d);
	return x.info.version;
}
// The sheet images of a version, rendered again from its asset snapshot (a file whose images are missing)
export async function sheetAgain(d, n) {
	const x = await decode(await call("project_sheet", { id: d.workId, n }));
	keep(x.info.version.sheet, x);
	return x.info.version;
}

// The rest pose in one direction as an image, drawn with the board's current height, view angle and palette.
// Returns the image when it is ready, null while it is being drawn (the board is drawn again when it arrives)
export function engineStill(d, angle = 0) {
	if (!isEngine(d) || !d.eng?.has_asset) return null;
	const key = `${d.eng.rev}|${d.height}|${d.elev}|${d.palette?.colors?.join() ?? ""}|${angle}`;
	const cache = (d._engStill ??= new Map());
	const hit = cache.get(key);
	if (hit) return hit.img;
	const slot = { img: null };
	cache.set(key, slot);
	// Stills of earlier revisions and settings are dropped; the ones on screen are asked for again
	if (cache.size > 64) for (const k of [...cache.keys()].slice(0, cache.size - 64)) cache.delete(k);
	call("project_still", { id: d.workId, angle, height: d.height, elev: d.elev, palette: d.palette?.colors ?? [] })
		.then((buf) => pngUrl(new Uint8Array(buf)))
		.then((url) => {
			const im = new Image();
			im.onload = () => ((slot.img = im), renderAll());
			im.src = url;
		})
		.catch(() => cache.delete(key));
	return null;
}

// The asset document, for the studio and the agent's tools
export const projectAsset = (d) => call("project_asset", { id: d.workId });

// Changes made in Rust by another part of the app (the studio's edits, a job's stages) reach the board here
let listening = false;
export function watchProjects() {
	if (listening) return;
	listening = true;
	listen("project-changed", ({ payload }) => {
		const d = S.docs.find((x) => isEngine(x) && x.workId === payload.id);
		if (!d?.eng) return;
		syncProject(d)
			.then(() => {
				// An edit of the asset is a change of the project file
				if (payload.why === "studio" || payload.why === "edit") adoptTiming(d), touch(d);
				renderAll();
			})
			.catch(() => {});
	});
}
