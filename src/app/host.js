// Bridge between the chat panel (React) and the app: doc view the panel reads (docVM) · actions the panel calls (chatHost)
import * as io from "./io.js";
import { parsePaletteFile, extractColors, toGpl, toHexFile, parseHexList } from "./palette.js";
import { runAgent, genImage, kill as killProc, AGENT_NAMES, ENGINE_NAMES, withInstall } from "./agent.js";
import { ASSETS, METHODS, isMesh, isEngine, VIEW_PRESETS, sidePair, animDesc, animIds, animLabel, dirLabel, presetOf, ENGINE_KEY, verAnims, BUILTIN_PALETTES, DIRS, DIR_NAME, EXT, HOME_DIR, PANEL_STAGE, S, animLen, candKey, doc, h, library, myPalettes, palCopy, nextPalSeq, paletteById, savePalettes, sheetOf } from "./state.js";
import { claimBlank, curVer, prevVer, touch } from "./files.js";
import { RENDER_DEFAULTS, rendererOpt } from "./voxel.js";
import { rendererName, rendererPart, rerender, revertRender, setPreset, shadingPart } from "./render-panel.js";
import { anglesChanged, cellKey, framesKey, loopsKey, lightOf, nextVer, shadingOf, specAnims, specOf, styleOf, verLabel } from "./flow.js";
import { AGENT_LABEL, isAuto, rgbaUrl, outlineColor, redoList, reachedPanels, redrawCands, buildModelSrc, rebuildModel, askedPanel, effAgent, effEngine, exportDirs, openPanel, openSprite, refitNeeded, refitVoxel, say, settings, startAnim, startFeedback, startStepFeedback, startVoxel, stopJob, realPalette, realSuggestAnims, realSuggestBrief, setBrief, startFromForm, realBuild, realPlan, startCands, removeRef, markUser, promptAction, runPromptAction, pickOwnImage, pickRefs } from "./flow.js";
import { renderAll, setStage, side, toggleTool, voxInspector } from "./view.js";
import { nodeName, selectNode, validNode } from "./graph.js";
import { checkExport, closeExport, exportFiles, exportNames, openExport, pickGameDir, runExport, toast } from "./main.js";
import { t } from "../i18n/i18n.js";
import { DEFAULT_FPS, MAX_FRAMES, timingOf } from "./timing.js";
import { ENGINE_FPS, deriveModel } from "./project.js";
import { openProjectAsset } from "./studio.js";
import { engineRender } from "./flow.js";
import { save } from "./main.js";

const previewCache = { model: null, key: "", list: [] };
// Only the table values (names) are in the UI language
const tr = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, t(v)]));
// Built-in palette names and sources show in the UI language. User palette names stay as written
const shownPalette = (p) => (BUILTIN_PALETTES.includes(p) ? { ...p, name: t(p.name), origin: t(p.origin) } : p);
// React root for the request bar under the canvas: moved, not recreated, so typing and focus survive redraws
export const chatEl = h("div", { className: "req-host" });
// React root for the inspector (left column): moved, not recreated, when the explorer redraws, to keep its state
export const inspEl = h("div", { className: "insp-host" });
export function agentPanel() {
	// The current stage's settings: the one place to change them
	return h("section", { className: "panel agent", role: "tabpanel", id: "side-panel-agent", "aria-labelledby": "side-tab-agent", hidden: S.sideTab !== "agent" }, inspEl);
}
export const chatSubs = new Set();
export let chatSnap = null;
// Anim pipeline: per stage, whether it differs from the current version · anims missing from the model (the agent must make them)
const PIPE_NAME = { anim: "Animation", frames: "Frames", view: "View angle", dirs: "Directions", cell: "Frame size", render: "Renderer", shade: "Shading" };
// What each animation in the model was made with (before frame overrides)
const animBase = (d) => Object.fromEntries(Object.entries(d.model?.anims ?? {}).map(([k, a]) => [k, a.base ?? { frames: a.frames.length, fps: a.fps }]));
const optOf = (style) => ({ ...RENDER_DEFAULTS, ...rendererOpt(style) });
function pipeState(d) {
	const spec = specOf(d) ?? {};
	const [specStyle, specLight] = spec.render ? JSON.parse(spec.render) : [spec.renderer ?? "app", null];
	const has = d.versions.length > 0;
	const steps = {
		anim: has && [...d.anims].sort().join() !== [...specAnims(d)].sort().join(),
		frames: has && ((spec.frames ?? "null") !== framesKey(d) || (isEngine(d) && (spec.loops ?? "null") !== loopsKey(d))),
		view: has && spec.elev != null && spec.elev !== d.elev,
		dirs: has && anglesChanged(d),
		cell: has && !isEngine(d) && JSON.stringify(spec.cell ?? null) !== cellKey(d),
		// Shading bands live in renderer settings but are edited in the shading stage, so count them there
		render: has && !isEngine(d) && JSON.stringify({ ...optOf(specStyle), bands: 0 }) !== JSON.stringify({ ...optOf(styleOf(d)), bands: 0 }),
		shade: has && !isEngine(d) && (JSON.stringify(specLight ?? null) !== JSON.stringify(lightOf(d)) || optOf(specStyle).bands !== optOf(styleOf(d)).bands),
	};
	const pending = has && redoList(d).includes("sprite");
	return { steps, other: pending && !Object.values(steps).some(Boolean), pending, next: nextVer(d), shading: shadingOf(d), missing: d.model ? d.anims.filter((a) => !d.model.anims?.[a]) : [], inModel: Object.keys(d.model?.anims ?? {}) };
}
// The running job as a fixed list of parts (candidates · 3D model · motion poses · drawing), each done · running · waiting.
// The job's own step lines mix app steps with the agent's progress lines, so the part is read from the job kind and the steps passed
function jobPlan(d) {
	const j = d.job;
	const drew = j.steps.some((s) => s.label === t("Draw sprites"));
	const row = (id, name, state) => ({ id, name: t(name), state });
	if (j.kind === "plan") return [row("plan", "Plan", "run")];
	// An engine job: the stages Rust planned for it (finished parts of the project are not in the list)
	if (isEngine(d) && ["build", "feedback", "render"].includes(j.kind)) {
		const live = j.eng && d.eng?.job?.id === j.eng.id ? d.eng.job.stages : (j.eng?.stages ?? []);
		const name = (id) => (id === "model" ? t("3D model") : id === "fix" ? t("Fix") : id === "render" ? t("Draw sprites") : animLabel(d, id.slice(5)));
		const state = (s) => (s.status === "done" ? "done" : s.id === j.at || s.status === "running" ? "run" : "wait");
		const rows = live.map((s) => ({ id: s.id, name: name(s.id), state: state(s) }));
		return [...(j.withPlan ? [row("plan", "Plan", rows.length ? "done" : "run")] : []), ...rows];
	}
	if (j.kind === "build") {
		const parts = [...(j.withPlan ? [["plan", "Plan"]] : []), ["model", "3D model"], ...(d.anims.length ? [["poses", "Motion poses"]] : []), ["draw", "Draw sprites"]];
		const at = parts.findIndex(([id]) => id === j.part);
		return parts.map(([id, name], i) => row(id, name, i < at ? "done" : i === at ? "run" : "wait"));
	}
	if (j.kind === "create") return [row("cands", "Candidate images", "run")];
	if (j.kind === "voxel") return [row("model", "3D model", "run")];
	if (j.kind === "anim") return [...(d.anims.length ? [row("poses", "Motion poses", drew ? "done" : "run")] : []), row("draw", "Draw sprites", drew ? "run" : "wait")];
	if (j.kind === "feedback") return [row("fix", "Fix", drew ? "done" : "run"), row("draw", "Draw sprites", drew ? "run" : "wait")];
	return null; // small side jobs (palette · motion suggestions) keep the settings on screen
}
export const chatHost = {
	subscribe: (fn) => (chatSubs.add(fn), () => chatSubs.delete(fn)),
	get: () => chatSnap,
	send: (text) => {
		const d = doc();
		if (!d) return;
		d.draft = text;
		send(d);
	},
	cancel: () => doc() && stopJob(doc()),
	toggleMark: () => toggleTool("mark"),
	selectNode: (id) => doc() && selectNode(doc(), id),
	view: (n) => {
		const d = doc();
		if (!d.versions.some((v) => v.n === n)) return toast(t("v{n} was deleted.", { n }));
		d.viewing = n === d.current ? null : n;
		d.stage = "anim";
		renderAll();
	},
	removeMark: (i) => (doc().marks.splice(i, 1), renderAll()),
	clearMarks: () => ((doc().marks = []), renderAll()),
	setTarget: (k) => ((doc().target = k), renderAll()),
	setDraft: (t) => doc() && (doc().draft = t),
	showHistory: () => ((S.sideTab = "ver"), renderAll()),
	// Mood only before creating. View, height and palette can change after; affected stages rebuild via the redo button
	set: (k, v) => {
		const d = doc();
		if (!d || d.job) return;
		// The 3D method is chosen before the 3D model is made
		if (k === "method" && (d.voxel || !METHODS.includes(v))) return;
		// Remember the height the voxels were fitted to: changing height alone doesn't refit; the button below does
		if (k === "height" && d.voxel && d.fitHeight == null && !isMesh(d) && !isEngine(d)) d.fitHeight = d.height;
		d[k] = v;
		markUser(d, k);
		if (k === "angles") d.dirs = v.length;
		if (k === "height" || k === "angles") d.spriteSet = true;
		touch(d);
		renderAll();
	},
	// View preset: changes only the view angle (custom only changes the label; the angle comes from the slider). With the
	// side preset, turn picks the left/right direction pair turned that far toward the front
	setViewPreset: (k, turn) => {
		const d = doc();
		if (!d || d.job) return;
		d.viewPreset = k;
		const p = VIEW_PRESETS[k];
		if (p) (d.elev = p.elev), markUser(d, "elev");
		if (k === "side" && turn != null) (d.sideTurn = turn), (d.angles = sidePair(turn)), (d.dirs = 2), (d.spriteSet = true), markUser(d, "angles");
		touch(d);
		renderAll();
	},
	toggleAnim: (a) => {
		const d = doc();
		if (!d || d.job) return;
		const off = d.anims.includes(a);
		d.anims = off ? d.anims.filter((x) => x !== a) : [...d.anims, a];
		markUser(d, "anims");
		// An added animation the model does not have yet goes away when unselected
		if (off && d.customAnims?.[a] && !d.model?.anims?.[a]) delete d.customAnims[a];
		touch(d);
		renderAll();
	},
	suggestAnims: () => doc() && !doc().job && doc().model && realSuggestAnims(doc()),
	// A new animation by name (and optional description): selected now, made by the agent with the next sprite
	addAnim: (name, desc) => {
		const d = doc();
		name = name.trim();
		if (!d || d.job || !name) return;
		const known = (id) => animIds(d).includes(id);
		const same = animIds(d).find((id) => animLabel(d, id).toLowerCase() === name.toLowerCase());
		if (same) return d.anims.includes(same) || (d.anims = [...d.anims, same]), touch(d), renderAll();
		const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "motion";
		let id = base;
		for (let n = 2; known(id); n++) id = `${base}_${n}`;
		d.customAnims = { ...d.customAnims, [id]: { name, desc: desc.trim() } };
		d.anims = [...d.anims, id];
		markUser(d, "anims");
		touch(d);
		renderAll();
	},
	// Loop time · fps · frame count: anim null = fps for all anims; v null clears the override.
	// Works before the animation exists too: the values go to the agent when it makes the motion, and can be changed again after
	setTiming: (anim, key, v) => {
		const d = doc();
		if (!d || d.job || !(d.modelSrc || isEngine(d))) return;
		// A value set here is the user's: a later plan keeps it
		if (anim != null) d.src = { ...d.src, timing: { ...d.src?.timing, [anim]: { ...d.src?.timing?.[anim], [key === "frames" ? "sec" : key]: "user" } } };
		const f = { fps: d.frames?.fps ?? null, per: structuredClone(d.frames?.per ?? {}) };
		const ok = v != null && Number.isFinite(v) && v > 0;
		const fpsVal = (x) => Math.max(1, Math.min(60, Math.round(x)));
		const secVal = (x) => Math.max(0.05, Math.min(10, Math.round(x * 100) / 100));
		const put = (k, x) => {
			const o = { ...f.per[anim], [k]: x };
			if (x == null) delete o[k];
			if (Object.keys(o).length) f.per[anim] = o;
			else delete f.per[anim];
		};
		if (anim == null) f.fps = ok ? fpsVal(v) : null;
		else if (key === "frames") {
			// Frame count is stored as loop time at the current fps; with no fps yet, the default fps is set as well
			const cur = timingOf(f, animBase(d), anim);
			if (!ok) put("sec", null);
			else {
				const fps = cur.fps ?? (isEngine(d) ? ENGINE_FPS : DEFAULT_FPS);
				put("sec", secVal(Math.min(MAX_FRAMES, Math.round(v)) / fps));
				if (cur.fps == null) put("fps", fps);
			}
		} else put(key, ok ? (key === "fps" ? fpsVal(v) : secVal(v)) : null);
		d.frames = f.fps == null && !Object.keys(f.per).length ? null : f;
		touch(d);
		const want = JSON.stringify(d.frames);
		if (isEngine(d)) return deriveModel(d), renderAll();
		rebuildModel(d)
			.then((m) => JSON.stringify(d.frames) === want && ((d._voxKeep = m), (d.model = m), (d._turn = null), renderAll()))
			.catch((err) => toast(err.message ?? String(err)));
		renderAll();
	},
	// Loop setting of a motion (engine projects): true repeats, false plays once, null leaves it to the agent
	setLoop: (anim, v) => {
		const d = doc();
		if (!d || d.job || !isEngine(d)) return;
		const loops = { ...d.loops };
		if (v == null) delete loops[anim];
		else loops[anim] = !!v;
		d.loops = loops;
		d.src = { ...d.src, timing: { ...d.src?.timing, [anim]: { ...d.src?.timing?.[anim], loop: "user" } } };
		touch(d);
		renderAll();
	},
	// The project's asset in the engine studio, with a clip selected. The studio edits the same asset Rust holds:
	// its Save saves this project file, and its sheet button draws a new version here
	openStudio: async (clip = null) => {
		const d = doc();
		if (!d || !isEngine(d) || !d.eng?.has_asset) return false;
		const ok = await openProjectAsset({ id: d.workId, name: d.name, clip, hooks: { committed: () => touch(d), save: () => save(d), render: async () => void (engineRender(d, t("Edited in the studio")) || toast(t("The sheet cannot be drawn now: a task is running or a chosen motion is not made yet."))) } });
		renderAll();
		return ok;
	},
	setStill: () => {
		const d = doc();
		if (!d || d.job) return;
		d.anims = [];
		touch(d);
		renderAll();
	},
	setBrief: (text) => doc() && (setBrief(doc(), text), renderAll()),
	suggestBrief: () => doc() && realSuggestBrief(doc()),
	create: () => doc() && startFromForm(doc()),
	// Palette from words: the agent makes one and it is selected
	makePalette: (text) => {
		const d = doc();
		if (!d || d.job || !text.trim()) return;
		claimBlank(d);
		realPalette(d, text.trim());
	},
	// Engine override for this doc only (null = app default)
	setEngine: (kind, value) => {
		const d = doc();
		if (!d || d.job) return;
		d.engineOverride = { ...d.engineOverride, [kind]: value ?? undefined };
		if (value === null) delete d.engineOverride[kind];
		touch(d);
		renderAll();
	},
	toggleAngle: (a) => {
		const d = doc();
		if (!d || d.job) return;
		const has = d.angles.includes(a);
		if (has && d.angles.length <= 1) return;
		d.angles = has ? d.angles.filter((x) => x !== a) : [...d.angles, a].sort((x, y) => x - y);
		d.dirs = d.angles.length;
		d.spriteSet = true;
		touch(d);
		renderAll();
	},
	makeSprite: () => {
		const d = doc();
		if (d && !d.job && d.voxel && (d.phase === "sprite" || d.versions.length)) startAnim(d);
	},
	pickCand: (i) => {
		const d = doc();
		d.candSel = i === d.concept ? null : i;
		setStage(d, "image");
	},
	chooseCand: (i) => doc() && !doc().job && realBuild(doc(), i),
	plan: () => doc() && realPlan(doc()),
	drawCands: () => doc() && startCands(doc()),
	runPrompt: () => doc() && runPromptAction(doc()),
	addOwnImage: () => pickOwnImage(doc()),
	addRefs: () => pickRefs(doc()),
	removeRef: (key) => doc() && removeRef(doc(), key),
	approveVoxel: () => {
		const d = doc();
		if (!d || d.job || d.phase !== "voxel") return;
		if (refitNeeded(d)) return refitVoxel(d);
		openSprite(d);
	},
	// Per-renderer thumbnail of the current model at 45° (not redrawn while model · palette · view · height are unchanged)
	openExport: () => doc() && openExport(doc()),
	inspectorPart: (part) => {
		const d = doc();
		if (!d) return document.createElement("div");
		return part === "renderer" ? rendererPart(d) : part === "shading" ? shadingPart(d) : voxInspector(d);
	},
	// Rebuild stages affected by changed settings
	// Run the pipeline: the agent if the model lacks an anim or it's the first version, else the app redraws directly
	pipeRun: () => {
		const d = doc();
		if (!d || d.job || !d.voxel) return;
		const p = pipeState(d);
		if (!d.versions.length || p.missing.length) return startAnim(d);
		const names = Object.entries(p.steps).filter(([, x]) => x).map(([k]) => t(PIPE_NAME[k]));
		if (!rerender(d, names.length ? t("{steps} changed", { steps: names.join(" · ") }) : null)) startAnim(d);
	},
	pipeRevert: () => {
		const d = doc();
		if (!d || d.job || !d.versions.length) return;
		d.anims = [...specAnims(d)];
		const spec = specOf(d);
		if (spec?.angles) (d.angles = [...spec.angles]), (d.dirs = d.angles.length), (d.viewPreset = spec.viewPreset ?? d.viewPreset);
		const frames = JSON.parse(spec?.frames ?? "null");
		if (isEngine(d)) (d.frames = frames), (d.loops = JSON.parse(spec?.loops ?? "null") ?? {}), deriveModel(d);
		else if (JSON.stringify(frames) !== JSON.stringify(d.frames ?? null)) {
			d.frames = frames;
			rebuildModel(d).then((m) => ((d._voxKeep = m), (d.model = m), renderAll()));
		}
		revertRender(d);
	},
	redo: (what) => {
		const d = doc();
		if (!d || d.job) return;
		if (what === "refit") return refitVoxel(d);
		// If the model has every anim, just redraw without the agent
		if (what === "sprite") return d.voxel && (rerender(d) || startAnim(d));
		if (what === "cands") return redrawCands(d, t("I changed the palette. Draw more candidates with the new palette."));
	},
	setTurn: (dir) => ((doc().view.turn = DIRS.indexOf(dir)), setStage(doc(), "voxel")),
	exSet: (k, v) => {
		const d = doc();
		if (!d?.ex) return;
		d.ex[k] = v;
		if (k === "engine") localStorage.setItem(ENGINE_KEY, v);
		// Until the name is edited by hand, it follows the suggested name when engine or version changes
		if (k === "name") d.ex.auto = false;
		else if (d.ex.auto && (k === "engine" || k === "ver")) d.ex.name = exportNames(d, d.ex)[0];
		// Normal-map lighting needs unshaded color as the base: turning on the normal map turns it on too
		if (k === "normal" && v) d.ex.albedo = true;
		checkExport(d);
		renderAll();
	},
	exPickDir: () => doc() && pickGameDir(doc()),
	exClose: () => closeExport(doc()),
	exToggleAnim: (a) => {
		const e = doc()?.ex;
		if (!e) return;
		e.anims = e.anims.includes(a) ? e.anims.filter((x) => x !== a) : [...e.anims, a];
		renderAll();
	},
	exRun: () => doc() && runExport(doc()),
	// Palettes
	usePalette: (p) => {
		const d = doc();
		if (!d || d.job) return;
		claimBlank(d);
		// Free (null): the agent picks the colors
		if (!p) d.palette = null;
		else {
			// Use the original names of built-in and current palettes so translated display names don't end up in the doc
			const orig = BUILTIN_PALETTES.find((x) => x.id === p.id) ?? (d.palette && p.id === d.palette.id && p.colors.join() === d.palette.colors.join() ? d.palette : null);
			d.palette = palCopy(orig ? { ...p, name: orig.name } : p);
		}
		markUser(d, "palette");
		touch(d);
		// Voxel colors are palette indices, so rebuild the model with the new palette (a few ms)
		if (d.modelSrc) rebuildModel(d).then((m) => ((d._voxKeep = m), (d.model = m), (d._turn = null), renderAll())).catch((err) => toast(t("Could not build the 3D model with the new palette: {err}", { err: err.message ?? err })));
		renderAll();
	},
	savePalette: (p) => {
		const colors = p.colors.filter((c) => /^#[0-9a-f]{6}$/.test(c));
		const name = p.name.trim() || t("Untitled palette");
		const i = myPalettes.findIndex((x) => x.id === p.id);
		const out = { id: i >= 0 ? p.id : `my-${nextPalSeq()}`, name, colors };
		if (i >= 0) myPalettes[i] = out;
		else myPalettes.push(out);
		savePalettes();
		// If the current doc uses this palette, update its copy too
		const d = doc();
		if (d && !d.created && d.palette?.id === out.id) (d.palette = palCopy(out)), touch(d);
		renderAll();
		return out;
	},
	deletePalette: (id) => {
		const i = myPalettes.findIndex((x) => x.id === id);
		if (i < 0) return;
		myPalettes.splice(i, 1);
		savePalettes();
		renderAll();
	},
	importPalette: async (path) => {
		const p = path ?? (await io.pickPaletteFile());
		if (!p) return null;
		try {
			return parsePaletteFile(await io.readText(p), p);
		} catch (err) {
			toast(t("Could not import: {err}", { err: err.message ?? err }));
			return null;
		}
	},
	paletteFromImage: async (n, path) => {
		const p = path ?? (await io.pickImage());
		if (!p) return null;
		try {
			const bmp = await createImageBitmap(new Blob([await io.readBytes(p)]));
			const cv = Object.assign(document.createElement("canvas"), { width: bmp.width, height: bmp.height });
			const ctx = cv.getContext("2d", { willReadFrequently: true });
			ctx.drawImage(bmp, 0, 0);
			const colors = extractColors(ctx.getImageData(0, 0, cv.width, cv.height).data, n);
			if (!colors.length) throw new Error(t("The image has no opaque pixels."));
			return { name: p.split(/[\\/]/).pop().replace(/\.[^.]+$/, ""), colors };
		} catch (err) {
			toast(t("Could not extract colors from the image: {err}", { err: err.message ?? err }));
			return null;
		}
	},
	paletteFromFile: async (n, path) => {
		const p = path ?? (await io.pickPaletteSource());
		if (!p) return null;
		return /\.(gpl|hex|txt)$/i.test(p) ? chatHost.importPalette(p) : chatHost.paletteFromImage(n, p);
	},
	parseHex: (text) => parseHexList(text),
	exportPalette: async (p) => {
		const path = await io.pickPaletteSave(`${HOME_DIR}/${p.name.replace(/[\\/:*?"<>|]/g, "_")}.gpl`);
		if (!path) return;
		try {
			await io.writeText(path, /\.hex$/i.test(path) ? toHexFile(p.colors) : toGpl(p.name, p.colors));
			toast(t("Exported: {path}", { path }));
		} catch (err) {
			toast(t("Could not export: {err}", { err }));
		}
	},
};
// Doc state the panel reads
export function docVM(d) {
	const v = curVer(d);
	const p = prevVer(d);
	const e = d.ex;
	let summary = "", exMaps = false;
	if (e) {
		const ev = d.versions.find((x) => x.n === e.ver) ?? v;
		exMaps = !!ev.maps;
		const nd = exportDirs(d).length;
		const frames = e.anims.length ? e.anims.reduce((s, a) => s + animLen(ev.src, a) * nd, 0) : nd;
		const files = exportFiles({ ...e, dir: "", albedo: e.albedo && exMaps, normal: e.normal && exMaps }).map((f) => f.split("/").pop());
		summary = `${files.join(" + ")} · ${sheetOf(ev.src).w}×${sheetOf(ev.src).h} · ${t("{n} frames", { n: frames })}`;
	}
	const node = validNode(d);
	return {
		created: !!d.created,
		node,
		nodeName: nodeName(d, node),
		focus: d.focus ?? null,
		setupStep: d.setupStep ?? null,
		brief: d.brief ?? "",
		refs: (d.refs ?? []).map((k) => ({ key: k, url: ASSETS.get(k)?.url ?? "" })),
		mine: d.mine ?? [],
		plan: d.plan ? { quotes: d.plan.quotes ?? [] } : null,
		src: { ...d.src },
		promptAction: promptAction(d),
		phase: d.phase ?? null,
		elev: d.elev,
		viewPreset: presetOf(d).k,
		sideTurn: presetOf(d).turn ?? null, // the left/right pair the directions match, if any
		hasVersion: d.versions.length > 0,
		suggest: d.suggest ?? null,
		angles: d.angles,
		palette: d.palette ? { ...d.palette, name: t(d.palette.name) } : null,
		height: d.height,
		cell: d.cell ?? null,
		frameSize: (() => {
			const v = d.versions.find((x) => x.n === d.current);
			return v ? { w: sheetOf(v.src).w, h: sheetOf(v.src).h } : null;
		})(),
		dirs: d.dirs,
		anims: d.anims,
		animNames: Object.fromEntries(animIds(d).map((a) => [a, animLabel(d, a)])),
		animDescs: Object.fromEntries(animIds(d).map((a) => [a, animDesc(d, a)])),
		frames: { fps: d.frames?.fps ?? null, per: d.frames?.per ?? {}, base: animBase(d) },
		dirNames: tr(DIR_NAME),
		stage: d.stage,
		jobStage: d.job?.stage ?? null,
		cands: d.cands.map((i) => ({ i, url: ASSETS.get(candKey(i, d))?.url ?? "" })),
		generating: !!d.generating,
		// Slots in number order: received candidates plus, while generating, the numbers still being drawn
		candSlots: d.generating ? [...new Set([...d.cands, ...(d.candPending ?? [])])].sort((a, b) => a - b) : d.cands,
		refit: refitNeeded(d),
		redo: redoList(d),
		pipe: pipeState(d),
		renderer: d.renderer ?? "app",
		rendererName: rendererName(d),
		reached: reachedPanels(d),
		engine: { agent: effAgent(d), image: effEngine(d), agentDefault: settings.agent, imageDefault: settings.engine, agentOverride: d.engineOverride?.agent ?? null, imageOverride: d.engineOverride?.engine ?? null, agents: withInstall(AGENT_LABEL), images: withInstall(ENGINE_NAMES) },
		concept: d.concept,
		sel: d.candSel ?? d.concept ?? d.cands[0] ?? null,
		why: d.why,
		voxel: !!d.voxel,
		method: d.method ?? "voxel",
		isEngine: isEngine(d),
		eng: isEngine(d) && d.eng ? { model: d.eng.model.state, modelReport: d.eng.model.report ?? [], clips: Object.fromEntries(d.eng.clips.map((c) => [c.id, { state: c.state, sec: c.sec, loop: c.loop, report: c.report ?? [] }])), pending: d.eng.pending } : null,
		loops: { ...d.loops },
		turn: DIRS[d.view.turn],
		has3d: !!d.model,
		versions: d.versions.map((x) => ({ n: x.n, note: verLabel(x) })),
		current: d.current,
		shown: v ? { n: v.n, src: v.src, len: animLen(v.src, d.view.anim), ms: sheetOf(v.src).ms[0], anims: verAnims(v.src) } : null,
		prev: p?.n ?? null,
		view: { anim: d.view.anim, dir: d.view.dir, all: d.view.all, compare: d.view.compare, playing: d.view.playing },
		ex: e ? { ...e, names: exportNames(d, e), ext: e.engine === "godot" ? ".png · .tres" : EXT[e.fmt], maps: exMaps, warn: !!e.exists, summary, dirNames: exportDirs(d).map((x) => dirLabel(x.angle)), skipped: d.angles.length - exportDirs(d).length } : null,
	};
}
export function chatPublish() {
	const d = S.quit ? null : doc();
	chatSnap = d
		? {
				id: d.id,
				// Older files have setup messages without the auto mark: mark them here so the request bar skips them too
				thread: d.thread.map((e) => (!e.auto && isAuto(e) ? { ...e, auto: true } : e)),
				job: d.job ? { started: d.job.started, steps: [...d.job.steps], cancellable: !d.job.quick, plan: jobPlan(d) } : null,
				marks: [...d.marks],
				target: d.target,
				draft: d.draft,
				hasVersion: d.versions.length > 0,
				current: d.current,
				markOn: S.tool === "mark",
				placeholder: d.created ? t("What to change?") : t("What should we make?"),
				library: library().map(shownPalette),
				doc: docVM(d),
			}
		: null;
	for (const f of chatSubs) f();
}
export const canSend = (d) => !!d.draft.trim() || ((d.versions.length > 0 || d.phase === "voxel" || d.phase === "sprite") && d.marks.length > 0);
export function send(d) {
	if (!canSend(d)) return;
	if (d.job) return toast(t("The agent is working. Send after it finishes."));
	claimBlank(d);
	const text = d.draft.trim();
	// Before creating: the message becomes the brief, and the agent opens creation settings
	if (!d.created) {
		// Before creating, words are the description (the rest of the setup is in the form)
		d.brief = text;
		d.draft = "";
		touch(d);
		return renderAll();
	}
	const ask = d.marks.length ? null : askedPanel(text);
	if (ask === "export" && !d.versions.length) return toast(t("There is no version to export."));
	if (ask) {
		d.draft = "";
		say(d, { who: "user", text });
		if (ask === "export") return openExport(d);
		openPanel(d, ask);
		return setStage(d, PANEL_STAGE[ask]);
	}
	// On the pick turn, a number like "2", "#2" or "candidate 3" (Korean forms too) picks that candidate (fake: keyword match)
	const pick = d.phase === "pick" && !d.marks.length && /^(?:후보\s*|candidate\s*|#)?(\d{1,2})\s*(?:번|번째)?(?:으로|로)?(?:\s*(?:해|할게|하자|골라|고를게|선택))?[.!]?$/.exec(text);
	if (pick && d.cands.includes(+pick[1] - 1)) return (d.draft = ""), startVoxel(d, +pick[1] - 1);
	if (d.phase) return startStepFeedback(d);
	startFeedback(d);
}
