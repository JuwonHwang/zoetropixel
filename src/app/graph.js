// Node canvas: the whole pipeline on one board (prompt · style → candidates → 3D model → one node per motion → sprite sheet).
// Click a node to show its settings in the right panel; double-click to open it over the whole board (Esc goes back).
// A new file starts here: the prompt node is the input. A result node appears (with a short animation) when its task starts;
// there are no empty placeholder nodes. The layout is fixed (no rewiring); the board scrolls when it is larger than the screen
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { ASSETS, animDesc, animLabel, candKey, doc, drawFrame, frameIndex, h, icon, isEngine, isMesh, presetOf, sheetOf, verAnims } from "./state.js";
import { curVer } from "./files.js";
import { timingOf } from "./timing.js";
import { render as renderVoxel, restHeight } from "./voxel.js";
import { ENGINE_NAMES } from "./agent.js";
import { IMAGE_EXT, addOwnImage, addRefs, blobUrl, effEngine, fileUrl, lightOf, outlineColor, pickOwnImage, pickRefs, realSuggestBrief, removeRef, runPromptAction, setBrief, styleOf } from "./flow.js";
import { drawers, renderAll } from "./view.js";
import { engineStill } from "./project.js";
import { t } from "../i18n/i18n.js";

// Node id → the stage whose view and settings it opens
export const nodeStage = (id) => (id === "prompt" || id === "style" || id === "cands" ? "image" : id === "model" ? "voxel" : "anim");
export const animOfNode = (id) => (id?.startsWith("anim:") ? id.slice(5) : null);
// The node that stands for a stage (keys 1–3, older calls that switch stages, a job moving to the next stage)
export const stageNode = (d, s) => (s === "image" ? "cands" : s === "voxel" ? "model" : "sheet");
// The node to select when nothing is selected: where the work is now
export function defaultNode(d) {
	if (d.versions.length) return "sheet";
	if (d.model) return "model";
	return d.cands.length ? "cands" : "prompt";
}
// The selected node, if it still exists (a removed motion falls back to where the work is)
export function validNode(d) {
	const id = d.node;
	return id && nodeIds(d).includes(id) ? id : defaultNode(d);
}
const posed = (d, a) => !!d.model?.anims?.[a];
// The part of the pipeline the running task is on: plan · cands · model · poses · draw
export function jobPart(d) {
	const j = d.job;
	if (!j) return null;
	if (j.kind === "build" || j.kind === "anim") return j.part ?? (j.kind === "anim" ? "poses" : null);
	if (j.kind === "plan" || j.part === "plan") return "plan";
	if (j.kind === "create") return "cands";
	if (j.kind === "voxel") return "model";
	if (j.kind === "feedback") return j.stage === "voxel" ? "model" : "draw";
	return null;
}
// Nodes that exist now. Prompt and style always; a result node from the moment its task starts
export function nodeIds(d) {
	const part = jobPart(d);
	const ids = ["prompt", "style"];
	if (d.cands.length || part === "cands") ids.push("cands");
	if (d.model || part === "model") ids.push("model");
	const making = part === "poses" ? d.anims.find((a) => !posed(d, a)) : null;
	for (const a of d.anims) if (posed(d, a) || a === making) ids.push(`anim:${a}`);
	if (d.versions.length || part === "draw") ids.push("sheet");
	if (d.model && !d.job) ids.push("anims");
	return ids;
}
export function nodeName(d, id) {
	const a = animOfNode(id);
	if (a) return animLabel(d, a);
	return t({ prompt: "Prompt", style: "Style", cands: "Candidate images", model: "3D model", sheet: "Sprite sheet", anims: "Add motion" }[id] ?? id);
}

const PRESET_NAME = { side: "Side view", quarter: "Quarter view", top: "Top-down", custom: "Custom" };
// Columns. Motion nodes stack in their own column; the others keep fixed heights
const COL = { prompt: [20, 270], cands: [334, 240], model: [618, 230], anim: [892, 200], sheet: [1136, 300] };
const ANIM_H = 122,
	ANIM_GAP = 10,
	TOP = 14;
export const WORLD_W = 1460;

// Where every node sits for this document
export function layout(d) {
	const ids = nodeIds(d);
	const anims = ids.filter((id) => id.startsWith("anim:"));
	const animBottom = TOP + anims.length * (ANIM_H + ANIM_GAP) + 40;
	// Fill the board's height; taller only when the motions need it (then it scrolls)
	const avail = (document.querySelector(".canvas-area")?.clientHeight ?? 730) - TOP * 2 - 12;
	const H = Math.max(440, avail, animBottom - TOP);
	const tall = Math.min(410, H);
	const box = (col, y, hgt) => ({ x: COL[col][0], w: COL[col][1], y, h: hgt });
	const mid = TOP + H / 2;
	const all = {
		prompt: box("prompt", TOP, Math.round(H * 0.58)),
		style: box("prompt", TOP + Math.round(H * 0.58) + 24, H - Math.round(H * 0.58) - 24),
		cands: box("cands", Math.round(mid - tall / 2), tall),
		model: box("model", Math.round(mid - tall / 2), tall),
		sheet: box("sheet", TOP, H),
		anims: box("anim", TOP + anims.length * (ANIM_H + ANIM_GAP), 40),
	};
	anims.forEach((id, i) => (all[id] = box("anim", TOP + i * (ANIM_H + ANIM_GAP), ANIM_H)));
	const L = Object.fromEntries(ids.map((id) => [id, all[id]]));
	// As wide as the nodes that exist, so a new file does not scroll sideways
	const W = Math.max(...Object.values(L).map((b) => b.x + b.w)) + 24;
	return { L, H: H + TOP * 2, W };
}
const EDGES = (d) => [["prompt", "cands", 0.4], ["style", "cands", 0.75], ["cands", "model", 0.5], ...d.anims.flatMap((a, i) => [["model", `anim:${a}`, 0.5], [`anim:${a}`, "sheet", Math.min(0.9, 0.1 + i * 0.07)]]), ["style", "sheet", 0.72]];

// done · run · wait for each node. The fixed-size icon is the only state shown on the board; the words are in the panel and status bar
export function nodeState(d, id) {
	const part = jobPart(d);
	const a = animOfNode(id);
	if (id === "prompt" || id === "style") return part === "plan" ? "run" : d.plan || d.created ? "ok" : "wait";
	if (id === "cands") return part === "cands" ? "run" : "ok";
	if (id === "model") return part === "model" ? "run" : "ok";
	if (a) return posed(d, a) ? "ok" : "run";
	if (id === "sheet") return part === "draw" ? "run" : "ok";
	return "ok";
}

// A value with where it came from: ✦ the plan read it from the prompt, ✎ changed by hand
const SRC = { plan: ["✦", "Set from the prompt"], user: ["✎", "Changed by you"] };
const srcMark = (src) => (SRC[src] ? h("i", { className: `gn-src ${src}`, title: t(SRC[src][1]) }, SRC[src][0]) : null);
const kv = (k, v, src) => h("div", { className: "gn-kv" }, k ? h("span", {}, k) : null, h("b", {}, v), srcMark(src));
const well = (hgt) => h("div", { className: "gn-well", style: `height:${hgt}px` });

// A small picture enlarged by a whole number to fit the box
function pxThumb(src, w, hgt, size) {
	const k = Math.max(1, Math.floor(size / Math.max(w, hgt)));
	const cv = h("canvas", { className: "gn-px", width: w * k, height: hgt * k, "aria-hidden": "true" });
	const ctx = cv.getContext("2d");
	ctx.imageSmoothingEnabled = false;
	ctx.drawImage(src, 0, 0, cv.width, cv.height);
	return h("div", { className: "gn-thumb", style: `height:${size}px` }, cv);
}
// 3D model thumbnail: the model drawn by the sprite renderer from the front, cached until the model or the look changes.
// An engine project shows the rest pose drawn by the engine
function modelThumb(d, size) {
	if (isEngine(d)) {
		const im = engineStill(d, 0);
		return im ? pxThumb(im, im.naturalWidth, im.naturalHeight, size) : well(size);
	}
	const key = `${d.height}:${d.elev}:${d.palette?.colors?.join()}:${outlineColor(d)}:${styleOf(d)}`;
	if (d._gThumb?.model !== d.model || d._gThumb.key !== key) {
		try {
			const im = renderVoxel(d.model, { angle: 0, elev: d.elev, scale: Math.max(0.1, d.height / restHeight(d.model)), palette: d.palette?.colors ?? null, outline: outlineColor(d), style: styleOf(d), lightDir: lightOf(d) });
			const c = Object.assign(document.createElement("canvas"), { width: im.w, height: im.h });
			c.getContext("2d").putImageData(new ImageData(im.data, im.w, im.h), 0, 0);
			d._gThumb = { model: d.model, key, canvas: c };
		} catch {
			d._gThumb = { model: d.model, key, canvas: null };
		}
	}
	const src = d._gThumb.canvas;
	return src ? pxThumb(src, src.width, src.height, size) : well(size);
}
// 3D method of the project, as shown on the board
export const methodName = (d) => t(isEngine(d) ? "Engine" : isMesh(d) ? "Mesh" : "Voxel");
// Whether a motion of an engine project repeats: from the clip once it exists, else from the request. null = not known
const loopOf = (d, a) => (isEngine(d) ? (d.model?.anims?.[a]?.loop ?? d.loops?.[a] ?? null) : null);
// One motion, front view, playing
function animThumb(d, a, size) {
	const v = curVer(d);
	if (!v || !verAnims(v.src).includes(a)) return well(size);
	const m = sheetOf(v.src);
	const k = Math.max(1, Math.floor(size / Math.max(m.w, m.h)));
	const cv = h("canvas", { className: "gn-px", "aria-hidden": "true" });
	let f = 0;
	const draw = () => drawFrame(cv, v.src, frameIndex(v.src, a, "s", f), k);
	draw();
	drawers.push({ tick: () => (f++, draw()), every: 200 });
	return h("div", { className: "gn-thumb", style: `width:${size}px;height:${size}px` }, cv);
}
// Sprite sheet: the first frames of each motion, front view, one row per motion
function sheetThumb(d, width, maxH) {
	const v = curVer(d);
	if (!v) return well(maxH);
	const m = sheetOf(v.src);
	const anims = verAnims(v.src);
	const rows = anims.length ? anims : ["idle"];
	const cols = Math.max(1, Math.floor(width / (m.w + 2)));
	const k = Math.max(1, Math.min(Math.floor(width / (cols * m.w)), Math.floor(maxH / (rows.length * m.h))));
	const cv = h("canvas", { className: "gn-px", width: cols * m.w * k, height: rows.length * m.h * k, "aria-hidden": "true" });
	const ctx = cv.getContext("2d");
	ctx.imageSmoothingEnabled = false;
	const tmp = document.createElement("canvas");
	rows.forEach((a, r) => {
		for (let c = 0; c < cols; c++) {
			drawFrame(tmp, v.src, frameIndex(v.src, a, "s", c), 1);
			ctx.drawImage(tmp, c * m.w * k, r * m.h * k, m.w * k, m.h * k);
		}
	});
	return h("div", { className: "gn-thumb" }, cv);
}

// Prompt node: the input of a new file. Editable until the 3D model exists; after a plan it shows the text with the
// phrases the plan used marked, and a click goes back to editing. Reference images sit under the text
function promptBody(d) {
	const editable = !d.voxel && !d.job;
	const editing = editable && (!d.plan || d._editPrompt || !d.brief.trim());
	return h(
		"div",
		{ className: "gn-body gn-pbody" },
		editing ? promptBox(d) : promptText(d, editable),
		refStrip(d, editable),
		editing && !d.created && !d.brief.trim() ? h("div", { className: "gn-foot" }, h("button", { type: "button", className: "gn-ghost", onclick: (e) => (e.stopPropagation(), realSuggestBrief(d), renderAll()) }, t("Example"))) : null,
	);
}
// The text box is kept across redraws (the board is rebuilt on every render) so typing, the caret and the IME survive
function promptBox(d) {
	let ta = d._gTa;
	if (!ta) {
		ta = d._gTa = h("textarea", { className: "gn-edit", placeholder: t("What should we make?"), "aria-label": t("Prompt"), spellcheck: "false" });
		// The main button turns on and off with the text; redraw only then, and not while the IME is composing
		const sync = () => {
			const was = !!d.brief.trim();
			setBrief(d, ta.value);
			if (was !== !!d.brief.trim()) renderAll();
		};
		ta.addEventListener("input", (e) => !e.isComposing && sync());
		ta.addEventListener("compositionend", sync);
		ta.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) e.preventDefault(), (d._editPrompt = false), runPromptAction(d);
			else if (e.key === "Escape") ta.blur();
		});
		ta.addEventListener("paste", (e) => {
			const imgs = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
			if (!imgs.length) return;
			e.preventDefault();
			Promise.all(imgs.map(blobUrl)).then((urls) => addRefs(d, urls));
		});
		ta.addEventListener("blur", () => {
			if (d._gKeep || !d.plan || !d._editPrompt) return;
			d._editPrompt = false;
			renderAll();
		});
		["click", "dblclick", "pointerdown"].forEach((k) => ta.addEventListener(k, (e) => e.stopPropagation()));
		ta.addEventListener("focus", () => d.node !== "prompt" && selectNode(d, "prompt"));
	}
	if (document.activeElement !== ta && ta.value !== (d.brief ?? "")) ta.value = d.brief ?? "";
	return ta;
}
// The prompt with the phrases the plan was based on marked
function promptText(d, editable) {
	const text = d.brief || "–";
	const spans = [];
	for (const q of d.plan?.quotes ?? []) for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + q.length)) spans.push([i, i + q.length]);
	spans.sort((a, b) => a[0] - b[0]);
	const out = [];
	let at = 0;
	for (const [a, b] of spans) {
		if (b <= at) continue;
		if (a > at) out.push(text.slice(at, a));
		out.push(h("mark", {}, text.slice(Math.max(a, at), b)));
		at = b;
	}
	out.push(text.slice(at));
	const edit = (e) => {
		e.stopPropagation();
		d._editPrompt = true;
		selectNode(d, "prompt");
		requestAnimationFrame(() => d._gTa?.focus());
	};
	return h("p", { className: `gn-prompt selectable${editable ? " editable" : ""}`, title: editable ? t("Click to edit") : undefined, onclick: editable ? edit : undefined }, ...out);
}
function refStrip(d, editable) {
	const refs = (d.refs ?? []).filter((k) => ASSETS.has(k));
	if (!refs.length && !editable) return null;
	return h(
		"div",
		{ className: "gn-refs", role: "list", "aria-label": t("Reference images") },
		...refs.map((k, n) =>
			h(
				"span",
				{ className: "gn-ref", role: "listitem", title: t("Reference image {n}", { n: n + 1 }), style: `background-image:url("${ASSETS.get(k).url}")` },
				editable ? h("button", { type: "button", className: "gn-ref-x", "aria-label": t("Remove reference image {n}", { n: n + 1 }), onclick: (e) => (e.stopPropagation(), removeRef(d, k)) }, icon("x", 10)) : null,
			),
		),
		editable ? h("button", { type: "button", className: "gn-ref-add", title: t("Add reference images"), "aria-label": t("Add reference images"), onclick: (e) => (e.stopPropagation(), pickRefs(d)) }, icon("plus", 14)) : null,
	);
}
// Candidates: the agent's and the user's own (marked). One image fills the node; more go two per row
function candsBody(d, box, st) {
	const shown = d.cands.slice(0, 6);
	const pick = d.candSel ?? d.concept ?? d.suggest ?? d.cands[0];
	const canAdd = !d.job && !d.voxel && shown.length > 1;
	const avail = box.h - 28 - 3 * 22 - 26;
	const cols = shown.length === 1 ? 1 : 2;
	const n = shown.length ? shown.length + (canAdd ? 1 : 0) : 4;
	const rows = Math.ceil(n / cols);
	const size = Math.max(40, Math.floor(Math.min((box.w - 12 - (cols - 1) * 6) / cols, (avail - (rows - 1) * 6) / rows)));
	const sz = `width:${size}px;height:${size}px`;
	const cells = shown.length
		? shown.map((i) => h("div", { className: "gn-cand", style: sz }, h("img", { src: ASSETS.get(candKey(i, d))?.url, alt: t("Candidate {n}", { n: i + 1 }), draggable: "false", className: i === pick ? "on" : d.concept != null ? "dim" : "", style: sz }), d.mine?.includes(i) ? h("span", { className: "gn-mine" }, t("My image")) : null))
		: Array.from({ length: 4 }, () => h("i", { className: st === "run" ? "pulse" : "", style: sz }));
	if (canAdd) cells.push(h("button", { type: "button", className: "gn-cadd", style: sz, title: t("Add my image"), "aria-label": t("Add my image"), onclick: (e) => (e.stopPropagation(), pickOwnImage(d)) }, icon("plus", 16)));
	return h("div", { className: "gn-body" }, h("div", { className: `gn-cands${cols === 1 ? " one" : ""}` }, ...cells), h("div", { className: "gn-kvs" }, kv(t("Count"), String(d.cands.length || "–")), kv(t("Image engine"), ENGINE_NAMES[effEngine(d)] ?? "–"), kv(t("Chosen"), d.concept != null ? String(d.concept + 1) : "–")));
}

function nodeBody(d, id, box, st) {
	const a = animOfNode(id);
	if (id === "prompt") return promptBody(d);
	if (id === "style") {
		const cols = d.palette?.colors ?? [];
		const p = presetOf(d).k;
		return h(
			"div",
			{ className: "gn-body" },
			cols.length ? h("div", { className: "gn-swatch" }, ...cols.slice(0, 32).map((c) => h("i", { style: `background:${c}` }))) : null,
			h("div", { className: "gn-kvs" }, kv(t("Palette"), d.palette?.name ? t(d.palette.name) : t("Agent picks"), d.src?.palette), kv(t("View angle"), p === "custom" ? `${d.elev}°` : `${t(PRESET_NAME[p])} ${d.elev}°`, d.src?.elev), kv(t("Height"), `${d.height}px`, d.src?.height)),
		);
	}
	if (id === "cands") return candsBody(d, box, st);
	if (id === "model") return h("div", { className: "gn-body" }, d.model ? modelThumb(d, box.w - 16) : well(box.w - 16), h("div", { className: "gn-kvs" }, kv(t("3D method"), methodName(d), d.src?.method), kv(t("Height"), `${d.height}px`, d.src?.height)));
	if (a) {
		const b = d.model?.anims?.[a];
		const x = timingOf(d.frames, b ? { [a]: b.base ?? { frames: b.frames.length, fps: b.fps } } : null, a);
		const sec = x.sec == null ? t("Auto") : t("{n}s", { n: Math.round(x.sec * 100) / 100 });
		const n = x.n == null ? t("Auto") : t("{n} frames", { n: x.n });
		const loop = loopOf(d, a);
		return h("div", { className: "gn-arow" }, animThumb(d, a, 64), h("div", { className: "gn-acol" }, h("div", { className: "gn-desc", title: animDesc(d, a) }, animDesc(d, a)), h("div", { className: "gn-kvs" }, kv("", sec), kv("", n), loop == null ? null : kv("", t(loop ? "Loop" : "Once")))));
	}
	if (id === "sheet") {
		const v = curVer(d);
		const m = v ? sheetOf(v.src) : null;
		return h("div", { className: "gn-body grow" }, h("div", { className: "gn-sheet" }, sheetThumb(d, box.w - 16, box.h - 150)), h("div", { className: "gn-kvs" }, kv(t("Directions"), String(d.angles.length), d.src?.angles), kv(t("Frame size"), m ? `${m.w}×${m.h}` : "–"), kv(t("Version"), v ? `v${v.n}` : "–")));
	}
	return null;
}

const curve = ([x1, y1], [x2, y2]) => {
	const m = Math.max(30, (x2 - x1) / 2);
	return `M${x1} ${y1} C${x1 + m} ${y1}, ${x2 - m} ${y2}, ${x2} ${y2}`;
};
const SVG = "http://www.w3.org/2000/svg";
const svg = (tag, attrs) => {
	const el = document.createElementNS(SVG, tag);
	for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
	return el;
};
function edgeLayer(d, L, H, W, ids, age) {
	const root = svg("svg", { class: "g-edges", width: W, height: H, "aria-hidden": "true" });
	const dots = new Set();
	for (const [a, b, f] of EDGES(d)) {
		if (!L[a] || !L[b]) continue;
		const p = [L[a].x + L[a].w, L[a].y + L[a].h / 2],
			q = [L[b].x, L[b].y + L[b].h * f];
		const st = ids[b];
		const path = svg("path", { d: curve(p, q), class: `${st === "ok" ? "" : st}${age(b) != null ? " enter" : ""}` });
		if (age(b) != null) path.style.animationDelay = `${-age(b)}ms`;
		root.append(path);
		dots.add(p.join()).add(q.join());
	}
	for (const s of dots) {
		const [x, y] = s.split(",");
		root.append(svg("circle", { cx: x, cy: y, r: 3.5 }));
	}
	return root;
}

let clickTimer = 0;
// The board shown in place of a stage view when no node is open
export function graphBoard(d) {
	const { L, H, W } = layout(d);
	const ids = Object.fromEntries(Object.keys(L).map((id) => [id, nodeState(d, id)]));
	const sel = validNode(d);
	// Nodes that just appeared play their entrance; a redraw in the middle continues it (negative delay) instead of restarting
	const now = performance.now();
	const born = (d._gBorn ??= {});
	const fresh = d._gSeen ? Object.keys(L).filter((id) => !d._gSeen.has(id)) : [];
	for (const id of fresh) born[id] = now;
	d._gSeen = new Set(Object.keys(L));
	const age = (id) => (born[id] != null && now - born[id] < 600 ? now - born[id] : null);
	const enter = (id) => (age(id) != null ? " enter" : "");
	const delay = (id) => (age(id) != null ? `;animation-delay:${120 - age(id)}ms` : "");
	// Keep the prompt box focused while the board is rebuilt around it
	const ta = d._gTa;
	const keep = ta && document.activeElement === ta ? { s: ta.selectionStart, e: ta.selectionEnd, y: ta.scrollTop } : null;
	if (keep) d._gKeep = true;
	const nodes = Object.entries(L).map(([id, box]) => {
		if (id === "anims")
			return h("button", { type: "button", className: `gn-add${sel === id ? " sel" : ""}${enter(id)}`, "data-node": id, style: pos(box) + delay(id), disabled: !!d.job, onclick: () => selectNode(d, id) }, icon("plus", 13), t("Add motion"));
		const st = ids[id];
		const mark = st === "ok" ? h("span", { className: "gn-st ok" }, icon("check", 10)) : h("span", { className: `gn-st ${st}` });
		return h(
			"div",
			{
				className: `gnode ${st}${sel === id ? " sel" : ""}${enter(id)}`,
				"data-node": id,
				role: "button",
				tabIndex: 0,
				"aria-pressed": String(sel === id),
				"aria-label": nodeName(d, id),
				title: t("Double-click to open"),
				style: pos(box) + delay(id),
				onclick: () => (clearTimeout(clickTimer), (clickTimer = setTimeout(() => selectNode(d, id), 180))),
				ondblclick: () => (clearTimeout(clickTimer), openNode(d, id)),
				onkeydown: (e) => (e.key === "Enter" ? (e.preventDefault(), openNode(d, id)) : e.key === " " ? (e.preventDefault(), selectNode(d, id)) : null),
			},
			h("header", {}, mark, h("span", { className: "gn-name" }, nodeName(d, id))),
			nodeBody(d, id, box, st),
		);
	});
	const world = h("div", { className: "g-world", style: `width:${W}px;height:${H}px` }, edgeLayer(d, L, H, W, ids, age), ...nodes);
	const board = h("div", { className: "g-board", role: "group", "aria-label": t("Pipeline") }, world);
	const user = () => (d._gUserAt = Date.now());
	board.addEventListener("wheel", user, { passive: true });
	board.addEventListener("pointerdown", user);
	// Keep the scroll position across redraws (the board is rebuilt on every render).
	// A microtask, not a frame callback: it runs once the render has put the board in the page and before the next paint,
	// and the webview pauses frame callbacks while the window is hidden
	queueMicrotask(() => {
		// A later render already replaced this board
		if (!board.isConnected) return;
		if (d._gScroll) ((board.scrollLeft = d._gScroll.x), (board.scrollTop = d._gScroll.y));
		board.onscroll = () => (d._gScroll = { x: board.scrollLeft, y: board.scrollTop });
		if (keep && ta.isConnected) {
			ta.focus({ preventScroll: true });
			ta.setSelectionRange(keep.s, keep.e);
			ta.scrollTop = keep.y;
		}
		d._gKeep = false;
		// A node that appears off screen is scrolled into view, unless the user scrolled the board in the last moments.
		// A node selected from outside the board (MCP, shortcuts) is scrolled into view as well
		const last = fresh.filter((id) => id !== "anims").at(-1);
		const want = d._gReveal ?? (last && Date.now() - (d._gUserAt ?? 0) > 1500 ? last : null);
		d._gReveal = null;
		if (want && L[want]) reveal(d, board, L[want]);
	});
	return board;
}
const pos = (b) => `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px`;
// Scroll the least distance that shows the box. The scroll is immediate: the board is rebuilt on every render
// (every frame while a motion plays), which would stop a smooth scroll before its position is recorded
function reveal(d, board, b) {
	const M = 24;
	const near = (cur, view, lo, size) => (size + M * 2 > view || lo - M < cur ? lo - M : lo + size + M > cur + view ? lo + size + M - view : cur);
	const x = Math.max(0, near(board.scrollLeft, board.clientWidth, b.x, b.w));
	const y = Math.max(0, near(board.scrollTop, board.clientHeight, b.y, b.h));
	if (x === board.scrollLeft && y === board.scrollTop) return;
	d._gScroll = { x, y };
	board.scrollTo({ left: x, top: y });
}

// Small map of the board shown while a node is open; click a node to open that one instead
export function miniMap(d) {
	const { L, H } = layout(d);
	const k = 200 / WORLD_W;
	const root = svg("svg", { width: 200, height: Math.round(H * k), class: "g-mini-svg" });
	for (const [a, b, f] of EDGES(d)) if (L[a] && L[b]) root.append(svg("path", { d: curve([(L[a].x + L[a].w) * k, (L[a].y + L[a].h / 2) * k], [L[b].x * k, (L[b].y + L[b].h * f) * k]) }));
	for (const [id, b] of Object.entries(L)) {
		if (id === "anims") continue;
		const r = svg("rect", { x: b.x * k, y: b.y * k, width: b.w * k, height: b.h * k, rx: 2, class: id === d.focus ? "cur" : "" });
		const tt = svg("title", {});
		tt.textContent = nodeName(d, id);
		r.append(tt);
		r.addEventListener("click", () => openNode(d, id));
		root.append(r);
	}
	return h("div", { className: "g-mini", role: "navigation", "aria-label": t("Pipeline") }, root);
}

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export function selectNode(d, id) {
	d.node = id;
	d._gReveal = id;
	d.stage = nodeStage(id);
	d.follow = false;
	d.target = d.stage;
	const a = animOfNode(id);
	if (a) d.view.anim = a;
	renderAll();
}
// Open a node over the whole board: the node's box grows into the stage view
export function openNode(d, id) {
	if (id === "anims" || id === "prompt" || id === "style") return selectNode(d, id);
	const from = document.querySelector(`.gnode[data-node="${CSS.escape(id)}"]`)?.getBoundingClientRect();
	d.focus = id;
	selectNode(d, id);
	if (!from || reduced()) return;
	requestAnimationFrame(() => {
		const st = document.querySelector(".canvas-area .stage");
		const to = st?.getBoundingClientRect();
		if (!to) return;
		st.animate([{ transformOrigin: "0 0", transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`, opacity: 0.5 }, { transformOrigin: "0 0", transform: "none", opacity: 1 }], { duration: 340, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" });
	});
}
// Back to the board: it shrinks from the open node to its place
export function closeNode(d) {
	if (!d.focus) return;
	const id = d.focus;
	const from = document.querySelector(".canvas-area")?.getBoundingClientRect();
	d.focus = null;
	renderAll();
	if (!from || reduced()) return;
	requestAnimationFrame(() => {
		const node = document.querySelector(`.gnode[data-node="${CSS.escape(id)}"]`);
		const world = document.querySelector(".g-world");
		if (!node || !world) return;
		node.scrollIntoView({ block: "nearest", inline: "nearest" });
		const n = node.getBoundingClientRect(),
			w = world.getBoundingClientRect();
		const s = Math.min(from.width / n.width, from.height / n.height);
		const ox = n.left - w.left + n.width / 2,
			oy = n.top - w.top + n.height / 2;
		world.animate([{ transformOrigin: `${ox}px ${oy}px`, transform: `scale(${s})`, opacity: 0.4 }, { transformOrigin: `${ox}px ${oy}px`, transform: "none", opacity: 1 }], { duration: 320, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" });
	});
}

// Images dropped on the window: on the prompt node they become reference images; anywhere else on the board, the user's own
// image as a candidate. The window takes file drops natively, so the target is found from the drop position
export function initBoardDrop() {
	let paths = [];
	let over = null;
	const mark = (el) => {
		if (over === el) return;
		over?.classList.remove("drop-on");
		over = el;
		el?.classList.add("drop-on");
	};
	const target = (pos) => {
		const el = document.elementFromPoint(pos.x / devicePixelRatio, pos.y / devicePixelRatio);
		const d = doc();
		if (!d || d.job || d.voxel || !el) return null;
		const prompt = el.closest('.gnode[data-node="prompt"]');
		if (prompt) return { el: prompt, kind: "ref" };
		const area = el.closest(".canvas-area");
		return area ? { el: area, kind: "own" } : null;
	};
	getCurrentWebview()
		.onDragDropEvent((e) => {
			const p = e.payload;
			if (p.type === "leave") return mark(null);
			if (p.type === "enter") paths = p.paths.filter((f) => IMAGE_EXT.test(f));
			const to = paths.length ? target(p.position) : null;
			if (p.type !== "drop") return mark(to?.el ?? null);
			mark(null);
			const d = doc();
			if (!to || !d) return;
			const list = paths;
			(async () => {
				if (to.kind === "ref") await addRefs(d, await Promise.all(list.map(fileUrl)));
				else for (const f of list) await addOwnImage(d, await fileUrl(f));
			})();
		})
		.catch(() => {});
	// A pasted image outside text fields is the user's own image (inside the prompt box it is a reference image)
	addEventListener("paste", (e) => {
		const d = doc();
		if (!d || d.job || d.voxel || e.target.closest?.("input, textarea, [contenteditable]") || !document.querySelector(".canvas-area")) return;
		const imgs = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
		if (!imgs.length) return;
		e.preventDefault();
		(async () => {
			for (const f of imgs) await addOwnImage(d, await blobUrl(f));
		})();
	});
}
