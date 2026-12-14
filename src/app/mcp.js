// MCP: a connected agent drives the app in the user's seat. Rust (mcp.rs) forwards JSON-RPC received on 127.0.0.1 and it is answered here.
// Tools take the same path as the user (chatHost · send): view (look · see) → choose (act) · talk (say) · mark (mark) → wait (wait)
import { closeNode, openNode, selectNode } from "./graph.js";
import { t } from "../i18n/i18n.js";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { S, METHODS, isEngine, doc, ASSETS, animIds, animLabel, DIR_NAME, DIRS, candKey, library, sheetOf } from "./state.js";
import { activate, newDoc, openPath, pushRecent, refreshFiles, curVer, touch } from "./files.js";
import { effAgent, effEngine, AGENT_LABEL, lightOf, outlineColor, styleOf, viewName, IMAGE_EXT, addOwnImage, addRefs, fileUrl, realPlan, startCands } from "./flow.js";
import { renderAll, addMark, layoutStage, setStage } from "./view.js";
import { chatHost } from "./host.js";
import { openExport, runExport as runBoardExport, snapshot, writeProject } from "./main.js";
import { restore } from "./view.js";
import { forgetRecovery } from "./recovery.js";
import { ENGINE_NAMES, withInstall } from "./agent.js";
import { render as renderVoxel, partMatrices, restHeight } from "./voxel.js";
import * as io from "./io.js";
import { rerender } from "./render-panel.js";
import { framePos } from "./sheet.js";
import { ST as STUDIO, runExport, studioSave, studioSet, studioState, flushProjectEdits } from "./studio.js";

const VERSION = "0.1.0";
const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];
export let mcpPort = null;

const INSTRUCTIONS = `Sprite studio: describe something in words and the in-app agent makes candidate images → a voxel model → directional animated sprites. You sit in the user's seat, talk with the in-app agent and make the choices.
Loop: use look to see the current question, panel and available actions (asking is the verbatim text of the last question; trust panel and doc for current values) → answer with act (choose in the panel) or say (talk) → while a job runs, use wait until it finishes → use see to look at images and judge them.
Steps: description (say), optionally with reference images (refs.add) → plan (the agent fills palette · view angle · size · method · directions · motions from the description; anything you set first is kept) → candidate images (start), or the user's own image (image.add) → pick one and cands.choose: 3D model → motion poses → version (sprite sheet) in one job. After a version exists, send fixes with say (use mark to point at a spot if needed).
The user sees the same conversation on screen; your messages are shown as "Connected agent". Each image or voxel job takes a few minutes and costs money.`;

// ---------- Current state: what the user sees, as text ----------
function stepOf(d) {
	if (d.job) return "busy";
	if (!d.created) return d.brief?.trim() ? "setup" : "brief";
	if (d.phase === "pick") return "pick";
	if (d.phase === "voxel") return "voxel";
	if (d.phase === "sprite") return "sprite";
	return d.versions.length ? "done" : "idle";
}
const palInfo = (p) => (p ? { id: p.id, name: p.name, colors: p.colors.length } : null);
// What can be done at the current step: { act, args, how }
function actionsOf(d) {
	const s = stepOf(d);
	const A = [];
	if (s === "brief") A.push({ act: null, how: "describe what to make with say (e.g. \"a small slime\")" });
	if (s === "setup")
		A.push(
			{ act: null, how: "say replaces the description" },
			{ act: "palette.use", args: { id: "library palette id, or \"free\" (the agent picks the colors)" } },
			{ act: "palette.make", args: { text: "the palette in words (e.g. \"dark forest 12 colors\")" }, how: "the agent makes a palette and selects it (about a minute)" },
			{ act: "view.set", args: { preset: "side (side-scroller 0°) | quarter (3/4 view 30°) | top (top-down 90°). Sets only the view angle; directions are separate", turn: "for side: also sets the directions to the left/right pair turned this far toward the front: 0 | 15 | 30", elev: "angle only, instead of preset (degrees, -90 to 90)" } },
			{ act: "size.set", args: { height: "height in px (8-256)" } },
			{ act: "plan", how: "the agent reads the description (and reference images) and fills the settings; values you set by hand are kept (about a minute)" },
			{ act: "start", how: "make candidate images with these settings (a few minutes)" },
			{ act: "refs.add", args: { paths: "list of image file paths" }, how: "reference images that go with the description to the plan and the candidate images" },
		);
	if (["brief", "setup", "pick"].includes(s) && !d.voxel) A.push({ act: "image.add", args: { path: "image file path" }, how: "the user's own image as a candidate, chosen at once" });
	if (s === "pick") A.push({ act: "cands.choose", args: { n: "candidate number (from 1)" }, how: "start from that candidate: 3D model → motion poses → sprite sheet in one job, with a plan first if there is none (several minutes)" }, { act: null, how: "if none fit, say what to change and 4 more candidates are drawn and appended (earlier candidates stay)" });
	if (s === "voxel")
		A.push(
			{ act: "voxel.height", args: { height: "sprite height in px. Only changes the value. The voxel model is max(64, height) cells tall, so a following voxel.approve rebuilds it only when that number changes (a few minutes); heights up to 64px share one model" } },
			{ act: "voxel.approve", how: "if the height change needs a different cell count, refit the voxels; otherwise confirm the model and go next (animations · directions)" },
			{ act: null, how: "send model fixes with say (point at a spot with mark on=voxel)" },
		);
	if (s === "sprite" || s === "done")
		A.push(
			{ act: "view.set", args: { preset: "side | quarter | top (changes only the view angle; used for the next version)", turn: "for side: also sets the left/right pair: 0 | 15 | 30" } },
			{ act: "dirs.set", args: { angles: "list of export direction angles (degrees), any count with any view. 0 = front, 90 = facing left, 180 = back. e.g. [0,90,180,270]" } },
			{ act: "sprite.anims", args: { anims: `list of animations; empty list = still image. Available: ${animIds(d).join(", ")}. For a new animation, describe it with say and the agent adds it to the model` } },
			{ act: "sprite.make", how: s === "done" ? "make a new version with the current settings (a few minutes)" : "make the sprites (a few minutes)" },
			...(s === "done" ? [{ act: "sprite.redraw", how: "draw a new version from the current model without the agent (seconds); fails if an animation has no poses yet" }] : []),
		);
	if (["brief", "setup", "pick"].includes(s) && !d.voxel) A.push({ act: "method.set", args: { method: '"engine" (default: one editable asset of shapes on bones with keyframed clips, drawn by the Rust engine and editable in the engine studio), "voxel" (the model is made of cells) or "mesh" (the model is made of shapes)' } });
	if (isEngine(d) && d.voxel && s !== "busy")
		A.push(
			{ act: "studio.open", args: { clip: "clip id to select, or omit for the model" }, how: "open this project's asset in the engine studio (then use the engine tool: edit changes the same asset, render: true draws a new sheet version, save: {} saves the project file)" },
			{ act: "anim.loop", args: { anim: "motion id", loop: "true (repeats) | false (plays once) | null (the agent decides)" } },
			{ act: "anim.timing", args: { anim: "motion id", sec: "length of one pass in seconds (0.05-10) or null", fps: "output frames per second (1-60) or null" }, how: "applied to the next version without the agent" },
			...(d.versions.length ? [{ act: "version.restore", args: { n: "version number" }, how: "that version's asset and sheet settings become the project's current state" }] : []),
		);
	if (["setup", "voxel", "sprite", "done"].includes(s)) A.push({ act: "frame.set", args: { size: '"WxH" in px (e.g. "48x48"): every frame of every direction is exactly that size and poses outside it are cut off; "auto": each version fits its frame to the poses' } });
	if (s === "done") A.push({ act: null, how: "look at the version and send fixes with say (point at spots with mark)" }, { act: "export", args: { dir: "folder to write to", format: "png (PNG sheet + JSON metadata: directions, frames, fps, length, loop) | pix | gif | godot", name: "file name without extension (optional)", version: "version number (default: current)", anims: "motions to include (default: all)", albedo: "bool", normal: "bool" }, how: "write the game files of a version" });
	if (s === "busy") A.push({ act: null, how: "use wait until the job finishes" });
	if (s !== "busy") A.push({ act: "engine.set", args: { agent: Object.keys(AGENT_LABEL).join(" | ") + " | null (app default)", image: Object.keys(ENGINE_NAMES).join(" | ") + " | null" }, how: "agent and image engine for this file only" });
	return A;
}
function panelOf(d) {
	const s = stepOf(d);
	if (s === "setup") return { kind: "setup", method: d.method ?? "voxel", brief: d.brief, palette: palInfo(d.palette) ?? "free", library: library().map(palInfo), elev: d.elev, view: viewName(d.elev), height: d.height };
	if (s === "pick") return { kind: "cands", count: d.cands.length, cands: d.cands.map((i) => i + 1), suggest: d.suggest != null ? d.suggest + 1 : null, why: d.why || null, see: "see what=candidates" };
	if (s === "voxel") return { kind: "voxel", method: d.method ?? "voxel", height: d.height, elev: d.elev, angles: d.angles, parts: d.model?.parts.map((p) => p.name) ?? [], see: "see what=voxel" };
	if (s === "sprite" || s === "done") return { kind: "sprite", anims: d.anims, height: d.height, angles: d.angles };
	return null;
}
const lastAsk = (d) => [...d.thread].reverse().find((e) => e.who === "agent")?.text ?? null;
// The app's open dialog (it blocks the window until answered), as the user sees it
const dialogInfo = () => (S.dialog ? { title: S.dialog.title, text: S.dialog.sub, buttons: S.dialog.buttons.filter((b) => !b.disabled?.()).map((b) => b.label), how: "answer with the dialog tool (button = one of these labels)" } : null);
function dialogTool(a) {
	const dl = S.dialog;
	if (!dl) throw err("no dialog is open");
	if (a.button == null) return dialogInfo();
	const b = dl.buttons.find((x) => x.label === a.button);
	if (!b) throw err(`no button "${a.button}". Buttons: ${dl.buttons.map((x) => x.label).join(" · ")}`);
	if (b.disabled?.()) throw err(`"${a.button}" is disabled now`);
	dl.done(b.value);
	return { pressed: b.label, dialog: dialogInfo() };
}
function look(d, n = 8) {
	const dialog = dialogInfo();
	if (!d) return { doc: null, ...(dialog ? { dialog } : {}), how: dialog ? "a dialog is open: answer it with the dialog tool first" : "no file is open. Create one with docs op=new" };
	const v = curVer(d);
	return {
		...(dialog ? { dialog } : {}),
		doc: { id: d.id, name: d.path ? d.name : `${d.name} (unsaved)`, path: d.path ?? null, brief: d.brief || null, palette: palInfo(d.palette) ?? "free", view: viewName(d.elev), elev: d.elev, height: d.height, angles: d.angles, anims: d.anims, versions: d.versions.map((x) => ({ n: x.n, note: x.note })), current: d.current, engine: { agent: withInstall(AGENT_LABEL)[effAgent(d)], image: effAgent(d) === "mock" ? "not used (mock uses sample images)" : withInstall(ENGINE_NAMES)[effEngine(d)] } },
		step: stepOf(d),
		busy: d.job ? { kind: d.job.kind, steps: d.job.steps.slice(-5).map((s) => s.label) } : null,
		asking: lastAsk(d), // verbatim last question; values changed since then are in panel · doc
		panel: panelOf(d),
		actions: actionsOf(d),
		marks: d.marks.map((m, i) => `${i + 1}. ${m.label}`),
		recent: d.thread.slice(-n).filter((e) => e.who !== "panel").map(talk),
		sprite: v ? { version: v.n, ...(() => { const m = sheetOf(v.src); return { frame: [m.w, m.h], frames: m.frames, tags: m.tags.map((t) => t.name) }; })() } : null,
	};
}
const talk = (e) => ({ who: e.who === "user" ? (e.via ? "connected-agent" : "user") : e.who, text: e.text ?? "", ...(e.marks?.length ? { marks: e.marks.map((m) => m.label) } : {}), ...(e.error ? { error: true } : {}) });

// ---------- Actions ----------
const err = (msg) => Object.assign(new Error(msg), { user: true });
function need(d, steps) {
	const s = stepOf(d);
	if (s === "busy") throw err("a job is running. Use wait");
	if (!steps.includes(s)) throw err(`not allowed at the current step (${s}). Use look to see what is available`);
}
const ACTS = {
	"palette.use": (d, a) => {
		need(d, ["setup"]);
		if (a.id === "free" || a.id == null) return chatHost.usePalette(null);
		const p = library().find((x) => x.id === a.id || x.name === a.id);
		if (!p) throw err(`no palette ${a.id}. Pick one from panel.library in look`);
		chatHost.usePalette(p);
	},
	"palette.make": (d, a) => {
		need(d, ["setup"]);
		if (!String(a.text ?? "").trim()) throw err("text is required");
		chatHost.makePalette(String(a.text));
	},
	"view.set": (d, a) => {
		need(d, ["setup", "sprite", "done"]);
		if (a.preset != null) {
			if (!["side", "quarter", "top"].includes(a.preset)) throw err("preset must be side | quarter | top");
			const turn = a.turn == null ? undefined : Number(a.turn);
			if (turn != null && ![0, 15, 30].includes(turn)) throw err("turn must be 0 | 15 | 30");
			return chatHost.setViewPreset(a.preset, turn);
		}
		const e = Number(a.elev);
		if (!Number.isFinite(e) || e < -90 || e > 90) throw err("elev must be -90 to 90 degrees");
		chatHost.set("elev", Math.round(e));
	},
	"size.set": (d, a) => (need(d, ["setup", "voxel", "sprite", "done"]), chatHost.set("height", clampH(a.height))),
	"frame.set": (d, a) => {
		need(d, ["setup", "voxel", "sprite", "done"]);
		const v = String(a.size ?? "").trim().toLowerCase();
		if (v === "auto") return chatHost.set("cell", null);
		const m = v.match(/^(\d+)\s*[x×]\s*(\d+)$/);
		if (!m) throw err('size must be "WxH" (e.g. "48x48") or "auto"');
		const [w, h] = [Number(m[1]), Number(m[2])];
		if (w < 8 || h < 8 || w > 512 || h > 512) throw err("width and height must be 8-512 px");
		chatHost.set("cell", { w, h });
	},
	"method.set": (d, a) => {
		need(d, ["brief", "setup", "pick"]);
		if (d.voxel) throw err("the 3D model already exists; the method is chosen before it is made");
		if (!METHODS.includes(a.method)) throw err('method must be "engine", "voxel" or "mesh"');
		chatHost.set("method", a.method);
	},
	start: (d) => (need(d, ["setup"]), startCands(d)),
	plan: (d) => (need(d, ["brief", "setup", "pick"]), realPlan(d)),
	"refs.add": async (d, a) => {
		need(d, ["brief", "setup", "pick"]);
		const ps = (a.paths ?? []).map(String);
		if (!ps.length || ps.some((p) => !IMAGE_EXT.test(p))) throw err("paths must list image files (png, jpg, webp, gif, bmp)");
		await addRefs(d, await Promise.all(ps.map(fileUrl)));
	},
	"image.add": async (d, a) => {
		need(d, ["brief", "setup", "pick"]);
		if (!IMAGE_EXT.test(String(a.path ?? ""))) throw err("path must be an image file (png, jpg, webp, gif, bmp)");
		await addOwnImage(d, await fileUrl(String(a.path)));
	},
	"cands.choose": (d, a) => {
		need(d, ["pick"]);
		const i = Number(a.n) - 1;
		if (!d.cands.includes(i)) throw err(`no candidate ${a.n}. Available candidates: ${d.cands.map((x) => x + 1).join(", ")}`);
		chatHost.chooseCand(i);
	},
	"dirs.set": (d, a) => {
		need(d, ["sprite", "done"]);
		const list = [...new Set((a.angles ?? []).map(Number).filter(Number.isFinite).map((x) => +(((x % 360) + 360) % 360).toFixed(1)))].sort((x, y) => x - y);
		if (!list.length) throw err("angles needs at least one angle");
		chatHost.set("angles", list);
	},
	"voxel.height": (d, a) => (need(d, ["voxel"]), chatHost.set("height", clampH(a.height))),
	"voxel.approve": (d) => (need(d, ["voxel"]), chatHost.approveVoxel()),
	"sprite.anims": (d, a) => {
		need(d, ["sprite", "done"]);
		const ok = animIds(d);
		const list = (a.anims ?? []).filter((x) => ok.includes(x));
		if ((a.anims ?? []).length !== list.length) throw err(`unknown animation. Available: ${ok.join(", ")}. For a new animation, describe it with say and the agent adds it to the model`);
		d.anims = list;
		touch(d);
		renderAll();
	},
	"sprite.make": (d) => (need(d, ["sprite", "done"]), chatHost.makeSprite()),
	// The app draws a new version from the current model; never runs the agent
	"sprite.redraw": (d) => {
		need(d, ["sprite", "done"]);
		if (!d.model) throw err("no model yet");
		const miss = d.anims.filter((a) => !d.model.anims?.[a]);
		if (miss.length) throw err(`the model has no poses for ${miss.join(", ")}; sprite.make asks the agent for them`);
		if (!rerender(d, "Redraw")) throw err("cannot redraw now (a task is running)");
	},
	// The export panel's settings and its Export button in one step
	export: async (d, a) => {
		if (!d.versions.length) throw err("there is no version to export");
		if (!a.dir) throw err("dir (the folder to write to) is required");
		const fmt = a.format ?? "png";
		if (!["png", "pix", "gif", "godot"].includes(fmt)) throw err("format must be png (PNG sheet + JSON), pix, gif or godot");
		openExport(d);
		const e = d.ex;
		Object.assign(e, { dir: io.normPath(String(a.dir)), engine: fmt === "godot" ? "godot" : "basic", fmt: fmt === "godot" ? "png" : fmt, albedo: !!a.albedo, normal: !!a.normal });
		if (a.version != null) {
			if (!d.versions.some((v) => v.n === Number(a.version))) throw err(`no version v${a.version}`);
			e.ver = Number(a.version);
		}
		if (a.anims) e.anims = a.anims.filter((x) => d.anims.includes(x));
		if (a.name) (e.name = String(a.name)), (e.auto = false);
		await runBoardExport(d);
		const done = e.done;
		d.ex = null;
		renderAll();
		if (!done) throw err(d.thread.at(-1)?.text ?? "export failed");
	},
	"studio.open": async (d, a) => {
		if (!isEngine(d) || !d.voxel) throw err("this project has no engine asset yet");
		if (a.clip != null && !d.model?.anims?.[a.clip]) throw err(`no clip ${a.clip}. Clips: ${Object.keys(d.model?.anims ?? {}).join(", ") || "none"}`);
		if (!(await chatHost.openStudio(a.clip ?? null))) throw err("could not open the asset in the studio");
	},
	"anim.loop": (d, a) => {
		if (!isEngine(d)) throw err("loop settings belong to engine projects");
		if (!d.anims.includes(a.anim)) throw err(`unknown motion ${a.anim}. Chosen: ${d.anims.join(", ")}`);
		chatHost.setLoop(a.anim, a.loop ?? null);
	},
	"anim.timing": (d, a) => {
		if (!d.anims.includes(a.anim)) throw err(`unknown motion ${a.anim}. Chosen: ${d.anims.join(", ")}`);
		if ("sec" in a) chatHost.setTiming(a.anim, "sec", a.sec == null ? null : Number(a.sec));
		if ("fps" in a) chatHost.setTiming(a.anim, "fps", a.fps == null ? null : Number(a.fps));
	},
	"version.restore": async (d, a) => {
		if (!d.versions.some((v) => v.n === Number(a.n))) throw err(`no version v${a.n}`);
		await restore(d, Number(a.n));
	},
	"engine.set": (d, a) => {
		if (d.job) throw err("cannot change while a job is running");
		if ("agent" in a) {
			if (a.agent != null && !AGENT_LABEL[a.agent]) throw err(`agent must be ${Object.keys(AGENT_LABEL).join(", ")} or null`);
			chatHost.setEngine("agent", a.agent ?? null);
		}
		if ("image" in a) {
			if (a.image != null && a.image !== "codex") throw err("image engine currently supports only codex (or null)");
			chatHost.setEngine("engine", a.image ?? null);
		}
	},
};
const clampH = (v) => {
	const n = Math.round(Number(v));
	if (!Number.isFinite(n) || n < 8 || n > 256) throw err("height must be 8 to 256 px");
	return n;
};

// Marks: a spot on a candidate image · a voxel cell · a spot on a version frame
function mark(d, a) {
	if (d.job) throw err("a job is running. Use wait");
	const pct = (v) => Math.max(0, Math.min(100, Math.round(Number(v))));
	if (a.on === "candidate") {
		const i = Number(a.n) - 1;
		if (!d.cands.includes(i)) throw err(`no candidate ${a.n}`);
		const px = pct(a.x), py = pct(a.y);
		addMark(d, { kind: "image", cand: i, px, py, label: t("{name} · x {px}% · y {py}%", { name: i === d.concept ? t("Reference image") : t("Candidate {n}", { n: i + 1 }), px, py }) + (a.note ? ` · ${a.note}` : "") });
	} else if (a.on === "voxel") {
		if (!d.model) throw err("no voxel model");
		const p = d.model.parts.find((x) => x.name === a.part);
		if (!p) throw err(`no part ${a.part}. Available parts: ${d.model.parts.map((x) => x.name).join(", ")}`);
		// mesh model: a point in part space (rest pose), not a cell
		if (d.model.mesh) {
			const P = (a.point ?? a.voxel ?? []).map(Number);
			if (P.length !== 3 || P.some((q) => !isFinite(q))) throw err("a mesh model is marked at point: [x, y, z] (part space)");
			const M = partMatrices(d.model).get(p.name);
			const world = [M[0] * P[0] + M[1] * P[1] + M[2] * P[2] + M[3], M[4] * P[0] + M[5] * P[1] + M[6] * P[2] + M[7], M[8] * P[0] + M[9] * P[1] + M[10] * P[2] + M[11]];
			const [x, y, z] = P;
			return addMark(d, { kind: "voxel", part: p.name, point: P, world, label: t("Mesh · part {part} · point ({x}, {y}, {z})", { part: p.name, x, y, z }) + (a.note ? ` · ${a.note}` : "") });
		}
		const [x, y, z] = (a.voxel ?? []).map(Math.round);
		const v = p.voxels.find((q) => q[0] === x && q[1] === y && q[2] === z);
		if (!v) throw err(`part ${a.part} has no cell (${x}, ${y}, ${z})`);
		const M = partMatrices(d.model).get(p.name);
		const c = [x + 0.5, y + 0.5, z + 0.5];
		const world = [M[0] * c[0] + M[1] * c[1] + M[2] * c[2] + M[3], M[4] * c[0] + M[5] * c[1] + M[6] * c[2] + M[7], M[8] * c[0] + M[9] * c[1] + M[10] * c[2] + M[11]];
		addMark(d, { kind: "voxel", part: p.name, voxel: [x, y, z], world, label: t("Voxel · part {part} · cell ({x}, {y}, {z}) · color {color}", { part: p.name, x, y, z, color: d.model.colors[v[3] - 1] }) + (a.note ? ` · ${a.note}` : "") });
	} else if (a.on === "sprite") {
		const v = curVer(d);
		if (!v) throw err("no version");
		const anim = a.anim ?? d.anims[0] ?? "idle", dir = a.dir ?? "s", f = Math.max(0, Math.round(Number(a.frame ?? 1)) - 1);
		if (!DIRS.includes(dir)) throw err(`dir must be one of ${DIRS.join(", ")}`);
		const m = sheetOf(v.src);
		const x = Math.max(0, Math.min(m.w - 1, Math.round(Number(a.x)))), y = Math.max(0, Math.min(m.h - 1, Math.round(Number(a.y))));
		addMark(d, { kind: "sprite", ver: v.n, anim, dir, frame: f, x, y, label: t("{anim} · {dir} · frame {f} · pixel ({x}, {y}) · v{n}", { anim: animLabel(d, anim), dir: t(DIR_NAME[dir]), f: f + 1, x, y, n: v.n }) + (a.note ? ` · ${a.note}` : "") });
	} else throw err('on must be "candidate" · "voxel" · "sprite"');
	return look(d).marks;
}

// ---------- Images ----------
const pngPart = (url) => ({ type: "image", data: url.split(",")[1], mimeType: "image/png" });
function canvasUrl(w, h, data, k = 1) {
	const c = Object.assign(document.createElement("canvas"), { width: w, height: h });
	c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(data), w, h), 0, 0);
	if (k === 1) return c.toDataURL("image/png");
	const big = Object.assign(document.createElement("canvas"), { width: w * k, height: h * k });
	const g = big.getContext("2d");
	g.imageSmoothingEnabled = false;
	g.drawImage(c, 0, 0, w * k, h * k);
	return big.toDataURL("image/png");
}
async function see(d, a) {
	const what = a.what ?? "candidates";
	if (what === "candidates" || what === "concept") {
		const list = what === "concept" ? (d.concept != null ? [d.concept] : []) : d.cands;
		if (!list.length) throw err(what === "concept" ? "no reference image yet" : "no candidate images yet");
		return list.flatMap((i) => [{ type: "text", text: `${i === d.concept ? "Reference image · " : ""}Candidate ${i + 1}${i === d.suggest ? " (suggested by app agent)" : ""}` }, pngPart(ASSETS.get(candKey(i, d)).url)]);
	}
	if (what === "voxel") {
		if (!d.model) throw err("no voxel model yet");
		const angles = (a.angles ?? [0, 45, 90, 180]).map(Number);
		const elev = a.elev != null ? Number(a.elev) : d.elev;
		// An engine project: the rest pose drawn by the Rust engine
		if (isEngine(d)) {
			const out = [];
			for (const ang of angles) {
				const png = new Uint8Array(await invoke("project_still", { id: d.workId, angle: ang, height: d.height, elev, palette: d.palette?.colors ?? [] }));
				const im = await createImageBitmap(new Blob([png], { type: "image/png" }));
				const cv = Object.assign(document.createElement("canvas"), { width: im.width * 8, height: im.height * 8 });
				const g = cv.getContext("2d");
				g.imageSmoothingEnabled = false;
				g.drawImage(im, 0, 0, cv.width, cv.height);
				out.push({ type: "text", text: `Engine asset · ${ang}° · view ${elev}° · ${im.width}×${im.height}px (8x zoom)` }, pngPart(cv.toDataURL("image/png")));
			}
			return out;
		}
		const scale = d.height / restHeight(d.model);
		return angles.flatMap((ang) => {
			const t = renderVoxel(d.model, { angle: ang, elev, scale, palette: d.palette?.colors ?? null, outline: outlineColor(d), style: styleOf(d), lightDir: lightOf(d) });
			return [{ type: "text", text: `${d.model.mesh ? "Mesh" : "Voxel"} · ${ang}° · view ${elev}° · ${t.w}×${t.h}px (8x zoom)` }, pngPart(canvasUrl(t.w, t.h, t.data, 8))];
		});
	}
	if (what === "sprite") {
		const v = curVer(d);
		if (!v) throw err("no version yet");
		const m = sheetOf(v.src);
		// With anim or dir, show only those frames, enlarged
		if (a.anim || a.dir) return spriteFrames(v, m, a);
		return [{ type: "text", text: `Version v${v.n} sheet: frames ${m.w}×${m.h}px · ${m.frames} in one row. Tags (anim_dir: frame range): ${m.tags.map((t) => `${t.name} ${t.from}-${t.to}`).join(", ")}` }, pngPart(ASSETS.get(v.src).url)];
	}
	throw err('what must be "candidates" · "concept" · "voxel" · "sprite"');
}

async function spriteFrames(v, m, a) {
	const dirs = a.dir ? [a.dir] : DIRS;
	const tags = m.tags.filter((t) => (!a.anim || t.name.startsWith(`${a.anim}_`)) && dirs.some((x) => t.name.endsWith(`_${x}`)));
	if (!tags.length) throw err(`that animation/direction is not in the version. Available: ${m.tags.map((t) => t.name).join(", ")}`);
	const im = await new Promise((res, rej) => {
		const i = new Image();
		i.onload = () => res(i);
		i.onerror = rej;
		i.src = ASSETS.get(v.src).url;
	});
	const k = Math.max(2, Math.min(10, Math.floor(480 / Math.max(m.w, m.h))));
	const cols = Math.max(...tags.map((t) => t.to - t.from + 1));
	const c = Object.assign(document.createElement("canvas"), { width: cols * m.w * k, height: tags.length * m.h * k });
	const g = c.getContext("2d");
	g.imageSmoothingEnabled = false;
	tags.forEach((t, r) => {
		for (let f = t.from; f <= t.to; f++) g.drawImage(im, framePos(m, f).x, framePos(m, f).y, m.w, m.h, (f - t.from) * m.w * k, r * m.h * k, m.w * k, m.h * k);
	});
	return [{ type: "text", text: `Version v${v.n} · ${k}x zoom · rows = ${tags.map((t) => t.name).join(", ")} · columns = frames from 1` }, pngPart(c.toDataURL("image/png"))];
}

// ---------- Wait ----------
async function wait(d, a) {
	const limit = Math.min(300, Math.max(5, Number(a.timeout_s ?? 240))) * 1000;
	const from = d.thread.length;
	const t0 = Date.now();
	while (d.job && Date.now() - t0 < limit) await new Promise((r) => setTimeout(r, 1000));
	const out = look(d);
	return { done: !d.job, waited_s: Math.round((Date.now() - t0) / 1000), new: d.thread.slice(from).filter((e) => e.who !== "panel").map(talk), ...(d.job ? { how: "still working. Call wait again" } : {}), step: out.step, asking: out.asking, actions: out.actions };
}

// ---------- Files ----------
async function docs(a) {
	const op = a.op ?? "list";
	if (op === "list") return S.docs.filter((d) => !d.blank).map((d) => ({ id: d.id, name: d.name, path: d.path ?? null, brief: d.brief || null, step: stepOf(d), active: d.id === S.active }));
	if (op === "new") {
		newDoc();
		if (a.brief) chatHost.send(String(a.brief));
		return look(doc());
	}
	if (op === "open") {
		if (!a.path) throw err("path is required");
		await openPath(String(a.path));
		return look(doc());
	}
	if (op === "switch") {
		if (!S.docs.some((d) => d.id === a.id)) throw err(`no open file with id ${a.id}`);
		activate(a.id);
		return look(doc());
	}
	if (op === "save") {
		const d = doc();
		const p = a.path ? io.normPath(String(a.path)) : d.path;
		if (!p) throw err("file has never been saved. Give a path (…/name.zpx)");
		if (!p.endsWith(".zpx")) throw err("path must end with .zpx");
		const at = Date.now();
		await writeProject(d, p, snapshot({ ...d, savedAt: at }));
		d.path = p;
		d.name = p.split("/").pop().replace(/\.zpx$/, "");
		d.savedAt = at;
		d.dirty = 0;
		forgetRecovery(d);
		pushRecent(p);
		refreshFiles();
		renderAll();
		return { saved: p };
	}
	throw err('op must be "list" · "new" · "open" · "switch" · "save"');
}

// ---------- Window capture ----------
// Main layout regions, in the order they nest. Hidden ones report display: none
const REGIONS = ["#titlebar", "#app", ".work", ".rail", ".tabs", ".stage-bar", ".explorer", ".split", ".canvas-col", ".canvas-area", ".start-slot", ".req-host", ".side", "#statusbar", ".zs-left", ".zs-vp", ".zs-tl", ".zs-right"];
function layoutInfo() {
	const regions = REGIONS.flatMap((sel) =>
		[...document.querySelectorAll(sel)].map((el) => {
			const r = el.getBoundingClientRect();
			const cs = getComputedStyle(el);
			return { sel, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), display: cs.display, ...(el.scrollWidth > el.clientWidth + 1 ? { scrollW: el.scrollWidth } : {}) };
		}),
	);
	return { window: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio }, regions };
}
function toBase64(buf) {
	const b = new Uint8Array(buf);
	let s = "";
	for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
	return btoa(s);
}
// stage · side: show that stage (image · voxel · anim) or right tab (settings · history) first. Changes only the view, like clicking it
async function windowShot(a = {}) {
	const d = doc();
	if (a.stage) {
		if (!d) throw err("no open file");
		if (!["image", "voxel", "anim"].includes(a.stage)) throw err("stage must be image · voxel · anim");
		setStage(d, a.stage);
	}
	if (a.node !== undefined) {
		if (!d) throw err("no open file");
		if (a.node === null) closeNode(d);
		else (a.open ? openNode : selectNode)(d, a.node);
	}
	if (a.side) {
		if (!["settings", "history"].includes(a.side)) throw err("side must be settings · history");
		S.sideTab = a.side === "history" ? "ver" : "agent";
		renderAll();
	}
	// The board lays out on the next animation frame, and a hidden window gets none: lay it out and draw the 3D view here
	if (d && !d.blank) {
		layoutStage(d);
		d._v3?.viewer.drawNow();
		await new Promise((r) => setTimeout(r, 150));
	}
	const info = layoutInfo();
	if (S.dialog) info.dialog = dialogInfo();
	const png = await invoke("capture_window").catch((e) => {
		info.captureError = String(e);
		return null;
	});
	return [...(png ? [{ type: "image", data: toBase64(png), mimeType: "image/png" }] : []), { type: "text", text: JSON.stringify(info) }];
}

// ---------- Tool list ----------
const TOOLS = [
	{ name: "look", description: "Current state: open file · step · the app agent's question · current panel · available actions (actions) · marks · recent conversation. Look first before doing anything.", inputSchema: { type: "object", properties: { messages: { type: "number", description: "how many recent messages (default 8)" } } } },
	{ name: "act", description: "Choose in the panel (same as the user clicking a panel button). action and args are listed in look's actions.", inputSchema: { type: "object", properties: { action: { type: "string" }, args: { type: "object" } }, required: ["action"] } },
	{ name: "say", description: "Talk to the app agent (same as the user typing in the chat). First the description of what to make, then fixes. Pending marks are sent along.", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
	{ name: "mark", description: "Mark a spot to fix (sent with the next say). on=candidate (n, x, y: 0-100 %) · on=voxel (part, voxel: [x,y,z]; a mesh model takes point: [x,y,z]) · on=sprite (anim, dir: s/sw/w/nw/n/ne/e/se, frame: from 1, x, y: px within the frame). note is a short memo.", inputSchema: { type: "object", properties: { on: { type: "string", enum: ["candidate", "voxel", "sprite"] }, n: { type: "number" }, x: { type: "number" }, y: { type: "number" }, part: { type: "string" }, voxel: { type: "array", items: { type: "number" } }, point: { type: "array", items: { type: "number" } }, anim: { type: "string" }, dir: { type: "string" }, frame: { type: "number" }, note: { type: "string" } }, required: ["on"] } },
	{ name: "see", description: "View images. what=candidates (candidate images) · concept (reference image) · voxel (the voxel model at the given angles, rendered the same way as sprites) · sprite (the whole current version sheet, or only those frames enlarged when anim or dir is given).", inputSchema: { type: "object", properties: { what: { type: "string", enum: ["candidates", "concept", "voxel", "sprite"] }, angles: { type: "array", items: { type: "number" } }, elev: { type: "number" }, anim: { type: "string" }, dir: { type: "string", description: "s · sw · w · nw · n · ne · e · se" } }, required: ["what"] } },
	{ name: "wait", description: "Wait until the app agent's job finishes (up to 300 seconds). When done, returns new messages and the next available actions. If not done, call again.", inputSchema: { type: "object", properties: { timeout_s: { type: "number" } } } },
	{ name: "docs", description: "Files: op=list (open files) · new (new file; with brief, sends the description right away) · open (path) · switch (id) · save (path, required on first save).", inputSchema: { type: "object", properties: { op: { type: "string", enum: ["list", "new", "open", "switch", "save"] }, path: { type: "string" }, id: { type: "number" }, brief: { type: "string" } }, required: ["op"] } },
	{ name: "stop", description: "Stop the app agent's running job.", inputSchema: { type: "object", properties: {} } },
	{ name: "dialog", description: "The app's open dialog (for example the crash-recovery question at startup). Without button: its title, text and button labels. With button: press that button (same as the user clicking it).", inputSchema: { type: "object", properties: { button: { type: "string", description: "label of the button to press, as listed" } } } },
	{ name: "window", description: "Screenshot of the app window as the user sees it now (macOS), with the window size and the position and size of the main layout regions in CSS pixels. For checking the layout. stage · side switch the view first (like clicking that stage or right tab).", inputSchema: { type: "object", properties: { stage: { type: "string", enum: ["image", "voxel", "anim"] }, node: { type: ["string", "null"], description: "select a node of the pipeline board: prompt · style · cands · model · anim:<id> · anims · sheet. null goes back to the whole board" }, open: { type: "boolean", description: "with node: open it over the whole board (like double-clicking it)" }, side: { type: "string", enum: ["settings", "history"] } } } },
	...(import.meta.env.DEV ? [{ name: "ui", description: "Development builds only. Drives the window with DOM events and counts them; runs no code from the request. steps: [{click: selector | {text, in, sel}}, {rclick}, {dbl}, {key, shift, meta, global}, {type: selector, value, enter}, {drag: selector, by: [dx, dy], from: [fx, fy]}, {wheel: selector, dy}, {hover}, {wait: ms}, {read: selector}, {attr: selector, name}, {count: selector}, {list: selector}]. reset: true zeroes the counters. Returns {clicks, keys, drags, out}.", inputSchema: { type: "object", properties: { steps: { type: "array" }, reset: { type: "boolean" } } } }] : []),
	{ name: "engine", description: "Engine studio (the pixel-art engine workspace; View → Engine studio). Without arguments: its state (asset, clips, view, style, frame count, render time, error). open: true/false shows or leaves it. asset · clip (null = rest pose) · view (baked, lit, albedo, normal, normal_geo, depth, ao, emission, material, motion) · workspace (model, style, anim, light, export; the older tab names render, light, mats, model, anim, export still work as tab) · layout (single, split, sizes, maps, sheet) · zoom (0 = fit, else a whole scale) · undo / redo: true · style (object, e.g. {res: 64, angle: 30, outline: \"outer\"}) · frame · playing change it like the controls do. edit: [{path, value}] changes the asset document like the model, material and animation fields do (path such as materials.jelly.color, shapes.3.prim.r, clips.idle.duration; value null removes). save: {copy: bool, name} saves the asset as a file (a built-in asset is saved as a copy; a project asset opened with act studio.open saves its project file, and render: true draws a new sheet version of the project from it). lights (list) and env set the live lights; sel: {shape, bone, key} picks what the model and animation tabs show. export: {dir, sizes: [..], frames: bool} writes the sprite sets and returns their folders. Use window to see the result.", inputSchema: { type: "object", properties: { open: { type: "boolean" }, asset: { type: "string" }, clip: { type: ["string", "null"] }, view: { type: "string" }, tab: { type: "string" }, workspace: { type: "string" }, layout: { type: "string" }, zoom: { type: "number" }, undo: { type: "boolean" }, redo: { type: "boolean" }, style: { type: "object" }, frame: { type: "number" }, playing: { type: "boolean" }, edit: { type: "array" }, save: { type: "object" }, render: { type: "boolean" }, lights: { type: "array" }, env: { type: "object" }, sel: { type: "object" }, export: { type: "object" } } } },
];
const json = (x) => [{ type: "text", text: JSON.stringify(x) }];
async function callTool(name, a = {}) {
	const d = doc();
	const needDoc = () => {
		if (!d) throw err("no file is open. Use docs op=new");
		return d;
	};
	S.via = "mcp";
	try {
		switch (name) {
			case "look":
				return json(look(d, a.messages ?? 8));
			case "act": {
				const f = ACTS[a.action];
				if (!f) throw err(`unknown action: ${a.action}. See actions in look`);
				await f(needDoc(), a.args ?? {});
				await new Promise((r) => setTimeout(r, 50));
				return json(look(doc()));
			}
			case "say": {
				const x = needDoc();
				if (x.job) throw err("a job is running. Use wait, then say");
				const text = String(a.text ?? "").trim();
				if (!text && !x.marks.length) throw err("text is empty");
				chatHost.send(text);
				await new Promise((r) => setTimeout(r, 50));
				return json(look(doc()));
			}
			case "mark":
				return json({ marks: mark(needDoc(), a) });
			case "see":
				return await see(needDoc(), a);
			case "wait":
				return json(await wait(needDoc(), a));
			case "docs":
				return json(await docs(a));
			case "stop":
				chatHost.cancel();
				return json(look(doc()));
			case "window":
				return await windowShot(a);
			case "dialog":
				return json(dialogTool(a));
			case "engine": {
				if (a.open !== undefined && !!a.open !== !!S.studio) (S.studio = !!a.open), renderAll();
				const { open, export: exp, save: sv, render: rn, ...rest } = a;
				if (Object.keys(rest).length) {
					if (!S.studio) throw err("the engine studio is closed. Call engine with open: true first");
					studioSet(rest);
				}
				// let the engine finish the render the change started
				for (let i = 0; i < 100; i++) {
					await new Promise((r) => setTimeout(r, 100));
					if (!studioState().busy && i > 1) break;
				}
				// A project asset: commit the edits, then draw a new sheet version on the board
				if (rn) {
					const cur = STUDIO.assets.find((x) => x.id === STUDIO.cur);
					if (!cur?.project) throw err("render draws the sheet of a project asset; open one with act studio.open");
					await flushProjectEdits();
					await cur.hooks.render();
				}
				if (sv) {
					const path = await studioSave(sv);
					if (!exp) return json({ saved: path, ...studioState() });
				}
				if (exp) {
					Object.assign(STUDIO.exp, exp);
					return json({ exported: await runExport(), ...studioState() });
				}
				return json(studioState());
			}
		}
		if (name === "ui" && import.meta.env.DEV) return json(await uiTool(a));
		throw err(`unknown tool: ${name}`);
	} finally {
		S.via = null;
	}
}

// Development builds only: drives the window with DOM events, to walk through tasks the way a user does and to
// count the clicks they take. steps: [{ click: sel | { text, in, sel } }, { rclick }, { dbl }, { key, shift, meta, alt, phase: "down" | "up" },
// { type: sel, value, enter }, { drag: sel, by: [dx, dy], from: [fx, fy] }, { wheel: sel, dy }, { hover }, { wait: ms },
// { read: sel }, { attr: sel, name }, { count: sel }, { list: sel }]. It runs no code from the request.
const UI = { clicks: 0, keys: 0, drags: 0 };
function uiFind(q) {
	if (typeof q === "string") return [...document.querySelectorAll(q)].find((e) => e.getClientRects().length) ?? null;
	const all = [...(q.in ? document.querySelector(q.in) : document).querySelectorAll(q.sel ?? "button, [role=tab], [role=option], [role=treeitem], .zs-li, .menu-item, label, summary")];
	const vis = all.filter((e) => e.getClientRects().length);
	const txt = (e) => e.textContent.trim(), tip = (e) => e.title || e.getAttribute("aria-label") || "";
	return vis.find((e) => txt(e) === q.text) ?? vis.find((e) => tip(e) === q.text) ?? vis.find((e) => tip(e).startsWith(q.text)) ?? vis.find((e) => txt(e).startsWith(q.text)) ?? null;
}
const uiSleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function uiTool({ steps = [], reset = false }) {
	if (reset) Object.assign(UI, { clicks: 0, keys: 0, drags: 0 });
	const out = [];
	const at = (el, f = [0.5, 0.5]) => {
		const r = el.getBoundingClientRect();
		return { clientX: r.left + r.width * f[0], clientY: r.top + r.height * f[1], bubbles: true, cancelable: true, composed: true, view: window, pointerId: 1, isPrimary: true, pointerType: "mouse" };
	};
	for (const st of steps) {
		const q = st.click ?? st.rclick ?? st.dbl ?? st.drag ?? st.type ?? st.read ?? st.attr ?? st.hover ?? st.wheel;
		const el = q !== undefined ? uiFind(q) : null;
		if (q !== undefined && !el) throw err(`ui: nothing matches ${JSON.stringify(q)} (after ${out.length} results, step ${steps.indexOf(st) + 1})`);
		const mods = { shiftKey: !!st.shift, altKey: !!st.alt, metaKey: !!st.meta, ctrlKey: !!st.ctrl };
		if (st.click !== undefined || st.dbl !== undefined) {
			if (el.disabled) throw err(`ui: ${JSON.stringify(q)} is disabled`);
			const o = { ...at(el, st.at), ...mods, button: 0, buttons: 1 };
			el.dispatchEvent(new PointerEvent("pointerdown", o)), el.dispatchEvent(new MouseEvent("mousedown", o));
			el.focus?.();
			el.dispatchEvent(new PointerEvent("pointerup", { ...o, buttons: 0 })), el.dispatchEvent(new MouseEvent("mouseup", { ...o, buttons: 0 }));
			el.dispatchEvent(new MouseEvent("click", { ...o, buttons: 0, detail: 1 }));
			UI.clicks++;
			if (st.dbl !== undefined) el.dispatchEvent(new MouseEvent("dblclick", { ...o, buttons: 0, detail: 2 })), UI.clicks++;
		} else if (st.rclick !== undefined) {
			el.dispatchEvent(new MouseEvent("contextmenu", { ...at(el, st.at), button: 2 }));
			UI.clicks++;
		} else if (st.hover !== undefined) el.dispatchEvent(new PointerEvent("pointermove", at(el, st.at)));
		else if (st.wheel !== undefined) el.dispatchEvent(new WheelEvent("wheel", { ...at(el, st.at), ...mods, deltaY: st.dy ?? -100 }));
		else if (st.drag !== undefined) {
			const a0 = at(el, st.from), b = { ...mods, button: st.button ?? 0 };
			el.dispatchEvent(new PointerEvent("pointerdown", { ...a0, ...b, buttons: 1 }));
			const n = st.moves ?? 6;
			for (let i = 1; i <= n; i++) {
				(st.via ? uiFind(st.via) : el).dispatchEvent(new PointerEvent("pointermove", { ...a0, ...b, buttons: 1, clientX: a0.clientX + (st.by[0] * i) / n, clientY: a0.clientY + (st.by[1] * i) / n }));
				await uiSleep(16);
			}
			// the element may have been replaced during the drag; the release goes to it if it is still there
			const held = el.isConnected;
			(st.via ? uiFind(st.via) : held ? el : document.body).dispatchEvent(new PointerEvent("pointerup", { ...a0, ...b, buttons: 0, clientX: a0.clientX + st.by[0], clientY: a0.clientY + st.by[1] }));
			out.push({ held });
			UI.drags++;
		} else if (st.type !== undefined) {
			el.focus();
			const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set;
			set ? set.call(el, st.value) : (el.value = st.value);
			el.dispatchEvent(new Event("input", { bubbles: true }));
			el.dispatchEvent(new Event("change", { bubbles: true }));
			if (st.enter) el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
			UI.keys++;
		} else if (st.key !== undefined) {
			const code = st.code ?? (/^[0-9]$/.test(st.key) ? `Digit${st.key}` : st.key.length === 1 && /[a-z]/i.test(st.key) ? `Key${st.key.toUpperCase()}` : st.key === " " ? "Space" : st.key);
			const o = { key: st.key, code, ...mods, bubbles: true, cancelable: true };
			const target = st.on ? uiFind(st.on) : document.activeElement && document.activeElement !== document.body && !st.global ? document.activeElement : document.body;
			if (st.global) document.activeElement?.blur?.();
			if (st.phase !== "up") target.dispatchEvent(new KeyboardEvent("keydown", o));
			if (st.phase !== "down") target.dispatchEvent(new KeyboardEvent("keyup", o));
			UI.keys++;
		} else if (st.read !== undefined) out.push(/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) ? (el.type === "checkbox" ? el.checked : el.value) : el.textContent.trim().slice(0, 300));
		else if (st.attr !== undefined) out.push(st.name === "class" ? el.className : st.name === "rect" ? (({ x, y, width, height }) => [x, y, width, height].map(Math.round))(el.getBoundingClientRect()) : (el.style[st.name] || el.getAttribute(st.name) || getComputedStyle(el)[st.name]));
		else if (st.count !== undefined) out.push(document.querySelectorAll(st.count).length);
		else if (st.list !== undefined) out.push([...document.querySelectorAll(st.list)].filter((e) => e.getClientRects().length).slice(0, st.max ?? 40).map((e) => (e.textContent.trim() || e.title || e.getAttribute("aria-label") || e.className).slice(0, 40)));
		await uiSleep(st.wait ?? 80);
	}
	return { ...UI, out };
}

async function handle(msg) {
	const { id, method, params } = msg;
	const ok = (result) => ({ jsonrpc: "2.0", id, result });
	if (id === undefined) return null; // notifications/*: no reply
	if (method === "initialize") {
		const want = params?.protocolVersion;
		return ok({ protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: "zoetropixel", version: VERSION }, instructions: INSTRUCTIONS });
	}
	if (method === "ping") return ok({});
	if (method === "tools/list") return ok({ tools: TOOLS });
	if (method === "tools/call") {
		try {
			return ok({ content: await callTool(params?.name, params?.arguments ?? {}) });
		} catch (e) {
			return ok({ content: [{ type: "text", text: String(e.message ?? e) }], isError: true });
		}
	}
	return { jsonrpc: "2.0", id, error: { code: -32601, message: `unknown method: ${method}` } };
}

export async function startMcp() {
	await listen("mcp-request", async (e) => {
		const { id, body } = e.payload;
		let out = "";
		try {
			const msg = JSON.parse(body);
			const res = Array.isArray(msg) ? (await Promise.all(msg.map(handle))).filter(Boolean) : await handle(msg);
			out = res && (!Array.isArray(res) || res.length) ? JSON.stringify(res) : "";
		} catch {
			out = JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "not JSON" } });
		}
		invoke("mcp_reply", { id, body: out });
	});
	mcpPort = await invoke("mcp_port").catch(() => null);
	return mcpPort;
}
