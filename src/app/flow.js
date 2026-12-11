// Create flow: setup steps (palette → view angle → size) · agent steps
import * as io from "./io.js";
import { appDataDir, join } from "@tauri-apps/api/path";
import { runAgent, genImage, kill as killProc, AGENT_NAMES, ENGINE_NAMES, requireEngine } from "./agent.js";
import { render as renderVoxel, renderSheet } from "./voxel.js";
import ModelWorker from "./model-worker.js?worker";
import AGENT_MD from "../agent/AGENT.md?raw";
import STUDIO_MJS from "../agent/studio.mjs?raw";
import VOXEL_JS from "./voxel.js?raw";
import { ASSETS, animDesc, animLabel, S, dirKeyOf, slotOf, addAsset, verAnims, candKey, h, library, palCopy } from "./state.js";
import { activate, evenAngles, fileName, touch } from "./files.js";
import { renderAll, side, step } from "./view.js";
import { toast } from "./main.js";
import { t, lang } from "../i18n/i18n.js";
const LANG_NAME = { en: "English", ko: "Korean" };
const replyRule = () => `Reply to the user in the language they write in (the user's last message, the brief in job.json, or their feedback). If there is no user text to go by, use ${LANG_NAME[lang]}.`;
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
	else if (d.versions.length && (spec.elev !== d.elev || spec.pal !== palKey(d) || spec.height !== d.height || specKey(spec) !== renderKey(d) || (spec.frames ?? "null") !== framesKey(d) || anglesChanged(d) || animsChanged(d))) out.push("sprite");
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
	say(d, { who: "user", text, stage: "image" });
	realCands(d, text);
}
// Version numbers are never reused after deletion (so a "v3" left in the chat never points to another version)
export const nextVer = (d) => Math.max(d.verSeq ?? 0, d.versions.at(-1)?.n ?? 0) + 1;
export const verLabel = (v) => v.name || v.note;
export function addVersion(d, note, src) {
	const spec = { elev: d.elev, angles: [...d.angles], viewPreset: d.viewPreset ?? null, pal: palKey(d), height: d.height, renderer: d.renderer ?? "app", renderOpt: d.renderOpt ?? null, light: d.light || null, shading: shadingOf(d), render: renderKey(d), frames: framesKey(d), anims: [...d.anims] };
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
	say(d, { who: "user", text: t("Change the size to {h}px.", { h: d.height }), stage: "voxel" });
	realVoxelFix(d, "", [], `The height was changed to ${d.height}px. Refit model.mjs to ${d.height} cells tall (keep proportions · features · parts).`);
}
// Export directions: sheet key and export name (nearest of 8 directions; if two share a slot, the key itself)
export const exportDirs = (d) => d.angles.map((a) => ({ angle: a, key: dirKeyOf(a), name: d.angles.filter((b) => slotOf(b) === slotOf(a)).length > 1 ? dirKeyOf(a) : slotOf(a) }));
export const viewName = (e) => (Math.abs(e) <= 5 ? t("Side view") : e >= 80 ? t("Top-down") : e <= -80 ? t("From below") : e >= 20 && e <= 45 ? t("Quarter view {e}°", { e }) : e > 0 ? t("Looking down {e}°", { e }) : t("Looking up {e}°", { e: -e }));
// Confirming the voxels opens the sprite settings (height · directions · animations). Initial directions follow the view angle
export function openSprite(d) {
	say(d, { who: "user", text: t("Export at {h}px · {dirs}.", { h: d.height, dirs: dirSummary(d) }), stage: "voxel" });
	d.phase = "sprite";
	say(d, { who: "agent", text: t('Which animations should I make? For an object that does not move, choose "None" and I will export one image per direction.') });
	openPanel(d, "sprite");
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
export const jobJson = (d, extra = {}) => JSON.stringify({ brief: d.brief, palette: d.palette?.colors ?? [], elev: d.elev, height: d.height, angles: d.angles, anims: d.anims, renderer: styleOf(d), light: lightOf(d), frames: d.frames ?? null, ...extra }, null, 1);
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
export const outlineColor = (d) => d.palette?.colors?.[0] ?? "#1b1726";
// Draw a sprite sheet from the current model as a new version
export function renderVersion(d, note) {
	const sheet = renderSheet(d.model, { angles: d.angles, elev: d.elev, height: d.height, anims: d.anims, palette: d.palette?.colors ?? null, outline: outlineColor(d), style: styleOf(d), lightDir: lightOf(d), maps: true });
	const n = nextVer(d);
	const key = `${d.workId}:v${n}`;
	addAsset(key, rgbaUrl(sheet.width, sheet.height, sheet.data), sheet.meta);
	// For export: unshaded color · normal map (same layout)
	addAsset(`${key}:alb`, rgbaUrl(sheet.width, sheet.height, sheet.albedo), sheet.meta);
	addAsset(`${key}:nm`, rgbaUrl(sheet.width, sheet.height, sheet.normal), sheet.meta);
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
		say(d, { who: "agent", text: final, cost: job.cost ? +job.cost.toFixed(2) : null, log: job.steps });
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
Put these in each prompt: single subject, full body, front view facing the viewer, centered, plain light background, pixel art game sprite, simple readable shapes, flat colors${d.palette ? `, limited palette using only these colors: ${d.palette.colors.join(" ")}` : ""}.
The sprite height is small at ${d.height}px. Have it drawn with big chunks · a clear silhouette · a big head that read even at that size.${d.cands.length ? `\nThere are already ${d.cands.length} candidate images (cand-*.png in cands/). The user wants to keep them and see more. Choose new looks that do not overlap the existing ones.` : ""}${feedback ? `\nUser's words (apply these): ${feedback}` : ""}
Do not make images. Write only prompts.json, then reply with a single word: "Done".`;
export const pickPrompt = (nums) => `Task: pick a candidate. Open all the candidate images ${nums.map((n) => `cands/cand-${n}.png`).join(", ")}, weigh the description · palette · how readable each is at a small height, choose one, and write {"suggest": number (one of ${nums.join(", ")}), "why": "one sentence on why you chose it, in the same language as your reply"} to pick.json. Reply in 2–3 sentences comparing the candidates, ending by asking the user to choose in the candidates panel.`;

// Candidate images: agent writes prompts → engine draws (in parallel) → agent recommends
export function realCands(d, feedback) {
	realJob(d, "create", "image", async (x) => {
		x.step(t("Prepare work folder · settings"), "image");
		await requireEngine(effEngine(d));
		await io.writeText(`${x.dir}/job.json`, jobJson(d, { feedback: feedback ?? null }));
		x.step(t("{agent}: write candidate prompts", { agent: t(AGENT_LABEL[effAgent(d)]) }));
		await x.agent(candPrompt(d, feedback));
		const prompts = (await readJson(`${x.dir}/prompts.json`)).map((p) => p.prompt ?? p).filter(Boolean).slice(0, 4);
		if (!prompts.length) throw new Error(t("prompts.json has no prompts"));
		const round = (d.candRound = (d.candRound ?? 0) + 1);
		// Keep earlier candidates and append: numbers · file names continue on
		const base = d.cands.length ? Math.max(...d.cands) + 1 : 0;
		const before = d.cands.length;
		d.candKeys = { ...d.candKeys };
		d.candTarget = before + prompts.length;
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
Height about ${d.height} cells, face toward z+. Following "Splitting into layers" in AGENT.md, write layers.md first, then split the parts (pivots at joints). Do not add animations yet.
Make node tools/studio.mjs check show no warnings, make preview.png with node tools/studio.mjs preview, open it, compare it with the reference image per direction, and revise at least three times.
Reply: 2 sentences on what you made and where the user should look. Do not mention the check tool · warnings · files.`;
export async function afterModel(d, x) {
	x.step(t("Load voxel model"), "voxel");
	await loadModel(d, x.dir);
	d.fitHeight = d.height; // the height this model was built for
	d.phase = "voxel";
	openPanel(d, "voxel");
}
export function realVoxel(d, i) {
	say(d, { who: "user", text: t("Use candidate {n} as the reference image.", { n: i + 1 }), stage: "image" });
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
	say(d, { who: "user", text: t("Make the sprite at {h}px · {dirs} directions · {anims}.", { h: d.height, dirs: d.angles.length, anims: still ? t("Still image") : animList(d) }), stage: "anim" });
	realJob(d, "anim", "anim", async (x) => {
		await io.writeText(`${x.dir}/job.json`, jobJson(d));
		let text = "";
		if (!still) {
			x.step(t("{agent}: make animations ({anims})", { agent: t(AGENT_LABEL[effAgent(d)]), anims: animList(d) }), "anim");
			const r = await x.agent(`Task: animations. Add the animations ${d.anims.map((a) => `${a} (${animLabel(d, a)}: ${animDesc(d, a)})`).join(", ")} to model.mjs with k.anim (refine them if they already exist). Do not change the shape.
For each animation, make an image with node tools/studio.mjs preview <anim>, open it, check that it loops seamlessly · that no parts come apart or poke through, and fix it. Reply: one sentence per animation.`);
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

// ---------- Setup steps before creating: palette → view angle → create. Asked one at a time ----------
export function askPalette(d) {
	d.setupStep = "palette";
	say(d, { who: "agent", text: t('Let\'s set the palette for "{brief}". Pick one from the library, make a new one, or choose "Free" and I will pick the colors. You can also type it (for example "PICO-8" or "dark forest 12 colors").', { brief: d.brief }) });
	openPanel(d, "palette");
}
export function confirmPalette(d) {
	if (d.created || d.job || d.setupStep !== "palette") return;
	say(d, { who: "user", text: d.palette ? t("Palette: {name} ({n} colors).", { name: t(d.palette.name), n: d.palette.colors.length }) : t("Palette: free.") });
	d.setupStep = "view";
	say(d, { who: "agent", text: t("Which view angle should I use? Choose side view (from the side), quarter view (from above at an angle), or top-down (from directly above), or give an angle. A view looking up from below uses a negative angle.") });
	openPanel(d, "view");
	touch(d);
	renderAll();
}
export function confirmView(d) {
	if (d.created || d.job || d.setupStep !== "view") return;
	say(d, { who: "user", text: t("View angle: {view}.", { view: viewName(d.elev) }) });
	// Initial directions follow the view angle; adjusted later while checking the voxels
	if (!d.spriteSet) (d.angles = Math.abs(d.elev) <= 5 ? [90, 270] : evenAngles(8, 0)), (d.dirs = d.angles.length);
	d.setupStep = "size";
	say(d, { who: "agent", text: t("What size (height in px) should it be? I will draw the candidates with shapes that stay readable at that size and set the voxel density to match. You can change it later while checking the voxels. It is {h}px now.", { h: d.height }) });
	openPanel(d, "size");
	touch(d);
	renderAll();
}
export function confirmSize(d) {
	if (d.created || d.job || d.setupStep !== "size") return;
	say(d, { who: "user", text: t("Height: {h}px.", { h: d.height }) });
	d.setupStep = null;
	startCreate(d);
}
export function setupSizeSay(d, text) {
	d.draft = "";
	const m = /(\d+)/.exec(text);
	if (!m) {
		say(d, { who: "user", text });
		say(d, { who: "agent", text: t("I could not read the size. Give a number (for example 32 or 24px).") });
		return renderAll();
	}
	// Typing a size does not start right away: it only sets the panel value; candidates are made when the button is pressed
	d.height = Math.max(8, Math.min(256, +m[1]));
	d.spriteSet = true;
	say(d, { who: "user", text });
	say(d, { who: "agent", text: t('Height set to {h}px. Press "Make candidates at this height" to make candidate images.', { h: d.height }) });
	touch(d);
	renderAll();
}
// Text typed at the palette step: a library name picks that palette, otherwise the agent makes one from the words
export function setupPaletteSay(d, text) {
	d.draft = "";
	if (/^(자유|알아서|아무거나|(?:free|any|anything|auto|you choose|your choice)\b)/i.test(text.trim())) return (d.palette = null), confirmPalette(d);
	// Library names match both the source name and the translated name
	const flat = (s) => s.toLowerCase().replace(/\s/g, "");
	const hit = library().find((p) => [p.name, t(p.name)].some((name) => flat(text).includes(flat(name))));
	if (hit) return (d.palette = palCopy(hit)), confirmPalette(d);
	say(d, { who: "user", text });
	realPalette(d, text);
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
		openPanel(d, "palette");
		return `${r.text}\n\n${t('Check it in the panel and click "Use this palette" if it works. To keep it in the library, save it in the palette editor.')}`;
	});
}
export function setupViewSay(d, text) {
	d.draft = "";
	const deg = /(-?\d+)\s*(?:도|°)?/.exec(text);
	const e = /횡|옆|사이드|side/i.test(text) ? 0 : /탑|위에서|바로 위|top/i.test(text) ? 90 : /쿼터|비스듬|quarter/i.test(text) ? 30 : /아래에서|올려|below|look(?:ing)? up/i.test(text) && !deg ? -30 : deg ? Math.max(-90, Math.min(90, +deg[1])) : null;
	if (e === null) {
		say(d, { who: "user", text });
		say(d, { who: "agent", text: t("I could not read the view angle. Say side view, quarter view, top-down, or an angle (for example 45 degrees).") });
		return renderAll();
	}
	d.elev = e;
	confirmView(d);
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
