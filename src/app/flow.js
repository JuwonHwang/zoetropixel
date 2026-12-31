// Create flow: setup steps (palette → view angle → size) · agent steps
import * as io from "./io.js";
import { appDataDir, join } from "@tauri-apps/api/path";
import { runAgent, genImage, kill as killProc, AGENT_NAMES, ENGINE_NAMES, requireEngine } from "./agent.js";
import AGENT_ENGINE_MD from "../agent/AGENT_ENGINE.md?raw";
import ASSET_MJS from "../agent/asset.mjs?raw";
import ZPX_MJS from "../agent/zpx.mjs?raw";
import KIT_MJS from "../engine/kit.mjs?raw";
import AUTHORING_MD from "../../docs/engine/authoring.md?raw";
import { workFiles } from "../agent/workfolder.mjs";
import { watchLive } from "./live.js";
// The hand-made example assets, for the agent to read in examples/
const EXAMPLES = Object.fromEntries(Object.entries(import.meta.glob("../../assets/src/*.mjs", { query: "?raw", import: "default", eager: true })).map(([p, text]) => [p.split("/").pop(), text]));
import * as proj from "./project.js";
import { ASSETS, animDesc, animLabel, S, dirKeyOf, slotOf, addAsset, verAnims, candKey, palCopy, BUILTIN_PALETTES, sidePair } from "./state.js";
import { activate, evenAngles, fileName, saveDoc, touch } from "./files.js";
import { planTiming } from "./timing.js";
import { renderAll } from "./view.js";
import { toast } from "./main.js";
import { t, lang, everyLang } from "../i18n/i18n.js";
import { randomBrief } from "./suggest.js";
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
export function stopJob(d, note = t("Stopped the task. The model and the motions finished before the stop are kept, and so is every version.")) {
	if (!d.job) return;
	// The engine project keeps what its finished stages committed; the board reads it back
	if (d.job.eng) proj.cancelJob(d, d.job.eng.id).then(renderAll, () => {});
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
// The sprite drawing settings of the sheet (outline, inner lines, tones), as compared between versions
export const styleKey = (d) => JSON.stringify(Object.fromEntries(Object.entries(d.spriteStyle ?? {}).sort()));
// Changes one sprite drawing setting (the studio's Sprite section); undefined goes back to the asset's own value.
// It is a sheet setting: the next version uses it and the asset is not edited
export function setSpriteStyle(d, k, v) {
	const s = { ...(d.spriteStyle ?? {}) };
	if (v === undefined) delete s[k];
	else s[k] = v;
	d.spriteStyle = s;
	touch(d);
	renderAll();
}
export const framesKey = (d) => JSON.stringify(d.frames ?? null);
// Requested loop settings of the motions { id: true | false }
export const loopsKey = (d) => JSON.stringify(d.loops && Object.keys(d.loops).length ? d.loops : null);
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
// Does the current version differ from what a new sheet would be: the asset (edited in the studio or by a fix)
// or the sheet settings. Without an asset there is nothing to draw a new sheet from (a file of an earlier 3D
// method before its model is made again)
export function enginePending(d) {
	const spec = specOf(d);
	if (!d.versions.length || !spec || !d.eng?.has_asset) return false;
	return (spec.snap != null && d.eng.head != null && spec.snap !== d.eng.head) || spec.elev !== d.elev || spec.pal !== palKey(d) || (spec.sty ?? "{}") !== styleKey(d) || spec.height !== d.height || (spec.frames ?? "null") !== framesKey(d) || (spec.loops ?? "null") !== loopsKey(d) || anglesChanged(d) || animsChanged(d);
}
export function redoList(d) {
	const out = [];
	if (enginePending(d)) out.push("sprite");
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
// n, snap: the version number and the asset snapshot come from Rust (project.rs), which keeps the same list
export function addVersion(d, note, src, n = nextVer(d), snap = null) {
	const spec = { elev: d.elev, angles: [...d.angles], viewPreset: d.viewPreset ?? null, pal: palKey(d), sty: styleKey(d), height: d.height, frames: framesKey(d), anims: [...d.anims], loops: loopsKey(d), snap };
	d.verSeq = n;
	d.versions.push({ n, at: Date.now(), note, src, cost: null, maps: ASSETS.has(`${src}:nm`), spec });
	d.current = n;
	d.viewing = null;
	say(d, { who: "system", text: t("Version v{n}: {note}", { n, note }), version: n });
	touch(d);
	// A drawn sheet is a point to come back to: the asset is written to its folder at once
	saveDoc(d).catch(() => {});
	return n;
}

// Creating waits for the user at the candidate images; Start then makes the model, the motions and the first version in one task
// d.phase: "pick" (time to pick a candidate) · "sprite" (the model exists, the sheet is not drawn yet) · null
export const animList = (d) => d.anims.map((a) => animLabel(d, a)).join(" · ");
export const isStd8 = (d) => d.angles.length === 8 && d.angles.every((a, i) => a === i * 45);
export const dirSummary = (d) => (isStd8(d) ? t("8 directions") : d.angles.length === 2 && d.angles.includes(90) && d.angles.includes(270) ? t("left and right") : t("{n} directions", { n: d.angles.length }));
export function startCreate(d) {
	d.created = true;
	touch(d);
	realCands(d);
}
// Export directions: sheet key and export name (nearest of 8 directions; if two share a slot, the key itself)
export const exportDirs = (d, angles = d.angles) => angles.map((a) => ({ angle: a, key: dirKeyOf(a), name: angles.filter((b) => slotOf(b) === slotOf(a)).length > 1 ? dirKeyOf(a) : slotOf(a) }));
// The directions a version was drawn with (its frames are tagged with them), not the settings changed since
export const verAngles = (d, v) => (v?.spec?.angles?.length ? v.spec.angles : d.angles);
export const viewName = (e) => (Math.abs(e) <= 5 ? t("Side view") : e >= 80 ? t("Top-down") : e <= -80 ? t("From below") : e >= 20 && e <= 45 ? t("Quarter view {e}°", { e }) : e > 0 ? t("Looking down {e}°", { e }) : t("Looking up {e}°", { e: -e }));
// Feedback mid-step: redo only that step and stop again
export function startStepFeedback(d) {
	const text = d.draft.trim();
	const marks = d.marks.splice(0);
	say(d, { who: "user", text, marks, stage: d.phase === "pick" ? "image" : "model" });
	d.draft = "";
	if (d.phase === "pick") realCands(d, text || markText(marks));
	else engineFix(d, text, marks);
}
export function startFeedback(d) {
	// A file of an earlier 3D method has versions and no model yet: there is no asset to change
	if (!d.voxel) return toast(t("No 3D model yet."));
	const text = d.draft.trim();
	const marks = d.marks.splice(0);
	const target = d.target;
	say(d, { who: "user", text, marks, stage: target, version: d.viewing ?? d.current });
	d.draft = "";
	engineFix(d, text, marks);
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
	// The agent's checks and previews run the engine of this app: tools/zpx.mjs starts this program with --zpx
	await io.ensureDir(`${dir}/docs`);
	await io.ensureDir(`${dir}/examples`);
	const bin = await proj.toolPath();
	const files = workFiles({ agentMd: AGENT_ENGINE_MD, authoringMd: AUTHORING_MD, kit: KIT_MJS, asset: ASSET_MJS, zpx: ZPX_MJS, examples: EXAMPLES });
	await Promise.all([...Object.entries(files).map(([f, text]) => io.writeText(`${dir}/${f}`, text)), io.writeText(`${dir}/tools/zpx.json`, JSON.stringify({ bin, pre: ["--zpx"] }))]);
	// Work folders unused for a while are cleaned up at startup: put back the images the agent reads, from the project file
	const restore = [...d.cands.map((i) => [`cands/cand-${i + 1}.png`, candKey(i, d)]), ...(d.concept != null ? [["concept.png", candKey(d.concept, d)]] : [])];
	for (const [file, key] of restore) if (ASSETS.has(key) && !(await io.exists(`${dir}/${file}`))) await io.writeBytes(`${dir}/${file}`, dataUrlBytes(ASSETS.get(key).url));
	return dir;
}
// job.json of the tasks before the model (plan, palette, candidate prompts). A model or clip task gets its job.json from Rust (project.rs)
export const jobJson = (d, extra = {}) => JSON.stringify({ brief: d.brief, palette: d.palette?.colors ?? [], elev: d.elev, height: d.height, angles: d.angles, anims: d.anims, frames: d.frames ?? null, ...extra }, null, 1);
export const bytesToUrl = (bytes, type = "image/png") =>
	new Promise((res) => {
		const r = new FileReader();
		r.onload = () => res(r.result);
		r.readAsDataURL(new Blob([bytes], { type }));
	});
export const dataUrlBytes = (url) => Uint8Array.from(atob(url.split(",")[1]), (c) => c.charCodeAt(0));

export const markText = (marks) => (marks.length ? `\nMarks (places the user clicked on screen):\n${marks.map((m, i) => `${i + 1}. ${m.label}`).join("\n")}` : "");

// One task: records steps · stop · final message in the chat
export async function realJob(d, kind, stage, body) {
	if (d.restoring) return toast(t("A version is being restored. Try again when it is done."));
	const job = { kind, steps: [], stage, started: Date.now(), procs: new Set(), cancelled: false, cost: 0 };
	job.before = snapshot(d, kind);
	d.job = job;
	d.follow = true;
	if (stage) d.stage = stage;
	renderAll();
	const halt = () => {
		if (job.cancelled) throw Object.assign(new Error("Pause"), { cancelled: true });
	};
	// A process that starts after Stop (Stop came while it was being started) is killed at once: stopJob has
	// already killed the ones it knew of
	const track = (id) => (job.cancelled ? killProc(id) : job.procs.add(id));
	const ctx = {
		dir: null,
		job,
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
			halt();
			const backend = effAgent(d);
			if (d.agentSession?.backend !== backend) d.agentSession = null;
			job.live = true;
			const r = await runAgent({ backend, cwd: ctx.dir, prompt: `${prompt}\n\n${replyRule()}`, session: d.agentSession?.id, onStep: (l) => !job.cancelled && ctx.step(l), onStart: track }).finally(() => (job.live = false));
			if (job.cancelled) throw Object.assign(new Error("Pause"), { cancelled: true });
			if (r.session) d.agentSession = { backend, id: r.session };
			job.cost += r.cost ?? 0;
			return r;
		},
		async image(prompt, out, refs = []) {
			halt();
			const r = await genImage({ engine: effEngine(d), cwd: ctx.dir, prompt, out, refs, onStart: track });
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
		// However the task ended, no job stays open in Rust, and the board shows what the project holds now
		if (d.eng) await (job.eng ? proj.cancelJob(d, job.eng.id) : proj.syncProject(d)).catch(() => {});
		touch(d);
		renderAll();
	}
}

export const readJson = async (p) => JSON.parse((await io.readText(p)).replace(/^\uFEFF/, ""));
export const candPrompt = (d, feedback, refs = []) =>
	`Read AGENT.md first. Task: candidate image prompts.
Decide on 4 looks that each interpret the job.json description ("${d.brief}") differently, and write English prompts for the image engine to prompts.json as a JSON array of 4 items [{"prompt": "..."}].
Put these in each prompt: a character design illustration (not pixel art) of a single subject, its whole body in view, centered with margin around it, on a plain light background of one color, clean outlines, clear forms and volumes with simple cel shading, no text and no scene${d.palette ? `, colors limited to these: ${d.palette.colors.join(" ")}` : ""}. Choose for each look the view that shows its design best (a three-quarter view often does; any view is fine), with the limbs and held things apart from the body where the design allows.
Draw exactly what the description says; do not add anything it does not mention. Draw the subject itself only: leave out effects around it or coming from it (sparks, muzzle flashes, spell projectiles, smoke, dust, speed lines, glowing halos), even when the description mentions them; the game adds effects. A subject whose body is fire, light or smoke keeps that body.${refs.length ? `\nThe user attached reference images: ${refs.join(", ")}. Open them. Where the description refers to them, carry what it asks for into the prompts. The image engine also receives these images.` : ""}
A 3D model is built from the chosen image and the game sprite is drawn from that model, small at ${d.height}px tall. So design for bold shapes and a clear silhouette rather than fine detail, but draw the picture itself as a clean illustration, not in pixels.${d.cands.length ? `\nThere are already ${d.cands.length} candidate images (cand-*.png in cands/). The user wants to keep them and see more. Choose new looks that do not overlap the existing ones.` : ""}${feedback ? `\nUser's words (apply these): ${feedback}` : ""}
Also write title.txt: a short title for the file in English: 1 to 3 lowercase words joined by hyphens (for example forest-slime); it names the asset folder.
Do not make images. Write only prompts.json and title.txt, then reply with a single word: "Done".`;
export const pickPrompt = (nums) => `Task: pick a candidate. Open all the candidate images ${nums.map((n) => `cands/cand-${n}.png`).join(", ")}, weigh the description · palette · how readable each is at a small height, choose one, and write {"suggest": number (one of ${nums.join(", ")}), "why": "one sentence on why you chose it, in the same language as your reply"} to pick.json. Reply in 2–3 sentences comparing the candidates, ending by asking the user to choose in the candidates panel.`;

// Candidate images: agent writes prompts → engine draws (in parallel) → agent recommends
export function realCands(d, feedback) {
	realJob(d, "create", "image", async (x) => {
		x.step(t("Prepare work folder · settings"), "image");
		await requireEngine(effEngine(d));
		await io.writeText(`${x.dir}/job.json`, jobJson(d, { feedback: feedback ?? null }));
		const refs = await writeRefs(d, x.dir);
		x.step(t("{agent}: write candidate prompts", { agent: t(AGENT_LABEL[effAgent(d)]) }));
		await x.agent(candPrompt(d, feedback, refs));
		// Short title for an unsaved file the user has not renamed
		const title = await io.readText(`${x.dir}/title.txt`).then((s) => tempTitle(s.replace(/^\uFEFF/, "").split("\n")[0]), () => "");
		if (title && !d.plan && !d.path && d.name === d.autoName) (d.name = title), (d.autoName = title), renderAll();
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
				await x.image(p, out, refs.map((f) => `${x.dir}/${f}`));
				const key = `${d.workId}:c${round}-${i + 1}`;
				addAsset(key, await bytesToUrl(await io.readBytes(out)));
				d.candKeys[i] = key;
				d.cands = [...d.cands, i].sort((a, b) => a - b);
				// each candidate is kept (and backed up) as it arrives
				touch(d);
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

// Motions that would suit this model, offered in the animation stage (none selected)
const animsJsonRule = `Also write anims.json: a JSON array of 3 to 6 motions for a game sprite that suit this subject and its parts, [{"id": "lowercase_english_id", "name": "the same as id", "desc": "one sentence on the motion, in the language of your reply"}]. Do not add them to asset.zpa.json.`;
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
		await io.writeText(`${x.dir}/asset.zpa.json`, JSON.stringify((await proj.projectAsset(d)).asset, null, 1));
		await x.agent(`Task: suggest motions. Look at concept.png and the bones and shapes in asset.zpa.json. ${animsJsonRule} Do not change any other file. Reply with a single word: "Done".`);
		await readSuggest(d, x.dir);
		d.phase = phase;
		return null;
	});
}
// ---------- Setup before creating: one form (description · palette · view angle · size) ----------
// Everything stays editable until the candidates are made; after that the same settings are in the image stage
// A random subject: the app combines subject · setting · mood drawn from the lists in suggest.js (no agent call)
export function realSuggestBrief(d) {
	if (d.created || d.job) return;
	d.brief = randomBrief(lang);
	touch(d);
	renderAll();
}
// File-safe, short: the first words of the description
// A file and folder name in English: lowercase words joined by hyphens, at most 32 characters. "" when the text has
// no English letters or digits (a title written in another language does not name the file).
export function tempTitle(text) {
	const s = String(text ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
	if (s.length <= 32) return s;
	const cut = s.slice(0, 32);
	return (cut.lastIndexOf("-") > 8 ? cut.slice(0, cut.lastIndexOf("-")) : cut).replace(/-+$/, "");
}
// A temporary name from the description, only when it is written in English: from a description in another
// language it would keep only the stray Latin words ("32px-idle-cast"). The agent's title replaces it.
const briefTitle = (brief) => (/[^\x00-\x7f]/.test(brief ?? "") ? "" : tempTitle(brief));
export function setBrief(d, text) {
	if (d.job) return;
	d.brief = text;
	touch(d);
}
export function startFromForm(d) {
	if (d.created || d.job || !d.brief.trim()) return;
	d.brief = d.brief.trim();
	// The description is what the user typed, so it stays in the history
	say(d, { who: "user", text: d.brief, stage: "image" });
	d.setupStep = null;
	// A temporary title from the description until the file is saved (the agent gives a shorter one with the candidates)
	if (!d.path && briefTitle(d.brief)) (d.name = briefTitle(d.brief)), (d.autoName = d.name);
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
// If the whole message asks for a tool rather than a fix ("export", "show the model", "모델 보여줘"), open that panel.
// Only a message that is nothing but the request counts: a fix that merely mentions one of these words
// ("make the model open its mouth", "모델 입을 열어줘", "칼을 키워줘, 내보내기 전에") goes to the agent
const PANEL_WHAT = [
	["cands", /^(?:후보|그림|이미지|candidates?|images?|pictures?)$/i],
	["voxel", /^(?:복셀|모델|3d\s*모델|voxels?|(?:3d\s+)?model)$/i],
	["anim", /^(?:동작|애니메이션|재생|방향|프레임|animations?|directions?|frames?)$/i],
];
export function askedPanel(text) {
	const s = String(text).trim().replace(/[.!?。]+$/, "").trim();
	if (/^(?:(?:please|now|ok|okay)[\s,]+)?export(?:\s+(?:it|this|that|the\s+sheet|the\s+sprites?|now))?(?:[\s,]+please)?$/i.test(s)) return "export";
	if (/^(?:이제\s*|그럼\s*)?(?:이거\s*|시트\s*)?(?:를\s*|을\s*)?내보내(?:기|자|줘|줘요|주세요|기\s*(?:해|해줘|하자|할게))?$/.test(s)) return "export";
	const en = /^(?:(?:please|ok|okay)[\s,]+)?(?:show|open|let\s+me\s+see)\s+(?:me\s+)?(?:the\s+)?(.+?)(?:[\s,]+please)?$/i.exec(s);
	const ko = /^(.+?)\s*(?:을|를)?\s*(?:좀\s*)?(?:보여|열어|보자|볼래|보기)(?:줘|줘요|주세요|봐)?$/.exec(s);
	const what = (en ?? ko)?.[1]?.trim();
	if (!what) return null;
	return PANEL_WHAT.find(([, re]) => re.test(what))?.[0] ?? null;
}

// ---------- Plan: the agent reads the prompt (with reference images and the user's own images) and fills the settings ----------
// Where a setting came from (d.src): "plan" = the agent read it from the prompt, "user" = changed by hand. A plan never overwrites "user"
export const PLAN_KEYS = ["palette", "elev", "height", "angles", "anims"];
export function markUser(d, k) {
	if (PLAN_KEYS.includes(k)) d.src = { ...d.src, [k]: "user" };
}
const PLAN_DIRS = [1, 2, 4, 8, 16];
const PLAN_FIELD = { palette: "palette", elev: "view", height: "height", angles: "directions", anims: "anims" };
export const planPrompt = (d, refs, own) => {
	const fixed = PLAN_KEYS.filter((k) => d.src?.[k] === "user").map((k) => PLAN_FIELD[k]);
	const set = Object.entries(d.src?.timing ?? {}).flatMap(([id, o]) => (d.anims.includes(id) ? Object.keys(o).map((k) => `${id} ${k}`) : []));
	return `Task: plan. Read the description in job.json${refs.length ? ` and open the reference images ${refs.join(", ")} (the user attached them to the description)` : ""}${own.length ? ` and open the user's own drawing${own.length > 1 ? "s" : ""} ${own.join(", ")} (the sprite will be built from it)` : ""}. Decide the settings for a game sprite and write plan.json:
{
 "title": "a short title for the file in English: 1 to 3 lowercase words joined by hyphens (for example forest-slime); it names the asset folder",
 "palette": {"builtin": "one id of: ${BUILTIN_PALETTES.map((p) => `${p.id} (${p.name}, ${p.colors.length} colors)`).join(", ")}"} or {"name": "short name", "colors": ["#rrggbb", ...]} (2 to 32 colors from dark to light, the outline color first),
 "view": camera angle in degrees from -90 to 90 (0 side view, 30 quarter view, 90 top-down),
 "height": sprite height in pixels, 8 to 128 (the frame is a square of this size),
 "directions": one of 1, 2, 4, 8, 16,
 "anims": [{"id": "lowercase_english_id (use idle, walk, run, attack, hit or down when the motion is one of those)", "name": "the same as id", "desc": "one sentence on the motion, in the language of the description", "sec": length of one pass in seconds (0.05 to 10) or null, "fps": frames per second (1 to 60) or null, "loop": true (the motion repeats) or false (it plays once and ends) or null}],
 "quotes": ["phrases copied exactly from the description that decided the values above"]
}
Take every value the description states. Where it says nothing, choose what suits the subject and a game sprite. Leave anims empty for an object that does not move.${fixed.length ? `\nThe user set these by hand; leave them out of plan.json: ${fixed.join(", ")}.` : ""}${set.length ? `\nThe user set these motion values by hand; the app keeps them whatever plan.json says: ${set.join(", ")}.` : ""}
Do not draw anything and do not write other files. Reply in 1–2 sentences about the plan; do not mention plan.json or other files.`;
};
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export function applyPlan(d, p) {
	const free = (k) => d.src?.[k] !== "user";
	const src = { ...d.src };
	if (p.palette && free("palette")) {
		const b = BUILTIN_PALETTES.find((x) => x.id === p.palette.builtin);
		const colors = (Array.isArray(p.palette.colors) ? p.palette.colors : []).map((c) => String(c).trim().toLowerCase()).filter((c) => HEX.test(c)).slice(0, 32);
		const pal = b ? palCopy(b) : colors.length >= 2 ? { name: String(p.palette.name || t("Planned palette")).slice(0, 40), colors } : null;
		if (pal) (d.palette = pal), (src.palette = "plan");
	}
	if (Number.isFinite(+p.view) && p.view !== null && free("elev")) (d.elev = clamp(Math.round(+p.view), -90, 90)), (d.viewPreset = null), (src.elev = "plan");
	if (Number.isFinite(+p.height) && p.height !== null && free("height")) (d.height = clamp(Math.round(+p.height), 8, 128)), (src.height = "plan");
	if (PLAN_DIRS.includes(+p.directions) && free("angles")) {
		const n = +p.directions;
		d.angles = n === 2 && Math.abs(d.elev) <= 5 ? sidePair(d.sideTurn ?? 15) : evenAngles(n);
		d.dirs = n;
		src.angles = "plan";
	}
	if (Array.isArray(p.anims) && free("anims")) {
		const list = p.anims.filter((x) => x && /^[a-z][a-z0-9_]{0,31}$/.test(x.id) && x.name).slice(0, 12);
		const custom = { ...d.customAnims };
		const per = { ...(d.frames?.per ?? {}) };
		const loops = { ...d.loops };
		for (const x of list) {
			custom[x.id] = { name: String(x.name).slice(0, 24), desc: String(x.desc ?? "").slice(0, 200) };
			// A length, frame rate or loop setting the user set by hand stays; the plan fills the others
			const mine = d.src?.timing?.[x.id] ?? {};
			const o = planTiming(per[x.id], x, mine, d.frames?.fps ?? null);
			if (o) per[x.id] = o;
			else delete per[x.id];
			if (!mine.loop) typeof x.loop === "boolean" ? (loops[x.id] = x.loop) : delete loops[x.id];
		}
		d.customAnims = custom;
		d.anims = list.map((x) => x.id);
		d.frames = { fps: d.frames?.fps ?? null, per };
		d.loops = loops;
		src.anims = "plan";
	}
	d.src = src;
	d.spriteSet = true;
	const title = String(p.title ?? "").trim();
	if (tempTitle(title) && !d.path && (!d.autoName || d.name === d.autoName)) (d.name = tempTitle(title)), (d.autoName = d.name);
	d.plan = { at: Date.now(), quotes: (Array.isArray(p.quotes) ? p.quotes : []).map((q) => String(q).trim()).filter((q) => q.length > 1 && d.brief.includes(q)).slice(0, 40) };
}
// Image files handed to the agent: reference images (refs/) and the user's own images (own/)
async function writeImages(dir, sub, name, keys) {
	keys = keys.filter((k) => ASSETS.has(k));
	if (!keys.length) return [];
	await io.ensureDir(`${dir}/${sub}`);
	return Promise.all(
		keys.map(async (k, n) => {
			const f = `${sub}/${name}-${n + 1}.png`;
			await io.writeBytes(`${dir}/${f}`, dataUrlBytes(ASSETS.get(k).url));
			return f;
		}),
	);
}
const writeRefs = (d, dir) => writeImages(dir, "refs", "ref", d.refs ?? []);
const writeOwn = (d, dir) => writeImages(dir, "own", "own", (d.mine ?? []).filter((i) => d.cands.includes(i)).map((i) => candKey(i, d)));
async function planSteps(d, x) {
	x.job.part = "plan";
	x.step(t("{agent}: plan from the prompt", { agent: t(AGENT_LABEL[effAgent(d)]) }));
	await io.writeText(`${x.dir}/job.json`, jobJson(d));
	const r = await x.agent(planPrompt(d, await writeRefs(d, x.dir), await writeOwn(d, x.dir)));
	applyPlan(d, await readJson(`${x.dir}/plan.json`));
	return r.text;
}
const hasInput = (d) => !!(d.brief.trim() || d.refs?.length || d.mine?.length);
// A temporary title from the prompt until the file is saved (the plan gives a shorter one)
function firstWords(d) {
	d.brief = d.brief.trim();
	if (!d.plan && !d.created && d.brief) say(d, { who: "user", text: d.brief, stage: "image" });
	if (briefTitle(d.brief) && !d.plan && !d.path && (!d.autoName || d.name === d.autoName)) (d.name = briefTitle(d.brief)), (d.autoName = d.name);
}
export function realPlan(d) {
	if (d.job || d.voxel || !hasInput(d)) return;
	firstWords(d);
	const phase = d.phase;
	realJob(d, "plan", null, async (x) => {
		const text = await planSteps(d, x);
		d.phase = phase;
		return text;
	});
}
// Candidate images from the prompt and the plan
export function startCands(d) {
	if (d.job || d.voxel || !(d.brief.trim() || d.refs?.length)) return;
	firstWords(d);
	startCreate(d);
}
// What the prompt's main button does now
export function promptAction(d) {
	if (d.job || d.voxel) return null;
	if (!d.plan) return hasInput(d) ? "plan" : null;
	return d.cands.length ? null : "cands";
}
export function runPromptAction(d) {
	const a = promptAction(d);
	if (a === "plan") realPlan(d);
	else if (a === "cands") startCands(d);
}
// Start: the chosen candidate → (a plan, if there is none yet) → 3D model → motion poses → sheet, as one task.
// Stopping after the 3D model keeps the model
export function realBuild(d, i) {
	if (d.job || d.voxel || !d.cands.includes(i)) return;
	return engineBuild(d, i);
}
// An image file or pasted image as PNG, at most 1024 px on its longer side
async function toPng(url, max = 1024) {
	const im = new Image();
	im.src = url;
	await im.decode();
	const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
	const c = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(im.naturalWidth * k)), height: Math.max(1, Math.round(im.naturalHeight * k)) });
	const g = c.getContext("2d");
	g.imageSmoothingEnabled = k < 1;
	g.drawImage(im, 0, 0, c.width, c.height);
	return c.toDataURL("image/png");
}
const imageKey = (d, tag) => `${d.workId}:${tag}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
// The user's own image: a candidate to start from, or, for a model made without one (in the studio), its original
// drawing, which a fix by the agent then follows. Such a drawing can be replaced or removed; a candidate the model
// was built from cannot.
const ownConcept = (d) => d.voxel && d.concept != null && (d.mine ?? []).includes(d.concept);
export const ownImageOk = (d) => !d.job && (!d.voxel || d.concept == null || ownConcept(d));
function dropCand(d, i) {
	d.cands = d.cands.filter((x) => x !== i);
	d.mine = (d.mine ?? []).filter((x) => x !== i);
	const { [i]: _, ...keys } = d.candKeys ?? {};
	d.candKeys = keys;
	if (d.candSel === i) d.candSel = null;
	if (d.concept === i) d.concept = null;
}
export async function addOwnImage(d, url) {
	if (!ownImageOk(d)) return;
	const png = await toPng(url);
	// the conversion takes a moment: a task may have started meanwhile, or another image become the model's drawing
	if (!ownImageOk(d)) return;
	if (ownConcept(d)) dropCand(d, d.concept);
	const key = imageKey(d, "m");
	addAsset(key, png);
	const i = d.cands.length ? Math.max(...d.cands) + 1 : 0;
	d.candKeys = { ...d.candKeys, [i]: key };
	d.cands = [...d.cands, i];
	d.mine = [...(d.mine ?? []), i];
	d.candSel = i;
	if (d.voxel) d.concept = i;
	else d.phase = "pick";
	d.created = true;
	touch(d);
	renderAll();
}
export function removeOwnImage(d) {
	if (d.job || !ownConcept(d)) return;
	dropCand(d, d.concept);
	touch(d);
	renderAll();
}
// Reference images that go with the prompt
export async function addRefs(d, urls) {
	if (d.job) return;
	for (const u of urls) {
		const png = await toPng(u);
		// a task started during the conversion reads the prompt as it was
		if (d.job) break;
		const key = imageKey(d, "r");
		addAsset(key, png);
		d.refs = [...(d.refs ?? []), key];
	}
	touch(d);
	renderAll();
}
export function removeRef(d, key) {
	if (d.job) return;
	d.refs = (d.refs ?? []).filter((k) => k !== key);
	touch(d);
	renderAll();
}
// Image files from disk (a drop or a file dialog) as data URLs
export const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp)$/i;
export async function fileUrl(path) {
	const ext = path.split(".").pop().toLowerCase();
	return bytesToUrl(await io.readBytes(path), `image/${ext === "jpg" ? "jpeg" : ext}`);
}
export const blobUrl = async (b) => bytesToUrl(new Uint8Array(await b.arrayBuffer()), b.type || "image/png");
// File dialogs for the two kinds of images
export async function pickRefs(d) {
	if (!d || d.job) return;
	const ps = await io.pickImages(t("Reference images"), true);
	if (ps.length) await addRefs(d, await Promise.all(ps.map(fileUrl)));
}
export async function pickOwnImage(d) {
	if (!d || !ownImageOk(d)) return;
	for (const p of await io.pickImages(t("Add my image"))) await addOwnImage(d, await fileUrl(p));
}

// ---------- Engine pipeline ----------
// The asset, the job with its stages, the checks and the versions are in Rust (project.js). One job runs the stages
// the project still lacks: model → each missing clip → sheet. The agent writes asset.zpa.json in its work folder;
// Rust takes it only when the whole document is valid, stays inside the stage's scope and holds what the stage is for.
const agentName = (d) => t(AGENT_LABEL[effAgent(d)]);
const HEAD = "Read AGENT.md first, then job.json.";
function stagePrompt(d, st, ask) {
	if (st.id === "model") return `${HEAD} Task: model. Build the model of the sprite in asset.zpa.json as the "model" task in AGENT.md describes.${d.anims.length ? " The clips listed in job.json are made in later tasks: leave room for them in the frame, and do not make them now." : ""} Reply in 2 sentences on how you built it.`;
	if (st.id.startsWith("clip:")) {
		const a = st.id.slice(5);
		return `${HEAD} Task: clip:${a}. Add the clip "${a}" (${animLabel(d, a)}: ${animDesc(d, a)}) to asset.zpa.json as the "clip" task in AGENT.md describes. Its length, frame rate and loop setting are in job.json "clip"; the values given there are fixed. Reply in 1 sentence on the motion.`;
	}
	const sel = /^anim:(.+)$/.exec(d.node ?? "")?.[1];
	const focus = sel && d.model?.anims?.[sel] ? `\nThe user has the motion "${sel}" (${animLabel(d, sel)}) selected on the board: the request is about that clip unless it says otherwise.` : "";
	return `${HEAD} Task: fix. The user looked at ${d.versions.length ? `version v${d.viewing ?? d.current}` : "the model"} and said: ${ask.text || "(no message)"}${markText(ask.marks ?? [])}${focus}
Change asset.zpa.json as the "fix" task in AGENT.md describes, inside scope.may_change of job.json. Reply in 2 sentences on what you changed. If you added a new clip, also give its name and description.`;
}
const repairPrompt = (errors) => `The app checked asset.zpa.json and did not accept it:
${errors.map((e) => `- ${e.message}`).join("\n")}
Correct asset.zpa.json. Parts outside the task's scope must be exactly as they were when the task began (tools/base.zpa.json holds that state). Run node tools/zpx.mjs validate until it lists no error, then reply in 1 sentence.`;
// One agent stage: contract and current asset into the work folder → agent → Rust checks the result. A refused
// result goes back to the agent with the reasons, twice at most; then the stage fails and the project keeps its last good state
async function engineStage(d, x, job, st, ask = {}) {
	x.job.at = st.id;
	const files = { concept: d.concept != null ? "concept.png" : null, refs: await writeRefs(d, x.dir), own: await writeOwn(d, x.dir) };
	await proj.beginStage(d, job.id, st.id, x.dir, files, ask.text || null, (ask.marks ?? []).map((m) => m.label));
	// The model as the agent writes it, shown in the model stage while the stage runs
	const stopLive = watchLive(d, x.dir, st.id, renderAll);
	try {
		const restoreGuide = st.id === "fix" && d.concept != null && d.modelGuide?.source === candKey(d.concept, d) && ASSETS.get(d.modelGuide.key);
		if (restoreGuide) await io.writeBytes(`${x.dir}/model-views.png`, dataUrlBytes(restoreGuide.url));
		const guide = (st.id === "model" && x.job.guide) || restoreGuide
			? "\nInspect model-views.png for the front, profile, back and face. Use concept.png as the authority if any details differ. Measure proportions and check previews against both."
			: "";
		let r = await x.agent(stagePrompt(d, st, ask) + guide);
		let sub = await proj.submitStage(d, job.id, st.id, x.dir);
		for (let turn = 0; !sub.ok && !sub.stale.length && turn < 2; turn++) {
			x.step(t("{agent}: correct the asset", { agent: agentName(d) }));
			r = await x.agent(repairPrompt(sub.errors));
			sub = await proj.submitStage(d, job.id, st.id, x.dir);
		}
		if (!sub.ok) throw new Error(sub.stale.length ? t("The asset was edited in the studio while the task ran. The edit is kept and the result of the task was not applied. Run the task again.") : t("The asset the agent made did not pass the check: {errors}", { errors: sub.errors.map((e) => e.message).join(" · ") }));
		return { text: r.text, sub };
	} catch (err) {
		if (!x.job.cancelled && !err.cancelled) await proj.failStage(d, job.id, st.id, String(err.message ?? err)).catch(() => {});
		throw err;
	} finally {
		stopLive();
	}
}
// The sheet of the current asset and settings as a new version (Rust renders it and records the version)
async function drawSheet(d, x, note) {
	x.job.part = "draw";
	x.job.at = "render";
	x.step(t("Draw sprites"), "sheet");
	const v = await proj.renderSheet(d, note);
	if (!d.anims.length || !d.anims.includes(d.view.anim)) d.view.anim = d.anims[0] ?? "idle";
	if (!d.angles.some((a) => slotOf(a) === d.view.dir)) d.view.dir = slotOf(d.angles[0] ?? 0);
	if (!d.anims.length) (d.view.frame = 0), (d.view.playing = false);
	return addVersion(d, note, v.sheet, v.n, v.snapshot);
}
const versionNote = (d) => (d.versions.length ? t("{h}px · {dirs} directions · {anims}", { h: d.height, dirs: d.angles.length, anims: d.anims.length ? animList(d) : t("Still") }) : t("First version"));
const madeText = (d, n) => (d.anims.length ? t("Made version v{n}: animations {anims}, {dirs} directions, height {h}px.", { n, anims: animList(d), dirs: d.angles.length, h: d.height }) : t("Made version v{n}: still image, {dirs} directions, height {h}px.", { n, dirs: d.angles.length, h: d.height }));
const writeConcept = (d, dir) => (d.concept != null && ASSETS.has(candKey(d.concept, d)) ? io.writeBytes(`${dir}/concept.png`, dataUrlBytes(ASSETS.get(candKey(d.concept, d)).url)) : null);
// Start, and every later "make the sprite": whatever the project lacks is made, the rest is reused.
// i: the chosen candidate (first start). A stop or a failure keeps the stages that finished; the next start continues after them
async function prepareModelGuide(d, x) {
	const source = candKey(d.concept, d);
	const path = `${x.dir}/model-views.png`;
	const saved = d.modelGuide?.source === source && ASSETS.get(d.modelGuide.key);
	if (saved) {
		await io.writeBytes(path, dataUrlBytes(saved.url));
	} else {
		x.step(t("Generate model views"), "model");
		const key = `${d.workId}:guide-${crypto.randomUUID()}`;
		const output = `${x.dir}/${key.split(":").pop()}.png`;
		await x.image("Create a single wide orthographic model reference sheet of the exact design in the supplied image. Show full front, side and back views at equal scale on a common baseline in neutral pose, plus a separate large face or focal detail close-up. Preserve silhouette, proportions, costume, materials, palette and identity. Plain light background, no labels, no text, no extra accessories.", output, [`${x.dir}/concept.png`]);
		const bytes = await io.readBytes(output);
		const url = await bytesToUrl(bytes);
		await io.writeBytes(path, bytes);
		addAsset(key, url);
		d.modelGuide = { source, key };
		touch(d);
	}
	x.job.guide = true;
}

export function engineBuild(d, i = null) {
	if (d.job) return;
	const first = !d.voxel;
	if (first && (i == null || !d.cands.includes(i))) return;
	if (first) {
		firstWords(d);
		say(d, { who: "user", text: t("Use candidate {n} as the reference image.", { n: i + 1 }), stage: "image", auto: true });
	} else say(d, { who: "user", text: t("Make the sprite at {h}px · {dirs} directions · {anims}.", { h: d.height, dirs: d.angles.length, anims: !d.anims.length ? t("Still image") : animList(d) }), stage: "anim", auto: true });
	realJob(d, "build", first ? "model" : "motion", async (x) => {
		const out = [];
		x.job.withPlan = first && !d.plan;
		if (x.job.withPlan) out.push(await planSteps(d, x));
		if (first) {
			d.concept = i;
			d.why = i === d.suggest ? d.why : t("Chosen by the user");
			d.candSel = null;
			say(d, { who: "system", text: t("Reference image: candidate {n}", { n: i + 1 }) });
		} else d.phase = "sprite";
		await writeConcept(d, x.dir);
		if (first && d.makeGuide) await prepareModelGuide(d, x);
		await proj.configure(d);
		x.step();
		const job = await proj.startJob(d, { kind: "build" });
		x.job.eng = job;
		for (const st of job.stages.filter((s) => s.id !== "render")) {
			const model = st.id === "model";
			x.job.part = model ? "model" : "poses";
			x.step(model ? t("{agent}: build 3D model", { agent: agentName(d) }) : t("{agent}: make animations ({anims})", { agent: agentName(d), anims: animLabel(d, st.id.slice(5)) }), model ? "model" : "motion");
			out.push((await engineStage(d, x, job, st)).text);
			if (model) {
				// From here a stop or a failure returns to the sprite settings with the model kept
				d.phase = "sprite";
				x.job.before = { phase: "sprite", model: d.model, voxel: d.voxel, round: d.candRound, cands: d.cands, candKeys: d.candKeys, concept: d.concept, candSel: null, suggest: d.suggest, why: d.why };
				openPanel(d, "voxel");
			}
			touch(d);
			renderAll();
		}
		const n = await drawSheet(d, x, versionNote(d));
		d.phase = null;
		openPanel(d, "anim");
		out.push(madeText(d, n));
		return out.filter(Boolean).join("\n\n");
	});
}
// A change asked in words. Any part of the asset may change; Rust checks again what did change (a model change puts
// every clip in question, a clip change only that clip) and the other parts stay as they are
export function engineFix(d, text, marks) {
	if (d.job || !d.voxel) return;
	const phase = d.phase;
	realJob(d, "feedback", null, async (x) => {
		await writeConcept(d, x.dir);
		await proj.configure(d);
		x.step();
		const job = await proj.startJob(d, { kind: "fix", scope: null });
		x.job.eng = job;
		x.job.part = "fix";
		x.step(t("{agent}: apply fixes", { agent: agentName(d) }));
		const had = new Set(Object.keys(d.model?.anims ?? {}));
		const r = await engineStage(d, x, job, job.stages[0], { text, marks });
		// A clip added through the chat joins the sheet
		for (const c of d.eng.clips) {
			if (had.has(c.id) || d.anims.includes(c.id)) continue;
			if (!d.customAnims?.[c.id] && animLabel(d, c.id) === c.id) d.customAnims = { ...d.customAnims, [c.id]: { name: c.id, desc: String(c.desc ?? "").slice(0, 200) } };
			d.anims = [...d.anims, c.id];
		}
		// Motions that are chosen but not made yet: the sheet waits for them (the next start makes them)
		if (d.anims.some((a) => !d.model?.anims?.[a])) {
			d.phase = phase ?? "sprite";
			return r.text;
		}
		await proj.configure(d);
		await drawSheet(d, x, t("Fix: {what}", { what: text.slice(0, 24) || t("{n} marks", { n: marks.length }) }));
		openPanel(d, "anim");
		return r.text;
	});
}
// A new sheet from the current asset and settings, without the agent: camera, size, directions, timing, palette,
// or an asset edited in the studio. Returns false when a chosen motion does not exist yet (that needs engineBuild)
export const renderReady = (d) => !d.job && !!d.eng?.has_asset && d.anims.every((a) => d.model?.anims?.[a]);
export function engineRender(d, note = null) {
	if (!renderReady(d)) return false;
	const phase = d.phase;
	realJob(d, "render", "sheet", async (x) => {
		await proj.configure(d);
		x.step();
		x.job.eng = await proj.startJob(d, { kind: "render" });
		await drawSheet(d, x, note ?? versionNote(d));
		d.phase = phase === "sprite" ? null : phase;
		return null;
	});
	return true;
}
// Version n again as the project's current state: its asset and its sheet settings
export async function engineRestore(d, n) {
	const s = (await proj.restoreVersion(d, n)).settings;
	d.height = s.height;
	d.angles = [...s.angles];
	d.dirs = s.angles.length;
	d.elev = s.elev;
	if ((d.palette?.colors ?? []).join() !== s.palette.join()) d.palette = s.palette.length ? { name: d.palette?.name ?? t("Planned palette"), colors: [...s.palette] } : null;
	d.spriteStyle = s.style && typeof s.style === "object" ? { ...s.style } : {};
	d.anims = s.clips.map((c) => c.id);
	const per = {}, loops = {};
	for (const c of s.clips) {
		if (c.sec != null || c.fps != null) per[c.id] = { ...(c.sec != null ? { sec: c.sec } : {}), ...(c.fps != null ? { fps: c.fps } : {}) };
		if (c.loop != null) loops[c.id] = c.loop;
	}
	d.frames = Object.keys(per).length ? { fps: null, per } : null;
	d.loops = loops;
	await proj.syncProject(d);
}
// A version Rust recorded that the board's list lacks (the file was saved while its sheet was still being decoded):
// the sheet is drawn again from the version's snapshot and the version joins the list
export async function adoptVersions(d) {
	for (const v of d.eng?.versions ?? []) {
		if (d.versions.some((x) => x.n === v.n)) continue;
		await proj.sheetAgain(d, v.n);
		const s = v.settings;
		const per = Object.fromEntries(s.clips.filter((c) => c.sec != null || c.fps != null).map((c) => [c.id, { ...(c.sec != null ? { sec: c.sec } : {}), ...(c.fps != null ? { fps: c.fps } : {}) }]));
		const loops = Object.fromEntries(s.clips.filter((c) => c.loop != null).map((c) => [c.id, c.loop]));
		d.versions.push({ n: v.n, at: v.at, note: v.note, src: v.sheet, cost: null, maps: true, spec: { elev: s.elev, angles: [...s.angles], viewPreset: null, pal: s.palette.join(), height: s.height, frames: JSON.stringify(Object.keys(per).length ? { fps: null, per } : null), cell: null, anims: s.clips.map((c) => c.id), loops: JSON.stringify(Object.keys(loops).length ? loops : null), snap: v.snapshot } });
		d.versions.sort((a, b) => a.n - b.n);
		d.verSeq = Math.max(d.verSeq ?? 0, v.n);
		d.current ??= v.n;
		touch(d);
	}
}
