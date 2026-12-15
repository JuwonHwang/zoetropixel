// What the request bar and the right panel work on, within the open asset's stage. An asset has four stages, each a
// tab: request (prompt, references, candidate images) → model (the studio's model workspaces) → animation (the studio's
// animation workspace) → sheet (the rendered versions). A node is the part of a stage a request goes to.
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { ASSETS, animLabel, doc, h, icon } from "./state.js";
import { IMAGE_EXT, addOwnImage, addRefs, blobUrl, fileUrl, ownImageOk, pickRefs, realSuggestBrief, removeRef, runPromptAction, setBrief } from "./flow.js";
import { renderAll } from "./view.js";
import { ST } from "./studio.js";
import { t } from "../i18n/i18n.js";

export const STAGE_IDS = ["image", "model", "motion", "sheet"];
export const STAGE_LABEL = { image: "Request", model: "Model", motion: "Animation", sheet: "Sheet" };
// Node id → its stage
export const nodeStage = (id) => (id === "prompt" || id === "style" || id === "cands" ? "image" : id === "model" ? "model" : id?.startsWith("anim:") ? "motion" : "sheet");
export const animOfNode = (id) => (id?.startsWith("anim:") ? id.slice(5) : null);
// The node a stage's requests go to
export function stageNode(d, s) {
	if (s === "image") return d.cands.length ? "cands" : "prompt";
	if (s === "model") return "model";
	if (s === "motion") {
		const a = ST.clip && d.model?.anims?.[ST.clip] ? ST.clip : d.anims.find((x) => d.model?.anims?.[x]);
		return a ? `anim:${a}` : "anims";
	}
	return "sheet";
}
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
// The part of the asset the running job works on now: plan · cands · model · poses · fix (an agent change that may
// touch the model and the animations) · draw (the sheet). The job sets it as it goes; null while it prepares.
export function jobPart(d) {
	const j = d.job;
	if (!j) return null;
	if (j.part) return j.part;
	if (j.kind === "plan") return "plan";
	if (j.kind === "create") return "cands";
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
export function selectNode(d, id) {
	d.node = id;
	d.stage = nodeStage(id);
	d.follow = false;
	d.target = d.stage;
	const a = animOfNode(id);
	if (a) d.view.anim = a;
	renderAll();
}
// Stages that can be shown: the model and animation stages once there is a model (or while it is built), the sheet
// once there is a version. The stage tabs, the View menu and the keys use the same rule.
export function stageOpen(d, s) {
	if (!d) return false;
	return { image: true, model: !!d.voxel || jobPart(d) === "model", motion: !!d.voxel, sheet: !!d.voxel || d.versions.length > 0 }[s] ?? false;
}
// A stage tab: shows the stage and points requests at its node
export function setStage(d, s) {
	if (!d || !STAGE_IDS.includes(s) || !stageOpen(d, s)) return;
	d.stage = s;
	d.follow = false;
	d.node = stageNode(d, s);
	d.target = s;
	renderAll();
}
// What a stage tab shows next to its name: done, working, or not reachable yet
export function stageState(d, s) {
	const part = jobPart(d);
	const working = { image: part === "plan" || part === "cands", model: part === "model" || part === "fix", motion: part === "poses" || part === "fix", sheet: part === "draw" }[s];
	if (working) return "working";
	if (s === "image") return d.concept != null || d.voxel ? "done" : d.cands.length ? "open" : "none";
	if (s === "model") return d.voxel ? "done" : "none";
	if (s === "motion") return Object.keys(d.model?.anims ?? {}).length ? "done" : "none";
	return d.versions.length ? "done" : "none";
}

// ---------- The request: prompt and reference images (top of the request stage) ----------
// The prompt and the reference images stay editable after the model exists: a fix by the agent reads them
export function promptCard(d) {
	const editable = !d.job;
	const editing = editable && (!d.plan || d._editPrompt || !d.brief.trim());
	return h(
		"div",
		{ className: "req-card", "data-drop": "ref" },
		h(
			"div",
			{ className: "req-head" },
			h("b", {}, t("Prompt")),
			h("span", { className: "grow" }),
			editing && !d.created && !d.voxel && !d.brief.trim() ? h("button", { type: "button", className: "ghost small", onclick: () => (realSuggestBrief(d), renderAll()) }, t("Example")) : null,
			editable && !editing ? h("button", { type: "button", className: "ghost small", onclick: () => editPrompt(d), "aria-label": t("Edit prompt") }, t("Edit prompt")) : null,
		),
		editing ? promptBox(d) : promptText(d, editable),
		refStrip(d, editable),
	);
}
// The text box is kept across redraws so typing, the caret and the IME survive
function promptBox(d) {
	let ta = d._gTa;
	if (!ta) {
		ta = d._gTa = h("textarea", { id: "req-prompt", className: "req-edit", placeholder: t("What should we make?"), "aria-label": t("Prompt"), spellcheck: "false", rows: 3 });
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
			if (!d.plan || !d._editPrompt) return;
			d._editPrompt = false;
			renderAll();
		});
		ta.addEventListener("focus", () => d.node !== "prompt" && ((d.node = "prompt"), renderAll()));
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
	return h("p", { className: `req-text selectable${editable ? " editable" : ""}`, title: editable ? t("Click to edit") : undefined, onclick: editable ? () => editPrompt(d) : undefined }, ...out);
}
function editPrompt(d) {
	d._editPrompt = true;
	d.node = "prompt";
	renderAll();
	requestAnimationFrame(() => d._gTa?.focus());
}
function refStrip(d, editable) {
	const refs = (d.refs ?? []).filter((k) => ASSETS.has(k));
	if (!refs.length && !editable) return null;
	return h(
		"div",
		{ className: "req-refs", role: "list", "aria-label": t("Reference images") },
		...refs.map((k, n) =>
			h(
				"span",
				{ className: "req-ref", role: "listitem", title: t("Reference image {n}", { n: n + 1 }), style: `background-image:url("${ASSETS.get(k).url}")` },
				editable ? h("button", { type: "button", className: "req-ref-x", "aria-label": t("Remove reference image {n}", { n: n + 1 }), onclick: () => removeRef(d, k) }, icon("x", 10)) : null,
			),
		),
		editable ? h("button", { type: "button", className: "req-ref-add", title: t("Add reference images"), "aria-label": t("Add reference images"), onclick: () => pickRefs(d) }, icon("plus", 14)) : null,
	);
}

// Images dropped on the window: on the prompt card they become reference images; on the request stage's image area,
// the user's own image as a candidate. The window takes file drops natively, so the target is found from the drop position
export function initDrop() {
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
		if (!d || d.job || d.stage !== "image" || !el) return null;
		const card = el.closest('[data-drop="ref"]');
		if (card) return { el: card, kind: "ref" };
		const area = el.closest(".canvas-area");
		return area && ownImageOk(d) ? { el: area, kind: "own" } : null;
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
				// a model's own drawing is one image: of several dropped, the first
				else for (const f of d.voxel ? list.slice(0, 1) : list) await addOwnImage(d, await fileUrl(f));
			})();
		})
		.catch(() => {});
	// A pasted image outside text fields is the user's own image (inside the prompt box it is a reference image)
	addEventListener("paste", (e) => {
		const d = doc();
		if (!d || d.job || !ownImageOk(d) || d.stage !== "image" || e.target.closest?.("input, textarea, [contenteditable]")) return;
		const imgs = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
		if (!imgs.length) return;
		e.preventDefault();
		(async () => {
			for (const f of d.voxel ? imgs.slice(0, 1) : imgs) await addOwnImage(d, await blobUrl(f));
		})();
	});
}
