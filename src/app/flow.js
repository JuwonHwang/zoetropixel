// Create flow: setup steps (palette → view angle → size) · agent steps
import * as io from "./io.js";
import { packCols, sheetSize, toGrid } from "./sheet.js";
import { appDataDir, join } from "@tauri-apps/api/path";
import { runAgent, genImage, kill as killProc, AGENT_NAMES, ENGINE_NAMES, requireEngine } from "./agent.js";
import { render as renderVoxel, renderSheet } from "./voxel.js";
import ModelWorker from "./model-worker.js?worker";
import AGENT_MD from "../agent/AGENT.md?raw";
import STUDIO_MJS from "../agent/studio.mjs?raw";
import VOXEL_JS from "./voxel.js?raw";
import { ASSETS, animDesc, animLabel, S, dirKeyOf, slotOf, addAsset, verAnims, candKey, h, library, palCopy } from "./state.js";
import { activate, claimBlank, evenAngles, fileName, touch } from "./files.js";
import { renderAll, side, step } from "./view.js";
import { toast } from "./main.js";
import { t, lang, everyLang } from "../i18n/i18n.js";
import { randomBrief } from "./suggest.js";
import { timingAsk } from "./timing.js";
const LANG_NAME = { en: "English", ko: "Korean" };
const replyRule = () => `Reply to the user in the language they write in (the user's last message, the brief in job.json, or their feedback). If there is no user text to go by, use ${LANG_NAME[lang]}.`;
// Messages the app wrote for buttons and setup steps, saved before they were marked auto (older files).
// Recognized by their wording in any language, so the history shows only the conversation
const SCRIPTED = [
	"Palette: {name} ({n} colors).",
	"Palette: free.",
	"View angle: {view}.",
	"Height: {h}px.",
	"Use candidate {n} as the reference image.",
	"Make the sprite at {h}px · {dirs} directions · {anims}.",
	"Export at {h}px · {dirs}.",
	"Change the size to {h}px.",
	"Restore version v{n}.",
	"I changed the palette. Draw more candidates with the new palette.",
	'Let\'s set the palette for "{brief}". Pick one from the library, make a new one, or choose "Free" and I will pick the colors. You can also type it (for example "PICO-8" or "dark forest 12 colors").',
	"Which view angle should I use? Choose side view (from the side), quarter view (from above at an angle), or top-down (from directly above), or give an angle. A view looking up from below uses a negative angle.",
	"What size (height in px) should it be? I will draw the candidates with shapes that stay readable at that size and set the voxel density to match. You can change it later while checking the voxels. It is {h}px now.",
	'Which animations should I make? For an object that does not move, choose "None" and I will export one image per direction.',
	'Height set to {h}px. Press "Make candidates at this height" to make candidate images.',
	"I could not read the size. Give a number (for example 32 or 24px).",
	"I could not read the view angle. Say side view, quarter view, top-down, or an angle (for example 45 degrees).",
].flatMap(everyLang).map((s) => new RegExp(`^${s.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\w+\}/g, ".*?")}$`, "s"));
export const isAuto = (e) => !!e.auto || ((e.who === "user" || e.who === "agent") && SCRIPTED.some((r) => r.test((e.text ?? "").trim())));
export function say(d, entry) {
	// "User" messages sent while a connected agent (MCP) is driving are tagged as such
	if (entry.who === "user" && S.via) entry = { ...entry, via: S.via };
	d.thread.push({ id: (d.thread.at(-1)?.id ?? 0) + 1, at: Date.now(), ...entry });
}
// State before the task: on stop or failure, return to this step so the user can choose again
function snapshot(d, kind) {
	const phase = d.phase ?? (kind === "create" || kind === "cands" ? "pick" : null);
	d.phase = null;
	return { phase, model: d.model, voxel: d.voxel, round: d.candRound, cands: d.cands, candKeys: d.candKeys, concept: d.concept, candSel: d.candSel, suggest: d.suggest, why: d.why };
}
// Restore only once (both the stop button and the task's failure handling can call this)
function restoreJob(d, job) {
	job.live = false;
	const b = job.before;
	if (!b) return;
	job.before = null;
	d.phase = b.phase;
	d.model = b.model;
	d.voxel = b.voxel;
	d.generating = false;
	// If new candidates arrived, keep them so the user can pick
	if (!(d.candRound !== b.round && d.cands.length > (b.cands?.length ?? 0))) Object.assign(d, { cands: b.cands, candKeys: b.candKeys, concept: b.concept, candSel: b.candSel, suggest: b.suggest, why: b.why });
}
export function stopJob(d, note = t("Stopped the task. Results up to the stopped step are not saved as a version, and the document returns to the step before the task.")) {
	if (!d.job) return;
	restoreJob(d, d.job);
	d.job.cancelled = true;
	for (const id of d.job.procs) killProc(id);
	d.generating = false;
	say(d, { who: "system", text: note, log: d.job.steps, error: true });
	d.job = null;
	touch(d);
	renderAll();
}
export function openPanel(d, kind) {
	say(d, { who: "panel", panel: kind });
	if (d.id === S.active) S.sideTab = "agent";
}
// Settings used to make a step: if they differ from the current ones, show a redo button
export const palKey = (d) => d.palette?.colors?.join() ?? "";
// Render settings: chosen renderer (id) or a custom settings object + baked light direction
export const styleOf = (d) => (d.renderer === "custom" && d.renderOpt ? d.renderOpt : (d.renderer ?? "app"));
// Shading: none · baked (shading drawn in, d.light direction) · live (unshaded color + normal map, lit by the engine)
export const shadingOf = (d) => d.shading ?? (d.light === false ? "none" : "baked");
export const lightOf = (d) => (shadingOf(d) === "baked" ? d.light || null : false);
export const renderKey = (d) => JSON.stringify([styleOf(d), lightOf(d)]);
export const framesKey = (d) => JSON.stringify(d.frames ?? null);
// Fixed frame size {w, h} (px), or null = each version fits its frame to the poses
export const cellOf = (d) => d.cell ?? null;
export const cellKey = (d) => JSON.stringify(cellOf(d));
// For agent prompts: the fixed frame every pose must stay inside
const cellAsk = (d) => (d.cell ? ` The frame size is fixed at ${d.cell.w}×${d.cell.h}px (see "Fixed frame size" in AGENT.md): every pose in every direction must stay inside it, and check must list no frame past the edge.` : "");
// Settings record for the current version. Kept per version (one per document would compare against a deleted version after the last one is removed)
// Old files have only one document-level record, so use it only for the last version, which wrote it
export function specOf(d) {
	const v = d.versions.find((x) => x.n === d.current);
	if (!v) return null;
	return v.spec ?? (v.n === (d.verSeq ?? v.n) ? (d.spriteSpec ?? null) : null);
}
// Do the chosen animations differ from those drawn in the current version (versions without a record are read from the sheet)
export function specAnims(d) {
	const v = d.versions.find((x) => x.n === d.current);
	return specOf(d)?.anims ?? (v ? verAnims(v.src) : []);
}
// Versions from before directions were recorded are assumed drawn with the current directions
export const anglesChanged = (d) => !!d.versions.length && !!specOf(d)?.angles && specOf(d).angles.join() !== d.angles.join();
export const animsChanged = (d) => !!d.versions.length && [...d.anims].sort().join() !== [...specAnims(d)].sort().join();
const specKey = (s) => s.render ?? JSON.stringify([s.renderer ?? "app", null]);
export function redoList(d) {
	const out = [];
	// Versions without a record are assumed drawn with the default renderer · default light · current view angle · palette · height
	const spec = specOf(d) ?? { elev: d.elev, pal: palKey(d), height: d.height };
	if (d.voxel && d.fitHeight != null && d.fitHeight !== d.height) out.push("refit");
	else if (d.versions.length && (spec.elev !== d.elev || spec.pal !== palKey(d) || spec.height !== d.height || specKey(spec) !== renderKey(d) || (spec.frames ?? "null") !== framesKey(d) || JSON.stringify(spec.cell ?? null) !== cellKey(d) || anglesChanged(d) || animsChanged(d))) out.push("sprite");
	if (!d.voxel && d.phase === "pick" && d.candPal != null && d.candPal !== palKey(d)) out.push("cands");
	return out;
}
const PANEL_ORDER = ["setup", "palette", "view", "size", "cands", "voxel", "sprite", "anim", "export"];
// Panels that appeared in the chat at least once (settings chips above the input)
export function reachedPanels(d) {
	const seen = new Set(d.thread.filter((m) => m.who === "panel").map((m) => m.panel));
	return PANEL_ORDER.filter((k) => seen.has(k));
}
export function redrawCands(d, text) {
	say(d, { who: "user", text, stage: "image", auto: true });
	realCands(d, text);
}
// Version numbers are never reused after deletion (so a "v3" left in the chat never points to another version)
export const nextVer = (d) => Math.max(d.verSeq ?? 0, d.versions.at(-1)?.n ?? 0) + 1;
export const verLabel = (v) => v.name || v.note;
export function addVersion(d, note, src) {
	const spec = { elev: d.elev, angles: [...d.angles], viewPreset: d.viewPreset ?? null, pal: palKey(d), height: d.height, renderer: d.renderer ?? "app", renderOpt: d.renderOpt ?? null, light: d.light || null, shading: shadingOf(d), render: renderKey(d), frames: framesKey(d), cell: cellOf(d), anims: [...d.anims] };
	const n = nextVer(d);
	d.verSeq = n;
	d.versions.push({ n, at: Date.now(), note, src, cost: null, maps: ASSETS.has(`${src}:nm`), spec });
	d.current = n;
	d.viewing = null;
	say(d, { who: "system", text: t("Version v{n}: {note}", { n, note }), version: n });
	touch(d);
	return n;
}

// Creating stops at each step and waits for the user: candidate images → (pick) → voxels → (confirm) → animations · version
// d.phase: "pick" (time to pick a candidate) · "voxel" (time to check the voxels) · null
export const animList = (d) => d.anims.map((a) => animLabel(d, a)).join(" · ");
export const isStd8 = (d) => d.angles.length === 8 && d.angles.every((a, i) => a === i * 45);
export const voxelAsk = (d) =>
	d.model
		? t('Drag in the center view to rotate the model and check its shape (the corner shows the actual sprite at the current angle). Set the export directions and size in the voxel panel (view angle: {view}, so the directions are set to {dirs}). When it is ready, click "Use these directions". To fix something, describe it or mark it on the model.', { view: viewName(d.elev), dirs: dirSummary(d) })
		: t('I made the voxel model. Rotate it in the voxel panel and choose the directions to export as sprites (view angle: {view}, so the directions are set to {dirs}). You can also change the size here. When it is ready, click "Use these directions". To fix something in the model, describe it or mark it on the canvas.', { view: viewName(d.elev), dirs: dirSummary(d) });
export const dirSummary = (d) => (isStd8(d) ? t("8 directions") : d.angles.length === 2 && d.angles.includes(90) && d.angles.includes(270) ? t("left and right") : t("{n} directions", { n: d.angles.length }));
export function startCreate(d) {
	d.created = true;
	touch(d);
	realCands(d);
}
// Picking a candidate builds the voxels, then stops
export const startVoxel = (d, i) => realVoxel(d, i);
// After the height is changed in the voxel panel, the refit button rebuilds the voxels at that height
export function refitVoxel(d) {
	if (d.job || !d.voxel) return;
	say(d, { who: "user", text: t("Change the size to {h}px.", { h: d.height }), stage: "voxel", auto: true });
	realVoxelFix(d, "", [], `The height was changed to ${d.height}px. Refit model.mjs to ${d.height} cells tall (keep proportions · features · parts).`);
}
// Export directions: sheet key and export name (nearest of 8 directions; if two share a slot, the key itself)
export const exportDirs = (d) => d.angles.map((a) => ({ angle: a, key: dirKeyOf(a), name: d.angles.filter((b) => slotOf(b) === slotOf(a)).length > 1 ? dirKeyOf(a) : slotOf(a) }));
export const viewName = (e) => (Math.abs(e) <= 5 ? t("Side view") : e >= 80 ? t("Top-down") : e <= -80 ? t("From below") : e >= 20 && e <= 45 ? t("Quarter view {e}°", { e }) : e > 0 ? t("Looking down {e}°", { e }) : t("Looking up {e}°", { e: -e }));
// Confirming the voxels opens the sprite settings (height · directions · animations). Initial directions follow the view angle
export function openSprite(d) {
	say(d, { who: "user", text: t("Export at {h}px · {dirs}.", { h: d.height, dirs: dirSummary(d) }), stage: "voxel", auto: true });
	d.phase = "sprite";
	say(d, { who: "agent", text: t('Which animations should I make? For an object that does not move, choose "None" and I will export one image per direction.'), auto: true });
	openPanel(d, "sprite");
	// The sprite settings (animations · frames · rendering) live in the animation stage
	d.stage = "anim";
	touch(d);
	renderAll();
}
// Make the animations per the sprite settings and produce a version
export const startAnim = (d) => realAnim(d);
// Feedback mid-step: redo only that step and stop again
export function startStepFeedback(d) {
	const text = d.draft.trim();
	const marks = d.marks.splice(0);
	say(d, { who: "user", text, marks, stage: d.phase === "pick" ? "image" : "voxel" });
	d.draft = "";
	if (d.phase === "pick") realCands(d, text || markText(marks));
	else realVoxelFix(d, text, marks);
}
export function startFeedback(d) {
	const text = d.draft.trim();
	const marks = d.marks.splice(0);
	const target = d.target;
	say(d, { who: "user", text, marks, stage: target, version: d.viewing ?? d.current });
	d.draft = "";
	realFeedback(d, text, marks);
}


// ---------- Agent · image engine ----------
// Settings: app-wide defaults + per-document overrides (from the tools panel in the chat)
export const SETTINGS_KEY = "zoetropixel-settings";
export const settings = { agent: "claude", engine: "codex", ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") };
export const saveSettings = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
export const effAgent = (d) => d?.engineOverride?.agent ?? settings.agent;
export const effEngine = (d) => d?.engineOverride?.engine ?? settings.engine;
export const AGENT_LABEL = AGENT_NAMES;

// Work folder: <app data>/work/<document work id>. Agent instructions · tools are rewritten on every launch
export async function workDir(d) {
	d.workId ??= crypto.randomUUID();
	const dir = (await join(await appDataDir(), "work", d.workId)).replace(/\\/g, "/");
	await io.ensureDir(`${dir}/tools`);
	await io.ensureDir(`${dir}/cands`);
	await Promise.all([io.writeText(`${dir}/AGENT.md`, AGENT_MD), io.writeText(`${dir}/tools/studio.mjs`, STUDIO_MJS), io.writeText(`${dir}/tools/voxel.js`, VOXEL_JS)]);
	if (d.modelSrc) await io.writeText(`${dir}/model.mjs`, d.modelSrc);
	// Work folders unused for a while are cleaned up at startup: put back the images the agent reads, from the project file
	const restore = [...d.cands.map((i) => [`cands/cand-${i + 1}.png`, candKey(i, d)]), ...(d.concept != null ? [["concept.png", candKey(d.concept, d)]] : [])];
	for (const [file, key] of restore) if (ASSETS.has(key) && !(await io.exists(`${dir}/${file}`))) await io.writeBytes(`${dir}/${file}`, dataUrlBytes(ASSETS.get(key).url));
	return dir;
}
export const jobJson = (d, extra = {}) => JSON.stringify({ brief: d.brief, palette: d.palette?.colors ?? [], elev: d.elev, height: d.height, angles: d.angles, anims: d.anims, renderer: styleOf(d), light: lightOf(d), frames: d.frames ?? null, cell: cellOf(d), ...extra }, null, 1);
export const bytesToUrl = (bytes, type = "image/png") =>
	new Promise((res) => {
		const r = new FileReader();
		r.onload = () => res(r.result);
		r.readAsDataURL(new Blob([bytes], { type }));
	});
export const dataUrlBytes = (url) => Uint8Array.from(atob(url.split(",")[1]), (c) => c.charCodeAt(0));
export function rgbaUrl(w, h, data) {
	const cv = Object.assign(document.createElement("canvas"), { width: w, height: h });
	cv.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(data), w, h), 0, 0);
	return cv.toDataURL("image/png");
}

// model.mjs → model data (in a worker)
export let worker = null;
export let workerSeq = 0;
export const workerWait = new Map();
export function buildModelSrc(src, palette, sheet = null, frames = null) {
	if (!worker) {
		worker = new ModelWorker();
		worker.onmessage = (e) => {
			const w = workerWait.get(e.data.id);
			workerWait.delete(e.data.id);
			e.data.error ? w?.rej(new Error(e.data.error)) : w?.res(e.data.sheet ?? e.data.model);
		};
	}
	const id = ++workerSeq;
	return new Promise((res, rej) => {
		workerWait.set(id, { res, rej });
		worker.postMessage({ id, src, palette, frames, ...(sheet ? { op: "sheet", sheet } : {}) });
		setTimeout(() => workerWait.has(id) && (workerWait.delete(id), rej(new Error(t("model.mjs did not finish within 10 seconds")))), 10000);
	});
}
export async function loadModel(d, dir) {
	const src = await io.readText(`${dir}/model.mjs`);
	d.model = await buildModelSrc(src, d.palette?.colors ?? [], null, d.frames ?? null);
	d.modelSrc = src;
	d.voxel = true;
	d._turn = null;
}
// Live preview: each time the agent writes model.mjs, update only the 3D view. loadModel sets the version · modelSrc when the task ends
function liveModel(d, job, dir) {
	if (!job.live) return;
	const seq = (job.liveSeq = (job.liveSeq ?? 0) + 1);
	io.readText(`${dir}/model.mjs`)
		.then((src) => buildModelSrc(src, d.palette?.colors ?? [], null, d.frames ?? null))
		.then((m) => {
			if (!job.live || d.job !== job || seq !== job.liveSeq) return;
			d.model = m;
			d.voxel = true;
			renderAll();
		})
		.catch(() => {}); // a half-edited file may not run → keep the previous model
}
// Outline: the palette's darkest color (palettes keep their own order, so the first color is not always dark)
const luma = (c) => { const n = parseInt(c.slice(1), 16); return 0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255); };
export const outlineColor = (d) => (d.palette?.colors?.length ? d.palette.colors.reduce((a, b) => (luma(b) < luma(a) ? b : a)) : "#1b1726");
// Draw a sprite sheet from the current model as a new version
export function renderVersion(d, note) {
	const sheet = renderSheet(d.model, { angles: d.angles, elev: d.elev, height: d.height, anims: d.anims, palette: d.palette?.colors ?? null, outline: outlineColor(d), style: styleOf(d), lightDir: lightOf(d), maps: true, cell: cellOf(d) });
	const n = nextVer(d);
	const key = `${d.workId}:v${n}`;
	// Stored wrapped into rows: one long row of many directions × animations can pass the canvas width limit and break the image
	const m = sheet.meta;
	const meta = { ...m, cols: packCols(m.w, m.frames) };
	const { width, height } = sheetSize(meta);
	const url = (row) => rgbaUrl(width, height, toGrid(row, m.w, m.h, m.frames, meta.cols));
	addAsset(key, url(sheet.data), meta);
	// For export: unshaded color · normal map (same layout)
	addAsset(`${key}:alb`, url(sheet.albedo), meta);
	addAsset(`${key}:nm`, url(sheet.normal), meta);
	if (!d.anims.length || !d.anims.includes(d.view.anim)) d.view.anim = d.anims[0] ?? "idle";
	if (!d.angles.some((a) => slotOf(a) === d.view.dir)) d.view.dir = slotOf(d.angles[0] ?? 0);
	addVersion(d, note, key);
	return n;
}
export const markText = (marks) => (marks.length ? `\nMarks (places the user clicked on screen):\n${marks.map((m, i) => `${i + 1}. ${m.label}`).join("\n")}` : "");

// One task: records steps · stop · final message in the chat
export async function realJob(d, kind, stage, body) {
	const job = { kind, steps: [], stage, started: Date.now(), procs: new Set(), cancelled: false, cost: 0 };
	job.before = snapshot(d, kind);
	d.job = job;
	d.follow = true;
	if (stage) d.stage = stage;
	renderAll();
	const ctx = {
		dir: null,
		step(label, st) {
			if (job.cancelled) throw Object.assign(new Error("Pause"), { cancelled: true });
			if (label) job.steps.push({ t: Date.now(), label });
			if (st) {
				job.stage = st;
				if (d.follow) d.stage = st;
			}
			renderAll();
		},
		async agent(prompt) {
			const backend = effAgent(d);
			if (d.agentSession?.backend !== backend) d.agentSession = null;
			job.live = true;
			const r = await runAgent({ backend, cwd: ctx.dir, prompt: `${prompt}\n\n${replyRule()}`, session: d.agentSession?.id, onStep: (l) => !job.cancelled && ctx.step(l), onFile: (f) => /(^|[\\/])model\.mjs$/.test(f) && liveModel(d, job, ctx.dir), onStart: (id) => job.procs.add(id) }).finally(() => (job.live = false));
			if (job.cancelled) throw Object.assign(new Error("Pause"), { cancelled: true });
			if (r.session) d.agentSession = { backend, id: r.session };
			job.cost += r.cost ?? 0;
			return r;
		},
		async image(prompt, out) {
			const r = await genImage({ engine: effEngine(d), cwd: ctx.dir, prompt, out, onStart: (id) => job.procs.add(id) });
			if (job.cancelled) throw Object.assign(new Error("Pause"), { cancelled: true });
			return r;
		},
	};
	try {
		ctx.dir = await workDir(d);
		const final = await body(ctx);
		if (job.cancelled) return restoreJob(d, job);
		job.before = null;
		d.job = null;
		// A task with nothing to tell (null) leaves only its log
		say(d, { who: "agent", text: final ?? "", auto: final == null, cost: job.cost ? +job.cost.toFixed(2) : null, log: job.steps });
		if (d.id !== S.active) toast(t("{name}: The agent finished the task.", { name: fileName(d) }), { label: t("View"), run: () => activate(d.id) });
	} catch (err) {
		restoreJob(d, job);
		if (job.cancelled || err.cancelled) return;
		d.job = null;
		say(d, { who: "system", text: t("The task stopped: {msg}", { msg: err.message ?? err }), log: job.steps, error: true });
	} finally {
		touch(d);
		renderAll();
	}
}

export const readJson = async (p) => JSON.parse((await io.readText(p)).replace(/^\uFEFF/, ""));
export const candPrompt = (d, feedback) =>
	`Read AGENT.md first. Task: candidate image prompts.
Decide on 4 looks that each interpret the job.json description ("${d.brief}") differently, and write English prompts for the image engine to prompts.json as a JSON array of 4 items [{"prompt": "..."}].
Put these in each prompt: single subject, front view facing the viewer, centered, plain light background, pixel art game sprite, simple readable shapes, flat colors${d.palette ? `, limited palette using only these colors: ${d.palette.colors.join(" ")}` : ""}.
Draw exactly what the description says; do not add anything it does not mention.
The sprite height is small at ${d.height}px. Have it drawn with big chunks and a clear silhouette that read even at that size.${d.cands.length ? `\nThere are already ${d.cands.length} candidate images (cand-*.png in cands/). The user wants to keep them and see more. Choose new looks that do not overlap the existing ones.` : ""}${feedback ? `\nUser's words (apply these): ${feedback}` : ""}
Also write title.txt: a short title for this file (1 to 3 words) in the language of the description.
Do not make images. Write only prompts.json and title.txt, then reply with a single word: "Done".`;
export const pickPrompt = (nums) => `Task: pick a candidate. Open all the candidate images ${nums.map((n) => `cands/cand-${n}.png`).join(", ")}, weigh the description · palette · how readable each is at a small height, choose one, and write {"suggest": number (one of ${nums.join(", ")}), "why": "one sentence on why you chose it, in the same language as your reply"} to pick.json. Reply in 2–3 sentences comparing the candidates, ending by asking the user to choose in the candidates panel.`;

// Candidate images: agent writes prompts → engine draws (in parallel) → agent recommends
export function realCands(d, feedback) {
	realJob(d, "create", "image", async (x) => {
		x.step(t("Prepare work folder · settings"), "image");
		await requireEngine(effEngine(d));
		await io.writeText(`${x.dir}/job.json`, jobJson(d, { feedback: feedback ?? null }));
		x.step(t("{agent}: write candidate prompts", { agent: t(AGENT_LABEL[effAgent(d)]) }));
		await x.agent(candPrompt(d, feedback));
		// Short title for an unsaved file the user has not renamed
		const title = await io.readText(`${x.dir}/title.txt`).then((s) => tempTitle(s.replace(/^\uFEFF/, "").split("\n")[0]), () => "");
		if (title && !d.path && d.name === d.autoName) (d.name = title), (d.autoName = title), renderAll();
		const prompts = (await readJson(`${x.dir}/prompts.json`)).map((p) => p.prompt ?? p).filter(Boolean).slice(0, 4);
		if (!prompts.length) throw new Error(t("prompts.json has no prompts"));
		const round = (d.candRound = (d.candRound ?? 0) + 1);
		// Keep earlier candidates and append: numbers · file names continue on
		const base = d.cands.length ? Math.max(...d.cands) + 1 : 0;
		const before = d.cands.length;
		d.candKeys = { ...d.candKeys };
		d.candTarget = before + prompts.length;
		// Numbers being drawn this round: each keeps its own slot in the panel, whatever order the images arrive in
		d.candPending = prompts.map((_, k) => base + k);
		d.candPal = palKey(d);
		d.concept = null;
		d.candSel = null;
		d.generating = true;
		openPanel(d, "cands");
		x.step(t("{engine}: draw {n} candidates (in parallel)", { engine: t(ENGINE_NAMES[effEngine(d)]), n: prompts.length }));
		const done = await Promise.allSettled(
			prompts.map(async (p, k) => {
				const i = base + k;
				const out = `${x.dir}/cands/cand-${i + 1}.png`;
				await x.image(p, out);
				const key = `${d.workId}:c${round}-${i + 1}`;
				addAsset(key, await bytesToUrl(await io.readBytes(out)));
				d.candKeys[i] = key;
				d.cands = [...d.cands, i].sort((a, b) => a - b);
				x.step(t("Received candidate {n}", { n: i + 1 }));
			}),
		);
		d.generating = false;
		const fresh = d.cands.filter((i) => i >= base);
		if (!fresh.length) throw new Error(t("No candidate image was received: {reason}", { reason: done.find((r) => r.status === "rejected")?.reason?.message ?? "" }));
		x.step(t("{agent}: review candidates · choose a recommendation", { agent: t(AGENT_LABEL[effAgent(d)]) }));
		const r = await x.agent(pickPrompt(d.cands.map((i) => i + 1)));
		const pick = await readJson(`${x.dir}/pick.json`).catch(() => ({}));
		const s = (Number(pick.suggest) || 0) - 1;
		d.suggest = d.cands.includes(s) ? s : fresh[0];
		d.why = pick.why ?? "";
		d.candSel = d.suggest;
		d.phase = "pick";
		const failed = done.filter((r) => r.status === "rejected").length;
		return `${r.text}${failed ? ` ${t("(The engine failed to make {n} images.)", { n: failed })}` : ""}`;
	});
}

export const modelPrompt = (d) => `Task: voxel model. The user chose concept.png as the reference image. Open it and make model.mjs following AGENT.md.
Height about ${d.height} cells, face toward z+.${cellAsk(d)} Following "Splitting into layers" in AGENT.md, write layers.md first, then split the parts (pivots at joints). Do not add animations yet.
${animsJsonRule}
Make node tools/studio.mjs check show no warnings, make preview.png with node tools/studio.mjs preview, open it, compare it with the reference image per direction, and revise at least three times.
Reply: 2 sentences on what you made and where the user should look. Do not mention the check tool · warnings · files.`;
// Motions that would suit this model, offered in the animation stage (none selected)
const animsJsonRule = `Also write anims.json: a JSON array of 3 to 6 motions for a game sprite that suit this subject and its parts, [{"id": "lowercase_english_id", "name": "short name in the language of your reply", "desc": "one sentence on the motion, same language"}]. Do not add them to model.mjs.`;
async function readSuggest(d, dir) {
	const list = await readJson(`${dir}/anims.json`).catch(() => null);
	if (!Array.isArray(list)) return;
	d.animSuggest = list
		.filter((x) => x && /^[a-z][a-z0-9_]{0,31}$/.test(x.id) && x.name)
		.slice(0, 8)
		.map((x) => ({ id: x.id, name: String(x.name).slice(0, 24), desc: String(x.desc ?? "").slice(0, 200) }));
}
// For a model made before suggestions existed, or to ask again
export function realSuggestAnims(d) {
	// Suggesting does not move the pipeline: keep the step it was on (realJob clears it)
	const phase = d.phase;
	realJob(d, "anims", null, async (x) => {
		x.step(t("{agent}: suggest motions", { agent: t(AGENT_LABEL[effAgent(d)]) }));
		await x.agent(`Task: suggest motions. Look at concept.png and model.mjs. ${animsJsonRule} Do not change any other file. Reply with a single word: "Done".`);
		await readSuggest(d, x.dir);
		d.phase = phase;
		return null;
	});
}
export async function afterModel(d, x) {
	x.step(t("Load voxel model"), "voxel");
	await loadModel(d, x.dir);
	await readSuggest(d, x.dir);
	d.fitHeight = d.height; // the height this model was built for
	d.phase = "voxel";
	openPanel(d, "voxel");
}
export function realVoxel(d, i) {
	say(d, { who: "user", text: t("Use candidate {n} as the reference image.", { n: i + 1 }), stage: "image", auto: true });
	realJob(d, "voxel", "voxel", async (x) => {
		d.concept = i;
		d.why = i === d.suggest ? d.why : t("Chosen by the user");
		d.candSel = null;
		say(d, { who: "system", text: t("Reference image: candidate {n}", { n: i + 1 }) });
		await io.writeBytes(`${x.dir}/concept.png`, dataUrlBytes(ASSETS.get(candKey(i, d)).url));
		await io.writeText(`${x.dir}/job.json`, jobJson(d, { stage: "model" }));
		x.step(t("{agent}: build voxel model", { agent: t(AGENT_LABEL[effAgent(d)]) }), "voxel");
		const r = await x.agent(modelPrompt(d));
		await afterModel(d, x);
		return `${r.text}\n\n${voxelAsk(d)}`;
	});
}
export function realVoxelFix(d, text, marks, note) {
	realJob(d, "voxel", "voxel", async (x) => {
		await io.writeText(`${x.dir}/job.json`, jobJson(d, { stage: "model", feedback: text, marks: marks.map((m) => m.label) }));
		x.step(t("{agent}: fix voxel model", { agent: t(AGENT_LABEL[effAgent(d)]) }), "voxel");
		const r = await x.agent(`Task: fix the voxel model. ${note ?? `User's words: ${text || "(no message)"}`}${markText(marks)}
Fix model.mjs, verify with check · preview, then reply in 2 sentences on what you changed.`);
		await afterModel(d, x);
		return `${r.text}\n\n${voxelAsk(d)}`;
	});
}
export function realAnim(d) {
	const still = !d.anims.length;
	say(d, { who: "user", text: t("Make the sprite at {h}px · {dirs} directions · {anims}.", { h: d.height, dirs: d.angles.length, anims: still ? t("Still image") : animList(d) }), stage: "anim", auto: true });
	realJob(d, "anim", "anim", async (x) => {
		await io.writeText(`${x.dir}/job.json`, jobJson(d));
		let text = "";
		if (!still) {
			x.step(t("{agent}: make animations ({anims})", { agent: t(AGENT_LABEL[effAgent(d)]), anims: animList(d) }), "anim");
			const r = await x.agent(`Task: animations. Add the animations ${d.anims.map((a) => `${a} (${animLabel(d, a)}: ${animDesc(d, a)}${timingAsk(d.frames, a) ? `; ${timingAsk(d.frames, a)}` : ""})`).join(", ")} to model.mjs with k.anim (refine them if they already exist). For an id not in the default list of AGENT.md, pass the given name and description as name and desc. Where frames · fps · loop time are given for an animation, the user set them: use exactly those in its k.anim options (loop time = frames / fps). Do not change the shape.
For each animation, make an image with node tools/studio.mjs preview <anim>, open it, check that it loops seamlessly · that no parts come apart or poke through, and fix it.${cellAsk(d)} Reply: one sentence per animation.`);
			text = r.text;
			x.step(t("Reload model"), "anim");
			await loadModel(d, x.dir);
			const miss = d.anims.filter((a) => !d.model.anims[a]);
			if (miss.length) text += ` ${t("(Left out because the model has no animation for: {anims}.)", { anims: miss.map((a) => animLabel(d, a)).join(" · ") })}`;
		}
		x.step(t("Draw sprites"), "anim");
		const n = renderVersion(d, d.versions.length ? t("{h}px · {dirs} directions · {anims}", { h: d.height, dirs: d.angles.length, anims: still ? t("Still") : animList(d) }) : t("First version"));
		if (still) (d.view.frame = 0), (d.view.playing = false);
		openPanel(d, "anim");
		return `${text ? `${text}\n\n` : ""}${still ? t("Made version v{n}: still image, {dirs} directions, height {h}px.", { n, dirs: d.angles.length, h: d.height }) : t("Made version v{n}: animations {anims}, {dirs} directions, height {h}px.", { n, anims: animList(d), dirs: d.angles.length, h: d.height })}`;
	});
}
export function realFeedback(d, text, marks) {
	realJob(d, "feedback", "voxel", async (x) => {
		await io.writeText(`${x.dir}/job.json`, jobJson(d, { feedback: text, marks: marks.map((m) => m.label) }));
		x.step(t("{agent}: apply fixes", { agent: t(AGENT_LABEL[effAgent(d)]) }), "voxel");
		const r = await x.agent(`Task: fix the sprite. The user looked at version v${d.viewing ?? d.current} and said: ${text || "(no message)"}${markText(marks)}
Fix whatever is needed among shape · color · animation in model.mjs, and verify with check · preview (preview <anim> for an animation). If they want a new animation, add it following "New animations" in AGENT.md. Reply: 2 sentences on what you changed. If you added a new animation, also give its name and description.`);
		x.step(t("Reload model"), "voxel");
		const had = new Set(Object.keys(d.model?.anims ?? {}));
		await loadModel(d, x.dir);
		// New animations added through chat go straight into this version
		for (const a of Object.keys(d.model?.anims ?? {})) if (!had.has(a) && !d.anims.includes(a)) d.anims.push(a);
		x.step(t("Draw sprites"), "anim");
		renderVersion(d, t("Fix: {what}", { what: text.slice(0, 24) || t("{n} marks", { n: marks.length }) }));
		openPanel(d, "anim");
		return r.text;
	});
}

// ---------- Setup before creating: one form (description · palette · view angle · size) ----------
// Everything stays editable until the candidates are made; after that the same settings are in the image stage
// A random subject: the app combines subject · setting · mood drawn from the lists in suggest.js (no agent call)
export function realSuggestBrief(d) {
	if (d.created || d.job) return;
	claimBlank(d);
	d.brief = randomBrief(lang);
	touch(d);
	renderAll();
}
// File-safe, short: the first words of the description
export function tempTitle(text) {
	const s = text.replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim();
	if (s.length <= 24) return s || t("Untitled");
	const cut = s.slice(0, 24);
	return (cut.lastIndexOf(" ") > 8 ? cut.slice(0, cut.lastIndexOf(" ")) : cut).trim();
}
export function setBrief(d, text) {
	if (d.created) return;
	claimBlank(d);
	d.brief = text;
	touch(d);
}
export function startFromForm(d) {
	if (d.created || d.job || !d.brief.trim()) return;
	claimBlank(d);
	d.brief = d.brief.trim();
	// The description is what the user typed, so it stays in the history
	say(d, { who: "user", text: d.brief, stage: "image" });
	// Initial directions follow the view angle; adjusted later while checking the voxels
	if (!d.spriteSet) (d.angles = Math.abs(d.elev) <= 5 ? [90, 270] : evenAngles(8, 0)), (d.dirs = d.angles.length);
	d.setupStep = null;
	// A temporary title from the description until the file is saved (the agent gives a shorter one with the candidates)
	if (!d.path) (d.name = tempTitle(d.brief)), (d.autoName = d.name);
	for (const k of ["palette", "view", "size"]) openPanel(d, k);
	startCreate(d);
}
const HEX = /^#[0-9a-f]{6}$/i;
export const palettePrompt = (text) => `Task: palette. The user described the palette they want: "${text}". Read the brief in job.json for context.
Write palette.json as {"name": "short palette name", "colors": ["#rrggbb", ...]}. Use the number of colors the user asked for; otherwise 12 (2 to 32 allowed). Order the colors from dark to light, include a dark outline color first, and make sure the colors work for small pixel-art sprites (clear value steps, a few hue ramps).
Do not draw anything. Reply in 1–2 sentences about the palette.`;
// Palette from words: the agent writes palette.json, then the user confirms it in the palette panel
export function realPalette(d, text) {
	realJob(d, "palette", null, async (x) => {
		await io.writeText(`${x.dir}/job.json`, jobJson(d, { feedback: text }));
		x.step(t("{agent}: make a palette", { agent: t(AGENT_LABEL[effAgent(d)]) }));
		const r = await x.agent(palettePrompt(text));
		const p = await readJson(`${x.dir}/palette.json`);
		const colors = (Array.isArray(p.colors) ? p.colors : []).map((c) => String(c).trim()).filter((c) => HEX.test(c)).map((c) => c.toLowerCase()).slice(0, 32);
		if (colors.length < 2) throw new Error(t("palette.json has no usable colors"));
		d.palette = { name: String(p.name || text).slice(0, 40), colors };
		if (d.created) openPanel(d, "palette");
		return r.text;
	});
}
// If the text asks for a tool rather than a fix, open that panel (mock: decided by keywords)
export function askedPanel(text) {
	if (/내보내|\bexport/i.test(text)) return "export";
	if (!/(보여|열어|보자|볼래|보기|\bshow\b|\bopen\b|let me see)/i.test(text)) return null;
	if (/후보|그림|candidate|image|picture/i.test(text)) return "cands";
	if (/복셀|모델|voxel|model/i.test(text)) return "voxel";
	if (/동작|재생|방향|프레임|animation|play|direction|frame/i.test(text)) return "anim";
	return null;
}
