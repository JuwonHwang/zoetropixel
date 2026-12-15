// Controls of the studio: number fields that scrub, sliders with a typed value, vectors, colors, segments,
// collapsible sections, popup menus and the point-list (profile) editor.
import { h, put, icon as appIcon } from "../state.js";
import { t } from "../../i18n/i18n.js";
import { ST, savePrefs, fmt } from "./core.js";

// ---------- Icons ----------
const EXTRA = {
	redo: '<path d="M21 7v6h-6"/><path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3L21 13"/>',
	chev: '<path d="m9 6 6 6-6 6"/>',
	pointer: '<path d="M5 3l14 7.5-6.2 1.7L10 19z"/>',
	orbit: '<ellipse cx="12" cy="12" rx="9" ry="4"/><path d="M12 3v18"/><path d="m17 6.5 2.2 1.6L17 10"/>',
	chevDown: '<path d="m6 9 6 6 6-6"/>',
	panelL: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
	panelR: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
	panelB: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 14h18"/>',
	single: '<rect x="4" y="4" width="16" height="16" rx="1"/>',
	split: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M12 4v16"/>',
	sizes: '<rect x="3" y="14" width="4" height="6"/><rect x="9" y="10" width="6" height="10"/><rect x="17" y="5" width="4" height="15"/>',
	maps: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>',
	sheet: '<rect x="3" y="5" width="18" height="14" rx="1"/><path d="M9 5v14M15 5v14M3 12h18"/>',
	bone: '<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="m8 8 8 8"/>',
	shape: '<path d="M12 3 4 7.5v9L12 21l8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>',
	bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/>',
	camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
	loop: '<path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
	prevKey: '<path d="M6 5v14"/><path d="m18 5-9 7 9 7z"/>',
	nextKey: '<path d="M18 5v14"/><path d="m6 5 9 7-9 7z"/>',
	stepL: '<path d="m15 5-8 7 8 7z"/>',
	stepR: '<path d="m9 5 8 7-8 7z"/>',
	search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
	more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
	copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M4 16V5a2 2 0 0 1 2-2h11"/>',
	eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
	full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
	board: '<rect x="3" y="4" width="7" height="6" rx="1"/><rect x="14" y="4" width="7" height="6" rx="1"/><rect x="8.5" y="14" width="7" height="6" rx="1"/><path d="M6.5 10v2h11v-2M12 12v2"/>',
	key: '<path d="m12 3 9 9-9 9-9-9z"/>',
	reset: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
	help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7"/><path d="M12 17h.01"/>',
	palette: '<circle cx="12" cy="12" r="9"/><circle cx="8" cy="10" r="1"/><circle cx="12" cy="7.5" r="1"/><circle cx="16" cy="10" r="1"/>',
	clip: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3z"/>',
};
export function icon(name, size = 14) {
	if (!EXTRA[name]) return appIcon(name, size);
	const tpl = document.createElement("template");
	tpl.innerHTML = `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${EXTRA[name]}</svg>`;
	return tpl.content.firstChild;
}
export const ibtn = (name, title, onclick, o = {}) => h("button", { type: "button", className: `zs-ib${o.on ? " on" : ""}${o.cls ? ` ${o.cls}` : ""}`, title, "aria-label": title, "aria-pressed": o.on === undefined ? undefined : String(!!o.on), disabled: !!o.disabled, onclick }, icon(name, o.size ?? 14), o.text ? h("span", {}, o.text) : null);

// ---------- Popup menu ----------
let openPop = null;
export function closePopup() {
	openPop?.remove();
	openPop = null;
}
// items: [label, run, { disabled, danger, checked, key }] or "-"; anchor: element or { x, y }
export function popup(anchor, items, { content = null, width = null } = {}) {
	closePopup();
	const body = content ?? items.map((it) => (it === "-" ? h("div", { className: "menu-sep", role: "separator" }) : h("button", { type: "button", role: "menuitem", className: `menu-item${it[2]?.danger ? " danger" : ""}`, disabled: !!it[2]?.disabled, onclick: () => (closePopup(), it[1]?.()) }, h("span", {}, it[2]?.checked !== undefined ? `${it[2].checked ? "✓ " : "　"}${it[0]}` : it[0]), it[2]?.key ? h("kbd", {}, it[2].key) : null)));
	const box = h("div", { className: content ? "zs-pop" : "menu zs-menu", role: content ? "dialog" : "menu", style: width ? `width:${width}px` : "" }, body);
	const layer = h("div", { className: "zs-pop-layer" }, h("div", { className: "zs-pop-catch", onpointerdown: closePopup, oncontextmenu: (e) => (e.preventDefault(), closePopup()) }), box);
	layer.addEventListener("keydown", (e) => e.key === "Escape" && (e.stopPropagation(), closePopup()));
	document.body.append(layer);
	openPop = layer;
	const r = anchor instanceof Element ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
	const bw = box.offsetWidth, bh = box.offsetHeight;
	const x = Math.max(6, Math.min(innerWidth - bw - 6, r.left));
	const y = r.bottom + 4 + bh > innerHeight - 6 ? Math.max(6, r.top - bh - 4) : r.bottom + 4;
	box.style.left = `${x}px`;
	box.style.top = `${y}px`;
	(box.querySelector("button:not(:disabled), input, select") ?? box).focus?.();
	return box;
}
export const contextMenu = (e, items) => (e.preventDefault(), e.stopPropagation(), popup({ x: e.clientX, y: e.clientY }, items));

// ---------- Number field ----------
// Drag left / right to change the value (Shift = fine, Alt = coarse), click to type, arrow keys to step.
// o: { min, max, step, unit, def, digits, label (axis letter), title }
export function num(v, on, o = {}) {
	const step = o.step ?? 0.01, digits = o.digits ?? (step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3);
	const clamp = (x) => Math.max(o.min ?? -Infinity, Math.min(o.max ?? Infinity, x));
	const show = (x) => fmt(x, digits);
	let val = typeof v === "number" ? v : (o.def ?? 0);
	const input = h("input", { type: "text", inputmode: "decimal", value: show(val), spellcheck: "false", "aria-label": o.title ?? o.label ?? "" });
	const fill = o.min !== undefined && o.max !== undefined ? h("i", { className: "fill" }) : null;
	const box = h("span", { className: `zs-num${o.label ? " ax" : ""}${o.cls ? ` ${o.cls}` : ""}`, title: o.title }, fill, o.label ? h("b", { className: `ax-${o.label.toLowerCase()}` }, o.label) : null, input, o.unit ? h("em", {}, o.unit) : null);
	const paint = () => fill && (fill.style.width = `${((clamp(val) - o.min) / (o.max - o.min)) * 100}%`);
	const set = (x, commit) => {
		// whole-number fields (counts, seeds) never hold a fraction, whatever the input path
		const nv = clamp(o.int ? Math.round(+x) : +(+x).toFixed(6));
		if (!Number.isFinite(nv)) return;
		const changed = nv !== val;
		val = nv;
		if (document.activeElement !== input || commit) input.value = show(val);
		paint();
		if (changed) on(val);
	};
	box.set = (x) => ((val = x), (input.value = show(val)), paint());
	let drag = null;
	box.addEventListener("pointerdown", (e) => {
		if (e.button !== 0 || document.activeElement === input) return;
		e.preventDefault();
		drag = { x: e.clientX, v: val, moved: false };
		box.setPointerCapture(e.pointerId);
	});
	box.addEventListener("pointermove", (e) => {
		if (!drag) return;
		const dx = e.clientX - drag.x;
		if (!drag.moved && Math.abs(dx) < 3) return;
		drag.moved = true;
		box.classList.add("scrub");
		const k = e.shiftKey ? 0.1 : e.altKey ? 10 : 1;
		const raw = drag.v + dx * step * k;
		set(Math.round(raw / (step * k)) * (step * k));
	});
	const end = (e) => {
		if (!drag) return;
		const moved = drag.moved;
		drag = null;
		box.classList.remove("scrub");
		if (!moved && e.type === "pointerup") (input.focus(), input.select());
	};
	box.addEventListener("pointerup", end);
	box.addEventListener("pointercancel", end);
	input.addEventListener("keydown", (e) => {
		if (e.key === "Enter") return input.blur();
		if (e.key === "Escape") return (input.value = show(val)), input.blur(), e.stopPropagation();
		if (e.key === "ArrowUp" || e.key === "ArrowDown") (e.preventDefault(), set(val + (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1), true));
	});
	input.addEventListener("change", () => {
		// simple arithmetic is accepted: 0.5*2, 1/3
		let x = NaN;
		if (/^[-+*/().\d\s]+$/.test(input.value)) {
			try {
				x = Function(`"use strict";return (${input.value})`)();
			} catch {}
		}
		if (Number.isFinite(x)) set(x, true);
		input.value = show(val);
	});
	input.addEventListener("blur", () => (input.value = show(val)));
	if (o.def !== undefined)
		box.addEventListener("contextmenu", (e) => contextMenu(e, [[t("Reset to {v}", { v: show(o.def) }), () => set(o.def, true)], [t("Copy value"), () => navigator.clipboard?.writeText(show(val))]]));
	paint();
	return box;
}
// A slider with the typed value beside it, for values with a meaningful range
export function slider(v, on, o) {
	const val = typeof v === "number" ? v : (o.def ?? o.min);
	const rg = h("input", { type: "range", min: o.min, max: o.max, step: o.step ?? 0.01, value: String(val), "aria-label": o.title ?? "" });
	const nb = num(val, (x) => ((rg.value = String(x)), on(x)), { ...o, label: undefined, title: o.title ?? o.label, cls: "slim" });
	rg.addEventListener("input", () => (nb.set(+rg.value), on(+rg.value)));
	// the default value is marked on the track
	const mark = o.def !== undefined && o.max > o.min ? h("i", { className: "def", style: `left:${((o.def - o.min) / (o.max - o.min)) * 100}%` }) : null;
	return h("span", { className: "zs-slider" }, h("span", { className: "track" }, mark, rg), nb);
}
const AXES = ["X", "Y", "Z", "W"];
// The given list is not changed: on() receives a new list (the caller writes it inside an undo step)
export function vec(v, on, o = {}) {
	const now = [...v];
	// o.live: reads the value as it is now, for a list that other controls change too (a direction pad, a handle)
	const base = () => { const l = o.live?.(); return Array.isArray(l) && l.length === now.length ? [...l] : now; };
	const boxes = v.map((x, i) => num(x, (nx) => { const b = base(); b[i] = nx; now.splice(0, now.length, ...b); on([...b], i); }, { ...o, unit: v.length > 2 ? "" : o.unit, label: (o.labels ?? AXES)[i], def: Array.isArray(o.def) ? o.def[i] : o.def }));
	const el = h("span", { className: `zs-vec n${v.length}` }, boxes);
	el.setAll = (list) => (now.splice(0, now.length, ...list), boxes.forEach((b, i) => b.set(list[i])));
	return el;
}
export const seg = (v, opts, on, o = {}) => h("span", { className: `zs-seg${o.cls ? ` ${o.cls}` : ""}`, role: "group" }, opts.map((x) => { const [val, name, title] = Array.isArray(x) ? x : [x, String(x)]; const act = String(val) === String(v); return h("button", { type: "button", className: act ? "on" : "", "aria-pressed": String(act), title, onclick: () => on(val) }, name); }));
export const select = (v, opts, on, o = {}) => h("select", { className: "zs-select", "aria-label": o.title ?? "", onchange: (e) => on(e.target.value) }, opts.map((x) => { const [val, name] = Array.isArray(x) ? x : [x, x]; return h("option", { value: val, selected: String(val) === String(v) }, name); }));
export const check = (v, on, o = {}) => h("input", { type: "checkbox", className: "zs-check", checked: !!v, "aria-label": o.title ?? "", onchange: (e) => on(e.target.checked) });
export const text = (v, on, o = {}) => h("input", { type: "text", className: "zs-text", value: v ?? "", spellcheck: "false", placeholder: o.placeholder ?? "", onchange: (e) => on(e.target.value), onkeydown: (e) => (e.key === "Enter" ? e.target.blur() : e.key === "Escape" ? ((e.target.value = v ?? ""), e.target.blur(), e.stopPropagation()) : null) });
// Color: the system picker on the swatch, the hex value typed beside it
export function color(v, on) {
	const ok = /^#[0-9a-f]{6}$/i;
	const val = ok.test(v ?? "") ? v : "#808080";
	const sw = h("input", { type: "color", value: val, "aria-label": t("Color") });
	const hex = h("input", { type: "text", className: "zs-text hex", value: val, spellcheck: "false", maxlength: "7" });
	sw.addEventListener("input", () => ((hex.value = sw.value), on(sw.value)));
	hex.addEventListener("change", () => {
		let x = hex.value.trim();
		if (/^[0-9a-f]{6}$/i.test(x)) x = `#${x}`;
		if (ok.test(x)) (sw.value = x.toLowerCase()), (hex.value = x.toLowerCase()), on(x.toLowerCase());
		else hex.value = sw.value;
	});
	hex.addEventListener("keydown", (e) => e.key === "Enter" && hex.blur());
	return h("span", { className: "zs-color" }, sw, hex);
}

// ---------- Layout parts ----------
// state: "asset" | "preview" | "default" marks where a style value comes from
export const row = (label, control, o = {}) => h("div", { className: `zs-row${o.cls ? ` ${o.cls}` : ""}${o.state ? ` st-${o.state}` : ""}`, title: o.hint, oncontextmenu: o.menu ? (e) => contextMenu(e, o.menu) : undefined }, h("span", { className: "lb" }, label, o.state === "asset" || o.state === "preview" ? h("i", { className: "mk" }) : null), h("span", { className: "ct" }, control));
export function section(id, title, body, o = {}) {
	const closed = ST.sections[id] ?? !!o.closed;
	const kids = [body].flat(4).filter(Boolean);
	if (!kids.length && !o.keepEmpty) return null;
	const el = h("section", { className: `zs-sec${closed ? " closed" : ""}`, "data-sec": id });
	const head = h("div", { className: "zs-sec-head" }, h("button", { type: "button", className: "tg", "aria-expanded": String(!closed), onclick: () => ((ST.sections[id] = !el.classList.contains("closed")), el.classList.toggle("closed"), head.firstChild.setAttribute("aria-expanded", String(!el.classList.contains("closed"))), savePrefs()) }, icon("chevDown", 12), h("span", {}, title), o.count !== undefined ? h("em", {}, String(o.count)) : null, o.tag ? h("span", { className: "tag" }, o.tag) : null), o.actions ? h("span", { className: "acts" }, o.actions) : null);
	el.append(head, h("div", { className: "zs-sec-body" }, kids));
	return el;
}
export const empty = (textLine, action) => h("div", { className: "zs-empty" }, h("span", {}, textLine), action ?? null);

// ---------- Point list editor (lathe profile, extrude outline, size-scale curve) ----------
// pts: [[a, b], ...]; on(newList) after every change. o: { closed, mirror, labels: [a, b], min: least number of points }
export function pointsEditor(source, change, o = {}) {
	const pts = source.map((p) => [...p]);
	const on = () => change(pts.map((p) => [...p]));
	const W = 268, H = 168, PAD = 14;
	const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
	svg.setAttribute("class", "zs-pts");
	const list = h("div", { className: "zs-pts-list" });
	let sel = -1, box = null;
	const bounds = () => {
		let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
		for (const [a, b] of pts) (x0 = Math.min(x0, a, o.mirror ? -a : a)), (x1 = Math.max(x1, a, o.mirror ? -a : a)), (y0 = Math.min(y0, b)), (y1 = Math.max(y1, b));
		const m = Math.max(x1 - x0, y1 - y0, 0.05) * 0.15;
		(x0 -= m), (x1 += m), (y0 -= m), (y1 += m);
		const s = Math.min((W - PAD * 2) / (x1 - x0), (H - PAD * 2) / (y1 - y0));
		return { s, ox: W / 2 - ((x0 + x1) / 2) * s, oy: H / 2 + ((y0 + y1) / 2) * s };
	};
	const X = (a) => box.ox + a * box.s, Y = (b) => box.oy - b * box.s;
	const el = (tag, attrs) => {
		const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
		for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
		return e;
	};
	function draw(refit = true) {
		if (refit || !box) box = bounds();
		svg.replaceChildren();
		svg.append(el("line", { x1: X(0), y1: 0, x2: X(0), y2: H, class: "axis" }), el("line", { x1: 0, y1: Y(0), x2: W, y2: Y(0), class: "axis" }));
		const path = (sign) => pts.map(([a, b], i) => `${i ? "L" : "M"}${X(a * sign).toFixed(1)} ${Y(b).toFixed(1)}`).join(" ") + (o.closed ? " Z" : "");
		if (o.mirror) svg.append(el("path", { d: path(-1), class: "ghost" }));
		svg.append(el("path", { d: path(1), class: `line${o.closed ? " closed" : ""}` }));
		pts.forEach(([a, b], i) => {
			const c = el("circle", { cx: X(a), cy: Y(b), r: i === sel ? 5 : 4, class: `pt${i === sel ? " on" : ""}`, tabindex: "0" });
			c.addEventListener("pointerdown", (e) => {
				if (e.button !== 0) return;
				e.preventDefault();
				sel = i;
				// the drag is held by the drawing itself: the point elements are replaced at every redraw
				svg.setPointerCapture(e.pointerId);
				const move = (ev) => {
					if (ev.pointerId !== e.pointerId) return;
					const r = svg.getBoundingClientRect(), k = W / r.width;
					pts[i][0] = +(((ev.clientX - r.left) * k - box.ox) / box.s).toFixed(3);
					pts[i][1] = +((box.oy - (ev.clientY - r.top) * k) / box.s).toFixed(3);
					draw(false);
					rows();
					on();
				};
				const up = (ev) => {
					if (ev.pointerId !== e.pointerId) return;
					for (const n of ["pointermove", "pointerup", "pointercancel", "lostpointercapture"]) svg.removeEventListener(n, n === "pointermove" ? move : up);
					draw(true);
				};
				svg.addEventListener("pointermove", move);
				for (const n of ["pointerup", "pointercancel", "lostpointercapture"]) svg.addEventListener(n, up);
				draw(false);
				rows();
			});
			c.addEventListener("contextmenu", (e) => contextMenu(e, [[t("Delete point"), () => remove(i), { disabled: pts.length <= (o.min ?? 2) }], [t("Insert point after"), () => insert(i)]]));
			svg.append(c);
		});
	}
	const insert = (i) => {
		const a = pts[i], b = pts[(i + 1) % pts.length] ?? a;
		pts.splice(i + 1, 0, [+((a[0] + b[0]) / 2).toFixed(3), +((a[1] + b[1]) / 2).toFixed(3)]);
		sel = i + 1;
		draw(), rows(), on();
	};
	const remove = (i) => {
		if (pts.length <= (o.min ?? 2)) return;
		pts.splice(i, 1);
		sel = Math.min(sel, pts.length - 1);
		draw(), rows(), on();
	};
	function rows() {
		put(list, pts.map((p, i) => h("div", { className: `zs-pts-row${i === sel ? " on" : ""}`, onpointerdown: () => sel !== i && ((sel = i), draw(false)) }, h("span", { className: "ix" }, String(i + 1)), num(p[0], (x) => ((p[0] = x), draw(), on()), { label: o.labels?.[0] ?? "X", step: 0.01 }), num(p[1], (x) => ((p[1] = x), draw(), on()), { label: o.labels?.[1] ?? "Y", step: 0.01 }), ibtn("plus", t("Insert point after"), () => insert(i)), ibtn("minus", t("Delete point"), () => remove(i), { disabled: pts.length <= (o.min ?? 2) }))));
	}
	svg.addEventListener("dblclick", (e) => {
		// a double click on empty space adds a point after the nearest one
		const r = svg.getBoundingClientRect(), k = W / r.width;
		const px = (e.clientX - r.left) * k, py = (e.clientY - r.top) * k;
		let best = 0, bd = Infinity;
		pts.forEach(([a, b], i) => { const d = Math.hypot(X(a) - px, Y(b) - py); if (d < bd) (bd = d), (best = i); });
		pts.splice(best + 1, 0, [+((px - box.ox) / box.s).toFixed(3), +((box.oy - py) / box.s).toFixed(3)]);
		sel = best + 1;
		draw(), rows(), on();
	});
	draw();
	rows();
	return h("div", { className: "zs-pts-box" }, svg, list);
}

// Easing curve of a key, drawn with the engine's formulas (anim.rs ease)
export function easeFn(kind, u) {
	const c1 = 1.70158, c3 = 2.70158;
	switch (kind) {
		case "linear": return u;
		case "hold": return u >= 1 ? 1 : 0;
		case "in": return u * u;
		case "out": return 1 - (1 - u) * (1 - u);
		case "in3": return u ** 3;
		case "out3": return 1 - (1 - u) ** 3;
		case "inout3": return u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2;
		case "in5": return u ** 5;
		case "out5": return 1 - (1 - u) ** 5;
		case "back": return 1 + c3 * (u - 1) ** 3 + c1 * (u - 1) ** 2;
		case "backin": return c3 * u ** 3 - c1 * u * u;
		case "elastic": return u === 0 || u === 1 ? u : 2 ** (-10 * u) * Math.sin((u * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
		case "bounce": {
			const n = 7.5625, d = 2.75;
			if (u < 1 / d) return n * u * u;
			if (u < 2 / d) return n * (u -= 1.5 / d) * u + 0.75;
			if (u < 2.5 / d) return n * (u -= 2.25 / d) * u + 0.9375;
			return n * (u -= 2.625 / d) * u + 0.984375;
		}
		default: return u * u * (3 - 2 * u); // inout, smooth
	}
}
export function easeCurve(kind, w = 64, hgt = 30) {
	const pts = [];
	for (let i = 0; i <= 32; i++) pts.push(`${((i / 32) * (w - 4) + 2).toFixed(1)},${(hgt - 6 - easeFn(kind, i / 32) * (hgt - 12)).toFixed(1)}`);
	const tpl = document.createElement("template");
	tpl.innerHTML = `<svg class="zs-ease" width="${w}" height="${hgt}" viewBox="0 0 ${w} ${hgt}" aria-hidden="true"><path d="M2 ${hgt - 6}H${w - 2}M2 6H${w - 2}" class="guide"/><polyline points="${pts.join(" ")}"/></svg>`;
	return tpl.content.firstChild;
}

// Drag handle between panels: on(deltaPx) while dragging, done() at the end
export function splitter(dir, on, done) {
	const el = h("div", { className: `zs-split ${dir}`, role: "separator", "aria-orientation": dir === "x" ? "vertical" : "horizontal" });
	el.addEventListener("pointerdown", (e) => {
		if (e.button !== 0) return;
		e.preventDefault();
		el.setPointerCapture(e.pointerId);
		let last = dir === "x" ? e.clientX : e.clientY;
		el.classList.add("drag");
		const move = (ev) => {
			if (ev.pointerId !== e.pointerId) return;
			const p = dir === "x" ? ev.clientX : ev.clientY;
			on(p - last);
			last = p;
		};
		const up = (ev) => {
			if (ev.pointerId !== e.pointerId) return;
			for (const n of ["pointermove", "pointerup", "pointercancel", "lostpointercapture"]) el.removeEventListener(n, n === "pointermove" ? move : up);
			el.classList.remove("drag");
			done?.();
		};
		el.addEventListener("pointermove", move);
		for (const n of ["pointerup", "pointercancel", "lostpointercapture"]) el.addEventListener(n, up);
	});

	return el;
}
