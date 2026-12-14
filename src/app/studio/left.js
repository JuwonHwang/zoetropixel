// Left panel: the asset browser (thumbnails, search, filter) and the list of what the current workspace works on:
// the bone / shape hierarchy, materials, animations, lights or the clips to export.
import { h, put } from "../state.js";
import { t } from "../../i18n/i18n.js";
import { ST, bus, cur, savePrefs, edit, resetLights, expClips } from "./core.js";
import { thumb, invalidate } from "./engine.js";
import { ibtn, icon, popup, contextMenu, check, splitter, seg } from "./widgets.js";
import { PRIM_NAME } from "./schema.js";
import * as ops from "./ops.js";

let root = null, A = {};
export const setLeftActions = (a) => (A = a);
const treeClosed = new Set();

// ---------- Assets ----------
function assetTile(a) {
	const url = thumb(a);
	const n = a.doc;
	const tip = [n.name, n.desc, `${n.bones?.length ?? 0} ${t("bones")} · ${n.shapes?.length ?? 0} ${t("shapes")} · ${Object.keys(n.materials ?? {}).length} ${t("materials")} · ${Object.keys(n.clips ?? {}).length} ${t("animations")}`, a.path ?? t(a.project ? "Project" : "Built-in")].filter(Boolean).join("\n");
	const el = h("button", { type: "button", className: `zs-asset${a.id === ST.cur ? " on" : ""}`, "aria-pressed": String(a.id === ST.cur), title: tip, onclick: () => A.pickAsset(a.id) },
		h("span", { className: "th" }, url ? h("img", { src: url, alt: "", draggable: "false" }) : h("i", { className: "ph" })),
		h("span", { className: "nm" }, n.name),
		a.dirty ? h("i", { className: "dot", title: t("Unsaved changes") }) : null,
		a.project ? h("em", {}, t("Project")) : null,
		a.builtin ? h("i", { className: "bi", title: t("Built-in") }, icon("pin", 9)) : null,
	);
	el.addEventListener("contextmenu", (e) => contextMenu(e, A.assetMenu(a, true)));
	return el;
}
function paintAssets() {
	const box = root.querySelector(".zs-assets");
	if (!box) return;
	const q = ST.assetQuery.trim().toLowerCase();
	const list = ST.assets.filter((a) => (ST.assetFilter === "all" || (ST.assetFilter === "builtin") === !!a.builtin) && (!q || a.doc.name.toLowerCase().includes(q) || (a.doc.desc ?? "").toLowerCase().includes(q) || Object.keys(a.doc.clips ?? {}).some((c) => c.toLowerCase().includes(q))));
	put(box, list.length ? list.map(assetTile) : h("div", { className: "zs-empty" }, h("span", {}, q ? t("No asset matches") : t("No assets here yet")), ST.assetFilter === "user" && !q ? h("button", { type: "button", className: "small", onclick: () => A.newAsset() }, t("New asset")) : null));
	const cnt = root.querySelector(".zs-assets-count");
	if (cnt) cnt.textContent = String(list.length);
}

// ---------- Workspace lists ----------
const listRow = (o, ...kids) => {
	const el = h("div", { className: `zs-li${o.on ? " on" : ""}${o.cls ? ` ${o.cls}` : ""}`, role: "option", tabindex: "0", "aria-selected": String(!!o.on), title: o.title, style: o.depth ? `padding-left:${6 + o.depth * 12}px` : "", onclick: o.onclick, ondblclick: o.ondblclick }, kids);
	el.addEventListener("keydown", (e) => {
		if (e.key === "Enter" || e.key === " ") (e.preventDefault(), o.onclick?.(e));
		else if (e.key === "ArrowDown") (e.preventDefault(), el.nextElementSibling?.focus());
		else if (e.key === "ArrowUp") (e.preventDefault(), el.previousElementSibling?.focus());
	});
	if (o.menu) el.addEventListener("contextmenu", (e) => (o.onclick?.(e), contextMenu(e, o.menu())));
	return el;
};
const addShapeMenu = (btn) => popup(btn, Object.entries(PRIM_NAME).map(([k, name]) => [t(name), () => ops.addShape(k)]));
function shapeMenu(i) {
	const d = cur().doc;
	return [[t("Duplicate"), () => ops.duplicateShape(i), { key: "⌘D" }], [t("Move up"), () => ops.moveShape(i, -1), { disabled: i === 0 }], [t("Move down"), () => ops.moveShape(i, 1), { disabled: i === d.shapes.length - 1 }], [t("Edit its material"), () => A.gotoMaterial(d.shapes[i].material)], "-", [t("Delete"), () => ops.deleteShape(i), { disabled: d.shapes.length < 2, danger: true, key: "⌫" }]];
}
function boneMenu(i) {
	const d = cur().doc, refs = ops.boneRefs(d, d.bones[i].name);
	return [[t("Add child bone"), () => ((ST.sel.kind = "bone"), (ST.sel.bone = i), ops.addBone())], [t("Add shape here"), (e) => ((ST.sel.kind = "bone"), (ST.sel.bone = i), ops.addShape("sphere"))], "-", [refs.length ? t("Delete (used by {what})", { what: refs.map((r) => t(r)).join(", ") }) : t("Delete"), () => ops.deleteBone(i), { disabled: !!refs.length || d.bones.length < 2, danger: true }]];
}
function modelList() {
	const d = cur()?.doc;
	if (!d) return [];
	const q = ST.treeQuery.trim().toLowerCase();
	const rows = [];
	const shapeRow = (s, i, depth) => listRow({ on: ST.sel.kind === "shape" && ST.sel.shape === i, depth, cls: `shape${s.op && s.op !== "add" ? " cut" : ""}`, title: `${t(PRIM_NAME[s.prim.type])} · ${s.material}${s.op && s.op !== "add" ? ` · ${s.op}` : ""}`, onclick: () => A.select("shape", i), menu: () => shapeMenu(i) }, icon("shape", 12), h("span", { className: "nm" }, ops.shapeLabel(s, i)), s.mirror ? h("em", { title: t("Mirror") }, "⇋") : null, s.op && s.op !== "add" ? h("em", {}, s.op === "sub" ? "−" : "∩") : null, h("i", { className: "sw", style: `background:${d.materials[s.material]?.color ?? "transparent"}`, title: s.material }));
	if (q) {
		d.bones.forEach((b, i) => b.name.toLowerCase().includes(q) && rows.push(listRow({ on: ST.sel.kind === "bone" && ST.sel.bone === i, cls: "bone", onclick: () => A.select("bone", i), menu: () => boneMenu(i) }, icon("bone", 12), h("span", { className: "nm" }, b.name))));
		d.shapes.forEach((s, i) => (ops.shapeLabel(s, i).toLowerCase().includes(q) || s.material.toLowerCase().includes(q) || s.prim.type.includes(q)) && rows.push(shapeRow(s, i, 0)));
		return rows.length ? rows : [h("div", { className: "zs-empty" }, h("span", {}, t("Nothing matches")))];
	}
	const walk = (b, depth) => {
		const i = d.bones.indexOf(b);
		const kids = ops.childrenOf(d, b.name), shapes = ops.shapesOf(d, b.name);
		const closed = treeClosed.has(b.name);
		rows.push(listRow({ on: ST.sel.kind === "bone" && ST.sel.bone === i, depth, cls: "bone", onclick: () => A.select("bone", i), ondblclick: () => (closed ? treeClosed.delete(b.name) : treeClosed.add(b.name), paintList()), menu: () => boneMenu(i) },
			kids.length || shapes.length ? h("button", { type: "button", className: `tw${closed ? "" : " open"}`, "aria-label": closed ? t("Expand") : t("Collapse"), onclick: (e) => (e.stopPropagation(), closed ? treeClosed.delete(b.name) : treeClosed.add(b.name), paintList()) }, icon("chev", 10)) : h("i", { className: "tw" }),
			icon("bone", 12), h("span", { className: "nm" }, b.name), shapes.length ? h("em", {}, String(shapes.length)) : null));
		if (closed) return;
		for (const [s, si] of shapes) rows.push(shapeRow(s, si, depth + 2));
		for (const k of kids) walk(k, depth + 1);
	};
	for (const b of d.bones.filter((x) => !x.parent || !d.bones.some((y) => y.name === x.parent))) walk(b, 0);
	return rows;
}
function styleList() {
	const d = cur()?.doc;
	if (!d) return [];
	return [
		listRow({ on: !ST.sel.mat, cls: "global", onclick: () => A.selectMaterial(null) }, icon("palette", 12), h("span", { className: "nm" }, t("Render style"))),
		h("div", { className: "zs-li-sep" }, t("Materials")),
		...Object.entries(d.materials).map(([name, m]) => {
			const n = ops.materialRefs(d, name);
			return listRow({ on: ST.sel.mat === name, title: `${m.kind || "matte"} · ${n} ${t("uses")}`, onclick: () => A.selectMaterial(name), menu: () => [[t("Duplicate"), () => ops.addMaterial(name), { disabled: Object.keys(d.materials).length >= 32 }], "-", [n ? t("Delete (used {n} times)", { n }) : t("Delete"), () => ops.deleteMaterial(name), { disabled: !!n, danger: true }]] }, h("i", { className: "sw big", style: `background:${m.color}` }), h("span", { className: "nm" }, name), h("em", {}, m.kind || "matte"), m.emission ? h("em", { className: "glow", title: t("Emission") }, "✦") : null);
		}),
	];
}
function animList() {
	const a = cur();
	if (!a) return [];
	const clips = Object.entries(a.doc.clips ?? {});
	return [
		listRow({ on: ST.clip === null, onclick: () => A.pickClip(null) }, icon("box", 12), h("span", { className: "nm" }, t("Base pose"))),
		...clips.map(([n, c]) => listRow({ on: ST.clip === n, title: c.desc || n, onclick: () => A.pickClip(n), menu: () => [[t("Duplicate"), () => A.pickClip(ops.duplicateClip(n))], [t("Rename"), () => A.renameClip(n)], "-", [t("Delete"), () => A.deleteClip(n), { danger: true }]] }, icon("clip", 12), h("span", { className: "nm" }, n), h("em", {}, `${(+c.duration).toFixed(2)}s`), c.loop === false ? null : h("em", { title: t("Loops") }, "↻"))),
		clips.length ? null : h("div", { className: "zs-empty" }, h("span", {}, t("No animations")), h("button", { type: "button", className: "small", onclick: () => A.pickClip(ops.duplicateClip(null)) }, t("New animation"))),
	];
}
function lightList() {
	const kindName = { dir: "Directional", point: "Point", spot: "Spot" };
	return [
		h("div", { className: "zs-li-sep" }, t("Baked into the sprite")),
		listRow({ on: ST.sel.lightKind === "key", onclick: () => A.selectLight("key", 0) }, icon("sun", 12), h("span", { className: "nm" }, t("Key light"))),
		h("div", { className: "zs-li-sep" }, t("Live (game runtime)")),
		listRow({ on: ST.sel.lightKind === "env", onclick: () => A.selectLight("env", 0) }, icon("image", 12), h("span", { className: "nm" }, t("Ambient")), h("i", { className: "sw", style: `background:${ST.env.ambient}` })),
		...ST.lights.map((l, i) => listRow({ on: ST.sel.lightKind === "live" && ST.sel.light === i, cls: l.on ? "" : "off", onclick: () => A.selectLight("live", i), menu: () => [[t("Duplicate"), () => (ST.lights.splice(i + 1, 0, structuredClone(l)), A.lightsChanged()), { disabled: ST.lights.length >= 8 }], [t("Remove"), () => (ST.lights.splice(i, 1), (ST.sel.light = Math.max(0, i - 1)), A.lightsChanged()), { danger: true }]] },
			check(l.on, (v) => ((l.on = v), A.lightsChanged()), { title: t("On") }), h("span", { className: "nm" }, `${i + 1} · ${t(kindName[l.kind])}`), l.kind !== "dir" ? h("em", {}, l.follow ? t("Pointer") : l.orbit ? t("Orbit") : t("Fixed")) : null, h("i", { className: "sw", style: `background:${l.color}` }))),
	];
}
function exportList() {
	const a = cur();
	if (!a) return [];
	const names = Object.keys(a.doc.clips ?? {});
	const sel = expClips();
	const setSel = (list) => ((ST.exp.clips = list.length === names.length ? null : list), (ST.exp.clipsOf = ST.cur), savePrefs(), bus.paint("left", "inspector"));
	return [
		listRow({ cls: "global", onclick: () => setSel(sel === null ? [] : names) }, check(sel === null, () => setSel(sel === null ? [] : names)), h("span", { className: "nm" }, t("All animations")), h("em", {}, String(names.length))),
		...names.map((n) => {
			const on = sel === null || sel.includes(n);
			const toggle = () => setSel(on ? (sel ?? names).filter((x) => x !== n) : [...(sel ?? []), n]);
			return listRow({ on: ST.clip === n, onclick: () => A.pickClip(n) }, check(on, toggle, { title: t("Export this animation") }), h("span", { className: "nm" }, n), h("em", {}, `${(+a.doc.clips[n].duration).toFixed(2)}s`));
		}),
		names.length ? null : h("div", { className: "zs-empty" }, h("span", {}, t("Only the rest pose is exported"))),
	];
}
const LISTS = {
	model: { title: "Structure", body: modelList, search: true, actions: () => [ibtn("plus", t("Add shape"), (e) => addShapeMenu(e.currentTarget), { text: t("Shape"), cls: "txt" }), ibtn("bone", t("Add bone"), () => ops.addBone())] },
	style: { title: "Style and materials", body: styleList, actions: () => [ibtn("plus", t("New material"), () => ops.addMaterial(ST.sel.mat), { disabled: Object.keys(cur()?.doc.materials ?? {}).length >= 32 })] },
	anim: { title: "Animations", body: animList, actions: () => [ibtn("plus", t("New animation (copy of the current one)"), () => A.pickClip(ops.duplicateClip(ST.clip)))] },
	light: { title: "Lights", body: lightList, actions: () => [ibtn("plus", t("Add light"), () => (ST.lights.push({ kind: "point", pos: [0.5, 0.3, 0.35], color: "#ffffff", intensity: 1, radius: 1.3, on: true }), (ST.sel.lightKind = "live"), (ST.sel.light = ST.lights.length - 1), A.lightsChanged()), { disabled: ST.lights.length >= 8 }), ibtn("reset", t("Reset lights"), () => (resetLights(), A.lightsChanged()))] },
	export: { title: "Animations to export", body: exportList },
};
function paintList() {
	if (!root) return;
	const def = LISTS[ST.ws];
	const head = root.querySelector(".zs-list-head"), body = root.querySelector(".zs-list");
	put(head, h("b", {}, t(def.title)), h("span", { className: "grow" }), def.actions?.());
	const search = root.querySelector(".zs-list-search");
	search.hidden = !def.search;
	const top = body.scrollTop;
	put(body, def.body());
	body.scrollTop = top;
}
// The selected row comes into view when the selection was made elsewhere (a click in the viewport)
export function revealSelection() {
	root?.querySelector(".zs-list .zs-li.on")?.scrollIntoView({ block: "nearest" });
}
export function expandTo(boneName) {
	const d = cur()?.doc;
	let b = d?.bones.find((x) => x.name === boneName);
	while (b) (treeClosed.delete(b.name), (b = d.bones.find((x) => x.name === b.parent)));
}

function paintLeft() {
	if (!root) return;
	root.querySelector(".zs-assets-wrap").hidden = !ST.panel.assetsOpen;
	root.querySelector(".zs-assets-wrap").style.height = `${ST.panel.assetsH}px`;
	root.querySelector(".zs-asset-tg").classList.toggle("open", ST.panel.assetsOpen);
	root.querySelector(".zs-asset-split").hidden = !ST.panel.assetsOpen;
	put(root.querySelector(".zs-asset-filter"), seg(ST.assetFilter, [["all", t("All")], ["builtin", t("Built-in")], ["user", t("Mine")]], (v) => ((ST.assetFilter = v), paintLeft())));
	paintAssets();
	paintList();
}
export function leftPanel() {
	if (root) return root;
	const q = h("input", { type: "search", className: "zs-search", placeholder: t("Search assets"), "aria-label": t("Search assets"), value: ST.assetQuery, oninput: (e) => ((ST.assetQuery = e.target.value), paintAssets()) });
	const tq = h("input", { type: "search", className: "zs-search", placeholder: t("Search bones and shapes"), "aria-label": t("Search bones and shapes"), value: ST.treeQuery, oninput: (e) => ((ST.treeQuery = e.target.value), paintList()) });
	root = h("aside", { className: "zs-left", "aria-label": t("Assets") },
		h("div", { className: "zs-ph" }, h("button", { type: "button", className: "zs-asset-tg tg", onclick: () => ((ST.panel.assetsOpen = !ST.panel.assetsOpen), savePrefs(), paintLeft()) }, icon("chevDown", 12), h("b", {}, t("Assets")), h("em", { className: "zs-assets-count" })), h("span", { className: "grow" }), ibtn("plus", t("New asset"), (e) => popup(e.currentTarget, A.newMenu())), ibtn("open", `${t("Open asset file")} (⌘O)`, () => A.openFile())),
		h("div", { className: "zs-assets-wrap" }, h("div", { className: "zs-asset-tools" }, q, h("span", { className: "zs-asset-filter" })), h("div", { className: "zs-assets", role: "listbox", "aria-label": t("Assets") })),
		splitter("y", (dy) => ((ST.panel.assetsH = Math.max(96, Math.min(root.clientHeight - 160, ST.panel.assetsH + dy))), (root.querySelector(".zs-assets-wrap").style.height = `${ST.panel.assetsH}px`)), savePrefs),
		h("div", { className: "zs-ph zs-list-head" }),
		h("div", { className: "zs-list-search" }, tq),
		h("div", { className: "zs-list", role: "listbox" }),
	);
	root.querySelector(".zs-split").classList.add("zs-asset-split");
	bus.register("left", paintLeft);
	bus.register("thumbs", paintAssets);
	paintLeft();
	return root;
}
export { invalidate };
