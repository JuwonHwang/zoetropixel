// Moving assets and folders by dragging them onto a folder, in the overview and the asset tree. Pointer events, not
// HTML drag and drop: the window takes native file drops. A press that does not move 5 px stays a click.
// Sources: dragItem(rel, label) on the element that is dragged. Targets: any element with data-drop-dir (the folder
// a drop there goes into, "" for the top of the project); the innermost one under the pointer is used.
import { h } from "./state.js";
import { moveItem } from "./files.js";
import { t } from "../i18n/i18n.js";

let drag = null; // { rel, label, x0, y0, moved, ghost, over }
const parentOf = (rel) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
// A folder can take what is dragged: not where it already is, not itself, not a folder inside it
const takes = (rel, dir) => dir !== parentOf(rel) && dir !== rel && !dir.startsWith(`${rel}/`);

// Props for a draggable element (spread into h()). Buttons inside it (delete, move) do not start a drag
export const dragItem = (rel, label) => ({
	"data-drag": rel,
	onpointerdown: (e) => {
		if (e.button !== 0 || drag || e.target.closest(".ov-acts, .tree-del")) return;
		drag = { rel, label, x0: e.clientX, y0: e.clientY, moved: false, ghost: null, over: null };
		addEventListener("pointermove", onMove);
		addEventListener("pointerup", onUp);
		addEventListener("pointercancel", onCancel);
		addEventListener("keydown", onKey, true);
	},
});
function targetAt(x, y) {
	const el = document.elementFromPoint(x, y)?.closest("[data-drop-dir]");
	return el && takes(drag.rel, el.dataset.dropDir) ? el : null;
}
function mark(el) {
	if (drag.over === el) return;
	drag.over?.classList.remove("drop-target");
	drag.over = el;
	el?.classList.add("drop-target");
	drag.ghost.classList.toggle("ok", !!el);
	drag.ghost.lastChild.textContent = el ? `→ ${el.dataset.dropDir || t("Top of the project")}` : "";
}
function onMove(e) {
	const g = drag;
	if (!g.moved && Math.hypot(e.clientX - g.x0, e.clientY - g.y0) < 5) return;
	if (!g.moved) {
		g.moved = true;
		g.ghost = h("div", { className: "drag-ghost", "aria-hidden": "true" }, h("b", {}, g.label), h("span", {}));
		document.body.append(g.ghost);
		document.body.classList.add("item-dragging");
	}
	g.ghost.style.transform = `translate(${e.clientX + 12}px, ${e.clientY + 10}px)`;
	mark(targetAt(e.clientX, e.clientY));
}
function end() {
	const g = drag;
	drag = null;
	removeEventListener("pointermove", onMove);
	removeEventListener("pointerup", onUp);
	removeEventListener("pointercancel", onCancel);
	removeEventListener("keydown", onKey, true);
	g.over?.classList.remove("drop-target");
	g.ghost?.remove();
	document.body.classList.remove("item-dragging");
	// the click that ends a drag does not open the dragged asset
	// (the click comes right after pointerup, if at all; a click later is the user's own)
	if (g.moved) {
		const eat = (e) => (e.stopPropagation(), e.preventDefault());
		addEventListener("click", eat, { capture: true, once: true });
		setTimeout(() => removeEventListener("click", eat, { capture: true }), 0);
	}
	return g;
}
function onUp(e) {
	const g = drag;
	const to = g.moved ? targetAt(e.clientX, e.clientY) : null;
	end();
	if (to) moveItem(g.rel, to.dataset.dropDir);
}
const onCancel = () => end();
// Escape drops nothing
function onKey(e) {
	if (e.key !== "Escape") return;
	e.preventDefault();
	e.stopPropagation();
	end();
}
