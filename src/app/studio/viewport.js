// Center of the studio: the pixel result. One pane, two panes side by side, one pane per size, one per channel,
// or the whole sprite sheet. Zoom of the pixel result is a whole multiple (or 1/2, 1/4, 1/8 below 1×) with nearest
// sampling; grid, background and overlays are drawn by the UI over the engine output and never change it.
import { h, put } from "../state.js";
import { t } from "../../i18n/i18n.js";
import { ST, bus, cur, chan, setChan, CHANNELS, CHANNEL_NAME, SIZES, layoutNow, savePrefs, setStyle, styleNow, styleSource, STYLE_DEFAULT, keepOverrides, edit, CAMERA_KEYS, undo, canUndo } from "./core.js";
import { aux, auxBusy, sizeSet, modelSet, modelCamera, selectionMask, drawFrame, drawSheet, addDrawer, invalidate, pixelAt, materialAt, shapeAt, setPointer, lightPos, schedule } from "./engine.js";
import { ibtn, icon, seg, select, slider, num, popup, closePopup, contextMenu, row, splitter } from "./widgets.js";

const LAYOUTS = [["single", "single", "One view"], ["split", "split", "Two views"], ["sizes", "sizes", "Compare sizes"], ["maps", "maps", "All maps"], ["sheet", "sheet", "Sprite sheet"]];
const MAP_SET = ["baked", "lit", "albedo", "normal", "normal_geo", "depth", "ao", "emission", "material", "motion"];
let root = null, stage = null, panes = [], actions = {};
export const setActions = (a) => (actions = a); // { pickShape, pickMaterial, selectLight }

// ---------- Panes of the current layout ----------
function paneList() {
	const l = layoutNow();
	if (l === "split") return ST.ws === "model" ? [{ id: "model", src: "model", ch: () => ST.modelCam.channel ?? "baked", set: (v) => (ST.modelCam.channel = v), label: t("Model view") }, { id: "a", src: "main", ch: () => chan(0), set: (v) => setChan(0, v), label: t("Pixel result") }] : [{ id: "a", src: "main", ch: () => chan(0), set: (v) => setChan(0, v) }, { id: "b", src: "main", ch: () => chan(1), set: (v) => setChan(1, v) }];
	if (l === "sizes") return SIZES.filter((s) => ST.sizesShown.includes(s)).map((s) => ({ id: `s${s}`, src: `size:${s}`, res: s, ch: () => chan(0), label: `${s}×${s}`, fixed: true }));
	if (l === "maps") return MAP_SET.map((c) => ({ id: `m${c}`, src: "main", ch: () => c, label: t(CHANNEL_NAME[c]), fixed: true, small: true }));
	if (l === "sheet") return [{ id: "sheet", src: "main", sheet: true, ch: () => chan(0), set: (v) => setChan(0, v) }];
	return [{ id: "a", src: "main", ch: () => chan(0), set: (v) => setChan(0, v) }];
}
const outOf = (p) => (p.src === "main" ? ST.out : p.src === "model" ? modelSet() : sizeSet(p.res));
const busyOf = (p) => (p.src === "main" ? ST.busy : !!aux[p.src]?.busy || (auxBusy() && !aux[p.src]?.out));

// ---------- Toolbar ----------
function bgPopup(btn) {
	const opts = [["checker", t("Transparency grid")], ["dark", t("Dark")], ["mid", t("Gray")], ["light", t("Bright")]];
	const custom = /^#/.test(ST.bg) ? ST.bg : "#3a3f4b";
	popup(btn, null, { content: h("div", { className: "zs-form" }, opts.map(([k, name]) => h("button", { type: "button", className: `menu-item${ST.bg === k ? " on" : ""}`, onclick: () => (setBg(k), closePopup()) }, h("i", { className: `zs-bgsw bg-${k}` }), h("span", {}, name))), h("label", { className: "menu-item" }, h("input", { type: "color", value: custom, oninput: (e) => setBg(e.target.value) }), h("span", {}, t("Custom color")))) });
}
function setBg(v) {
	ST.bg = v;
	savePrefs();
	applyBg();
}
function applyBg() {
	if (!stage) return;
	stage.dataset.bg = /^#/.test(ST.bg) ? "custom" : ST.bg;
	stage.style.setProperty("--zs-bg", /^#/.test(ST.bg) ? ST.bg : "");
}
const DIRS8 = [[0, "Front"], [45, "Front left"], [90, "Left"], [135, "Back left"], [180, "Back"], [225, "Back right"], [270, "Right"], [315, "Front right"]];
function cameraPopup(btn) {
	const a = cur();
	const draw = () => {
		const src = CAMERA_KEYS.some((k) => ST.style[k] !== undefined);
		const assetAngle = a?.doc.style?.angle ?? STYLE_DEFAULT.angle, assetElev = a?.doc.style?.elev ?? STYLE_DEFAULT.elev;
		return h("div", { className: "zs-form zs-cam" },
			h("div", { className: "zs-compass", role: "group", "aria-label": t("Direction") }, DIRS8.map(([deg, name]) => h("button", { type: "button", className: `d${deg}${Math.round(styleNow("angle")) === deg ? " on" : ""}`, title: `${t(name)} ${deg}°`, onclick: () => (setStyle("angle", deg), redraw()) }, String(deg))), h("i", { className: "needle", style: `transform:rotate(${styleNow("angle")}deg)` })),
			row(t("Direction"), slider(styleNow("angle"), (v) => (setStyle("angle", v), sync()), { min: 0, max: 359, step: 1, unit: "°", def: assetAngle }), { hint: t("0° faces the camera, 90° faces screen left") }),
			row(t("Elevation"), slider(styleNow("elev"), (v) => setStyle("elev", v), { min: -30, max: 90, step: 1, unit: "°", def: assetElev }), { hint: t("0° is a side view, 90° looks straight down") }),
			row(t("Projection"), seg(styleNow("projection"), [["ortho", t("Orthographic")], ["oblique", t("Oblique"), t("Heights stay unforeshortened; depth moves the image up")]], (v) => (setStyle("projection", v), redraw()))),
			h("div", { className: "zs-btns" }, h("button", { type: "button", className: "small", disabled: !src, title: `${assetAngle}° · ${assetElev}°`, onclick: () => (CAMERA_KEYS.forEach((k) => delete ST.style[k]), schedule(20), bus.paint("vpbar"), redraw()) }, t("Back to asset camera")), h("button", { type: "button", className: "small", disabled: !src, onclick: () => (keepOverrides(), redraw()) }, t("Save as asset camera"))),
		);
	};
	const box = popup(btn, null, { content: draw(), width: 300 });
	const redraw = () => box.isConnected && box.replaceChildren(draw());
	// The slider stays in place while it is dragged; the needle and the marked direction follow its value.
	// The needle points down at 0° and turns clockwise, the order of the labels (45 lower left, 90 left).
	const sync = () => {
		const deg = styleNow("angle"), needle = box.querySelector(".zs-compass .needle");
		if (needle) needle.style.transform = `rotate(${deg}deg)`;
		for (const [d] of DIRS8) box.querySelector(`.zs-compass .d${d}`)?.classList.toggle("on", Math.round(deg) === d);
	};
}
function sizesPopup(btn) {
	const draw = () => h("div", { className: "zs-form" }, SIZES.map((s) => h("label", { className: "menu-item" }, h("input", { type: "checkbox", className: "zs-check", checked: ST.sizesShown.includes(s), onchange: (e) => ((ST.sizesShown = e.target.checked ? [...ST.sizesShown, s].sort((x, y) => x - y) : ST.sizesShown.filter((x) => x !== s)), savePrefs(), build()) }), h("span", {}, `${s} × ${s}`))), h("div", { className: "menu-sep" }), h("label", { className: "menu-item", title: t("One zoom for every size, so their relative size on screen is the real one") }, h("input", { type: "checkbox", className: "zs-check", checked: ST.sizesTrue, onchange: (e) => ((ST.sizesTrue = e.target.checked), savePrefs(), place()) }), h("span", {}, t("Same zoom for all"))));
	popup(btn, null, { content: draw() });
}
export function paintBar() {
	if (!root) return;
	const l = layoutNow();
	const camOver = CAMERA_KEYS.some((k) => ST.style[k] !== undefined);
	put(root.querySelector(".zs-vpbar"),
		h("span", { className: "zs-seg icons", role: "group", "aria-label": t("Mouse") }, MOUSE.map(([k, ic, name, key]) => h("button", { type: "button", className: ST.mouse === k ? "on" : "", "aria-pressed": String(ST.mouse === k), title: `${t(name)} (${key})`, "aria-label": t(name), onclick: () => setMouse(k) }, icon(ic, 14)))),
		h("span", { className: "zs-sep" }),
		h("span", { className: "zs-seg icons", role: "group", "aria-label": t("View layout") }, LAYOUTS.map(([k, ic, name]) => h("button", { type: "button", className: l === k ? "on" : "", "aria-pressed": String(l === k), title: t(name), onclick: () => setLayout(k) }, icon(ic, 14)))),
		l === "sizes" ? ibtn("down", t("Sizes to compare"), (e) => sizesPopup(e.currentTarget), { text: ST.sizesShown.join(" · ") || "—", cls: "txt" }) : null,
		h("span", { className: "zs-sep" }),
		h("span", { className: "zs-lbl" }, t("Size")),
		seg(ST.style.res, SIZES, (v) => setStyle("res", +v), { cls: "res" }),
		h("button", { type: "button", className: `zs-ib txt${camOver ? " mod" : ""}`, title: t("Camera: direction, elevation, projection"), onclick: (e) => cameraPopup(e.currentTarget) }, icon("camera", 14), h("span", {}, `${Math.round(styleNow("angle"))}° · ${Math.round(styleNow("elev"))}°`)),
		h("span", { className: "grow" }),
		ibtn("eye", t("Selection outline, light handles and axes"), () => ((ST.overlay = !ST.overlay), savePrefs(), paintBar(), build()), { on: ST.overlay }),
		ibtn("grid", t("Pixel grid") + " (G)", toggleGrid, { on: ST.grid }),
		h("button", { type: "button", className: "zs-ib", title: t("Background"), "aria-label": t("Background"), onclick: (e) => bgPopup(e.currentTarget) }, h("i", { className: `zs-bgsw bg-${/^#/.test(ST.bg) ? "custom" : ST.bg}`, style: /^#/.test(ST.bg) ? `background:${ST.bg}` : "" })),
		h("span", { className: "zs-sep" }),
		ibtn("minus", t("Zoom out"), () => zoomBy(-1)),
		h("button", { type: "button", className: "zs-zoom", title: t("Zoom"), onclick: (e) => popup(e.currentTarget, [[t("Fit"), () => setZoom(0), { key: "F" }], [t("Actual size (1×)"), () => setZoom(1), { key: "⇧1" }], "-", ...[2, 4, 8, 12, 16].map((z) => [`${z}×`, () => setZoom(z)])]) }, zoomLabel()),
		ibtn("plus", t("Zoom"), () => zoomBy(1)),
		h("button", { type: "button", className: `zs-ib txt${ST.zoom === 1 ? " on" : ""}`, title: t("Actual size (1×)"), onclick: () => setZoom(1) }, "1×"),
		h("button", { type: "button", className: `zs-ib txt${ST.zoom === 0 ? " on" : ""}`, title: `${t("Fit")} (F)`, onclick: () => setZoom(0) }, t("Fit")),
		ibtn("full", `${t("Viewport only")} (⇧F)`, () => actions.toggleFocus?.(), { on: ST.focusMode }),
	);
}
// share of the width the left view takes in the two-view layout (the model workspace gives the pixel result more)
// The model view back at fit: no zoom or pan, and it turns about the middle of the skeleton again
function fitModel(draw = true) {
	(ST.modelZoom = 0), (ST.modelPan = [0, 0]);
	if (ST.modelCam.target) delete ST.modelCam.target, modelSet();
	if (draw) place();
}
// The model view's 2D pan becomes part of its center point: the point now at the middle of the pane is what the
// next rotation turns about (on the plane through the old center point that faces the screen)
function panToTarget(p) {
	const [dx, dy] = ST.modelPan;
	if (!ST.modelZoom || (!dx && !dy)) return;
	const a = cur();
	if (!a) return;
	const cam = modelCamera(a.doc);
	const res = outOf(p)?.meta.frame ?? ST.modelCam.res ?? 256;
	const k = cam.size / (res * p.z); // model units per screen pixel
	ST.modelCam.target = cam.center.map((c, i) => c - cam.right[i] * dx * k + cam.up[i] * dy * k);
	ST.modelPan = [0, 0];
}
const splitShare = () => ST.splitAt[ST.ws] ?? (ST.ws === "model" ? 0.4 : 0.5);
const mainPane = () => panes.find((p) => p.src !== "model") ?? null;
const zoomText = (z) => (z < 1 ? `${+z.toFixed(3)}` : `${+z.toFixed(2)}`);
const zoomLabel = () => `${mainPane()?.z ? zoomText(mainPane().z) : "–"}×`;
const MOUSE = [["select", "pointer", "Select", "Q"], ["orbit", "orbit", "Rotate", "R"], ["pan", "hand", "Pan", "H"]];
export function setMouse(k) {
	ST.mouse = k;
	root?.setAttribute("data-mouse", k);
	savePrefs();
	paintBar();
}
export function toggleGrid() {
	ST.grid = !ST.grid;
	savePrefs();
	paintBar();
	place();
}
export function setLayout(k) {
	ST.layout[ST.ws] = k;
	ST.zoom = 0;
	ST.pan = [0, 0];
	savePrefs();
	paintBar();
	build();
}
export function setZoom(z) {
	ST.zoom = z;
	ST.pan = [0, 0];
	if (!z) fitModel(false);
	place();
	paintBar();
}
// Zoom steps. The pixel result keeps whole pixels: whole multiples, and 1/2, 1/4, 1/8 below 1×.
// The model view is an inspection view and also takes the steps between.
const PIXEL_ZOOM = [0.125, 0.25, 0.5, 1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48, 64];
const MODEL_ZOOM = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 16];
function nextZoom(z, d, steps) {
	if (d > 0) return steps.find((s) => s > z + 1e-6) ?? steps.at(-1);
	return [...steps].reverse().find((s) => s < z - 1e-6) ?? steps[0];
}
// One zoom step on a pane; the point under (cx, cy) stays where it is (the pane center when none is given)
function zoomPane(p, d, cx = null, cy = null) {
	if (!p || layoutNow() === "maps") return;
	const model = p.src === "model";
	const z0 = p.z, z1 = nextZoom(z0, d, model ? MODEL_ZOOM : PIXEL_ZOOM);
	if (z1 === z0) return;
	const r = p.body.getBoundingClientRect();
	const bw = p.body.clientWidth, bh = p.body.clientHeight;
	const w = p.frame.offsetWidth / z0, hgt = p.frame.offsetHeight / z0;
	const left = p.frame.offsetLeft, top = p.frame.offsetTop;
	const ax = cx == null ? bw / 2 : cx - r.left, ay = cy == null ? bh / 2 : cy - r.top;
	const pan = [Math.round(ax - ((ax - left) / z0) * z1 - (bw - w * z1) / 2), Math.round(ay - ((ay - top) / z0) * z1 - (bh - hgt * z1) / 2)];
	if (model) (ST.modelZoom = z1), (ST.modelPan = pan);
	else (ST.zoom = z1), (ST.pan = pan);
	place();
	paintBar();
}
export const zoomBy = (d) => zoomPane(mainPane(), d);

// ---------- Building the panes ----------
function channelPicker(p) {
	if (p.fixed) return null;
	const many = panes.length > 1 || root.clientWidth < 760;
	const opts = CHANNELS.map((c) => [c, t(CHANNEL_NAME[c])]);
	const on = (v) => (p.set(v), savePrefs(), invalidate(), build(), bus.paint("status"));
	return many ? select(p.ch(), opts, on, { title: t("Channel") }) : h("span", { className: "zs-chan", role: "group", "aria-label": t("Channel") }, opts.map(([c, name], i) => h("button", { type: "button", className: p.ch() === c ? "on" : "", "aria-pressed": String(p.ch() === c), title: `${name} (${(i + 1) % 10})`, onclick: () => on(c) }, name)));
}
export function build() {
	if (!root) return;
	const list = paneList();
	stage.className = `zs-stage lay-${layoutNow()}`;
	applyBg();
	panes = list.map((p) => {
		const cv = h("canvas", { className: "zs-cv" });
		const ov = h("canvas", { className: "zs-ov" });
		const grid = h("i", { className: "zs-grid" });
		const frame = h("div", { className: "zs-frame" }, cv, ov, grid);
		const msg = h("div", { className: "zs-pane-msg" });
		// the model view's axes are drawn at screen resolution over the image, not into the rendered frame
		const axes = p.src === "model" ? h("canvas", { className: "zs-axes" }) : null;
		const body = h("div", { className: "zs-pane-body" }, frame, axes, msg);
		const info = h("span", { className: "inf" });
		const pane = { ...p, cv, ov, grid, frame, body, msg, info, axes, z: 1, handles: [] };
		const head = h("div", { className: "zs-pane-head" }, p.label ? h("b", {}, p.label) : null, null, h("span", { className: "grow" }), info,
			p.src === "model" ? [seg(ST.modelCam.res ?? 256, [128, 256], (v) => ((ST.modelCam.res = +v), savePrefs(), build()), { cls: "res" }), ibtn("reset", t("Back to the sprite camera"), () => ((ST.modelCam = { res: ST.modelCam.res, channel: ST.modelCam.channel }), build()), { disabled: ST.modelCam.angle === undefined && ST.modelCam.elev === undefined })] : null);
		pane.el = h("div", { className: `zs-pane${p.small ? " small" : ""}`, "data-src": p.src }, head, body);
		pane.head = head;
		wire(pane);
		return pane;
	});
	put(stage, panes.map((p) => p.el));
	stage.style.gridTemplateColumns = "";
	if (layoutNow() === "split" && panes.length === 2) {
		// the line between the two views moves; each workspace keeps its own share
		const apply = () => (stage.style.gridTemplateColumns = `minmax(0, ${splitShare()}fr) 5px minmax(0, ${1 - splitShare()}fr)`);
		const bar = splitter("x", (dx) => {
			const w = stage.clientWidth || 1;
			ST.splitAt[ST.ws] = Math.max(0.15, Math.min(0.85, splitShare() + dx / w));
			apply();
			place();
		}, savePrefs);
		bar.addEventListener("dblclick", () => (delete ST.splitAt[ST.ws], apply(), place(), savePrefs()));
		stage.insertBefore(bar, panes[1].el);
		apply();
	}
	for (const p of panes) {
		const pick = channelPicker(p);
		if (pick) p.head.insertBefore(pick, p.head.children[p.label ? 1 : 0]);
	}
	buildHandles();
	place();
	invalidate();
	paintBar();
}
const fitOf = (p, res) => {
	const w = p.body.clientWidth - 16, hgt = p.body.clientHeight - 16;
	const z = Math.min(w / res.w, hgt / res.h);
	// the model view is an inspection view, not the pixel result: it may use half steps to fill its pane
	if (p.src === "model" && z >= 1) return Math.floor(z * 2) / 2;
	return z >= 1 ? Math.floor(z) : Math.max(0.125, Math.floor(z * 8) / 8);
};
// Size and position of every frame box (zoom, pan, grid)
export function place() {
	if (!root || !panes.length) return;
	const dims = panes.map((p) => {
		const out = outOf(p);
		const res = out?.meta.frame ?? p.res ?? ST.style.res;
		return p.sheet && out ? { w: out.meta.sheet.w, h: out.meta.sheet.h } : { w: res, h: res };
	});
	const l = layoutNow();
	let common = null;
	if (l === "sizes" && ST.sizesTrue) common = Math.min(...panes.map((p, i) => fitOf(p, dims[i])));
	panes.forEach((p, i) => {
		const fit = fitOf(p, dims[i]);
		p.z = common ?? (ST.zoom && l !== "maps" ? (l === "sizes" ? Math.min(ST.zoom, 48) : ST.zoom) : fit);
		if (ST.zoom && l === "sizes" && !ST.sizesTrue) p.z = ST.zoom;
		if (p.src === "model") p.z = ST.modelZoom || fit;
		p.frame.style.width = `${dims[i].w * p.z}px`;
		p.frame.style.height = `${dims[i].h * p.z}px`;
		// whole-pixel position: a half-pixel offset would make the scaled pixels uneven
		const pan = p.src === "model" ? (ST.modelZoom ? ST.modelPan : [0, 0]) : ST.zoom && l !== "maps" ? ST.pan : [0, 0];
		p.frame.style.left = `${Math.round((p.body.clientWidth - dims[i].w * p.z) / 2 + pan[0])}px`;
		p.frame.style.top = `${Math.round((p.body.clientHeight - dims[i].h * p.z) / 2 + pan[1])}px`;
		const showGrid = ST.grid && p.z >= 4 && !p.sheet;
		p.grid.style.display = showGrid || p.sheet ? "block" : "none";
		const cell = p.sheet ? (outOf(p)?.meta.frame ?? 1) * p.z : p.z;
		p.grid.style.backgroundSize = `${cell}px ${cell}px`;
		p.grid.classList.toggle("cells", !!p.sheet);
		const sm = p.sheet ? outOf(p)?.meta : null;
		p.info.textContent = sm ? `${ST.clip ?? t("Base pose")} · ${sm.frames} ${t("frames")} · ${zoomText(p.z)}×` : l === "maps" ? "" : `${zoomText(p.z)}×`;
		if (p.axes) drawAxes(p);
	});
	const z = root.querySelector(".zs-zoom");
	if (z) z.textContent = zoomLabel();
}

// ---------- Pointer ----------
function frameXY(p, e) {
	const r = p.cv.getBoundingClientRect();
	return [((e.clientX - r.left) / r.width) * p.cv.width, ((e.clientY - r.top) / r.height) * p.cv.height];
}
let spaceDown = false;
export const setSpace = (v) => ((spaceDown = v), root?.classList.toggle("space", v));
function wire(p) {
	const b = p.body;
	// Wheel and trackpad. A wheel notch (a large delta, or the first event after a pause) zooms one step at the
	// pointer; the small deltas of a trackpad scroll or pinch (a pinch is sent as a wheel with Ctrl) are added up
	// and every full step zooms once.
	let acc = 0, accAt = -1e9;
	b.addEventListener("wheel", (e) => {
		if (layoutNow() === "maps") return;
		e.preventDefault();
		const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
		if (!dy) return;
		const pause = e.timeStamp - accAt > 200;
		accAt = e.timeStamp;
		if (pause || Math.sign(dy) !== Math.sign(acc)) acc = 0;
		if (pause || (!e.ctrlKey && Math.abs(dy) >= 50)) return (acc = 0), zoomPane(p, dy < 0 ? 1 : -1, e.clientX, e.clientY);
		acc += dy;
		const step = e.ctrlKey ? 12 : 40;
		if (Math.abs(acc) < step) return;
		zoomPane(p, acc < 0 ? 1 : -1, e.clientX, e.clientY);
		acc = 0;
	}, { passive: false });
	b.addEventListener("pointermove", (e) => {
		if (e.buttons) return;
		const out = outOf(p);
		if (!out || p.sheet) return;
		const [x, y] = frameXY(p, e).map(Math.floor);
		if (p.src === "main") setPointer([frameXY(p, e)[0] / p.cv.width, frameXY(p, e)[1] / p.cv.height]);
		const f = p.src === "model" ? 0 : ST.frame;
		const px = pixelAt(out, "baked", Math.min(f, out.meta.frames - 1), x, y);
		const hit = px && px[3] > 127;
		ST.hover = x >= 0 && y >= 0 && x < out.meta.frame && y < out.meta.frame ? { x, y, hex: hit ? `#${px.slice(0, 3).map((c) => c.toString(16).padStart(2, "0")).join("")}` : null, mat: hit ? materialAt(out, Math.min(f, out.meta.frames - 1), x, y)?.name : null } : null;
		bus.paint("hover");
	});
	b.addEventListener("pointerleave", () => ((ST.hover = null), setPointer(null), bus.paint("hover")));
	b.addEventListener("pointerdown", (e) => {
		// controls drawn over the image (light handles, the error box and its button) take their own presses
		if (e.target.closest(".zs-lh, .zs-pane-msg, button, input, select, a")) return;
		// the middle button and Space always pan, Alt always orbits; otherwise the chosen mouse mode decides
		if (e.button !== 0 && e.button !== 1) return;
		const mode = e.button === 1 || spaceDown ? "pan" : e.altKey ? "orbit" : ST.mouse;
		const pan = mode === "pan" && layoutNow() !== "maps";
		const orbit = mode === "orbit" && !p.sheet;
		const model = p.src === "model";
		e.preventDefault();
		b.setPointerCapture(e.pointerId);
		if (orbit && model) panToTarget(p), place();
		const start = { x: e.clientX, y: e.clientY, pan: [...(model ? (ST.modelZoom ? ST.modelPan : [0, 0]) : ST.zoom ? ST.pan : [0, 0])], moved: false };
		const cam0 = p.src === "model" ? { angle: ST.modelCam.angle ?? styleNow("angle"), elev: ST.modelCam.elev ?? styleNow("elev") } : { angle: styleNow("angle"), elev: styleNow("elev") };
		const move = (ev) => {
			const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
			if (!start.moved && Math.hypot(dx, dy) < 4) return;
			start.moved = true;
			if (pan) {
				if (model) (ST.modelZoom ||= p.z), (ST.modelPan = [start.pan[0] + dx, start.pan[1] + dy]);
				else (ST.zoom ||= p.z), (ST.pan = [start.pan[0] + dx, start.pan[1] + dy]);
				b.classList.add("panning");
				place();
			} else if (orbit) {
				// drag right turns the model's front toward screen right
				const snap = p.src === "model" && !ev.shiftKey ? 1 : 15;
				const angle = (((Math.round((cam0.angle - dx * 0.6) / snap) * snap) % 360) + 360) % 360;
				const elev = Math.max(-30, Math.min(90, Math.round((cam0.elev + dy * 0.4) / (snap === 15 ? 5 : 1)) * (snap === 15 ? 5 : 1)));
				b.classList.add("orbiting");
				if (p.src === "model") {
					if (ST.modelCam.angle === angle && ST.modelCam.elev === elev) return;
					(ST.modelCam.angle = angle), (ST.modelCam.elev = elev);
					modelSet();
					p.info.textContent = `${angle}° · ${elev}°`;
				} else {
					if (styleNow("angle") !== angle) setStyle("angle", angle);
					if (styleNow("elev") !== elev) setStyle("elev", elev);
				}
			}
		};
		const up = async (ev) => {
			b.removeEventListener("pointermove", move);
			b.classList.remove("panning", "orbiting");
			if (p.src === "model" && start.moved) build();
			if (start.moved || mode !== "select" || ev.type !== "pointerup") return;
			click(p, ev);
		};
		b.addEventListener("pointermove", move);
		b.addEventListener("pointerup", up, { once: true });
		b.addEventListener("pointercancel", up, { once: true });
	});
	b.addEventListener("dblclick", (e) => {
		if (e.target.closest(".zs-lh")) return;
		if (p.src === "model") return fitModel();
		setZoom(0);
	});
	b.addEventListener("contextmenu", (e) => contextMenu(e, [[t("Fit"), () => setZoom(0), { key: "F" }], [t("Actual size (1×)"), () => setZoom(1)], "-", [t("Pixel grid"), toggleGrid, { checked: ST.grid, key: "G" }], [t("Selection outline and light handles"), () => ((ST.overlay = !ST.overlay), savePrefs(), build()), { checked: ST.overlay }], "-", ...LAYOUTS.map(([k, , name]) => [t(name), () => setLayout(k), { checked: layoutNow() === k }])]));
}
async function click(p, e) {
	const out = outOf(p);
	if (!out || p.sheet) return;
	const [x, y] = frameXY(p, e).map(Math.floor);
	const f = p.src === "model" ? 0 : Math.min(ST.frame, out.meta.frames - 1);
	if (ST.ws === "light" && p.src === "main") {
		const l = ST.lights[ST.sel.light];
		if (ST.sel.lightKind === "live" && l && l.kind !== "dir") {
			(l.pos[0] = +(frameXY(p, e)[0] / p.cv.width).toFixed(3)), (l.pos[1] = +(frameXY(p, e)[1] / p.cv.height).toFixed(3)), (l.follow = false), (l.orbit = false);
			savePrefs(), invalidate(), bus.paint("inspector", "left");
		}
		return;
	}
	if (ST.ws === "style" || ST.ws === "export") {
		const m = materialAt(out, f, x, y);
		if (m) actions.pickMaterial?.(m.name);
		return;
	}
	if (p.src !== "main" && p.src !== "model") return;
	// the pick may need an engine render; its answer is used only if the asset, its revision and the clip are still the same
	const a0 = cur(), token = `${ST.cur}|${a0?.rev ?? 0}|${ST.clip}|${ST.ws}`;
	p.body.classList.add("picking");
	const si = await shapeAt(p.src === "model" ? "model" : "main", f, x, y).catch(() => null);
	p.body.classList.remove("picking");
	if (token !== `${ST.cur}|${cur()?.rev ?? 0}|${ST.clip}|${ST.ws}`) return;
	actions.pickShape?.(si);
}

// ---------- Light handles (lighting workspace) ----------
function buildHandles() {
	for (const p of panes) {
		for (const hd of p.handles) hd.el.remove();
		p.handles = [];
		if (!ST.overlay || ST.ws !== "light" || p.src !== "main" || p.sheet || p.small) continue;
		const add = (kind, i, l) => {
			const el = h("button", { type: "button", className: `zs-lh ${kind}${l.kind ? ` k-${l.kind}` : ""}`, title: kind === "key" ? t("Baked key light: drag to change its direction") : t("Light {n}", { n: i + 1 }), style: `--c:${l.color ?? "#ffe9a8"}` }, kind === "key" ? "K" : String(i + 1), h("i", { className: "ring" }));
			el.addEventListener("pointerdown", (e) => {
				if (e.button !== 0) return;
				e.preventDefault(), e.stopPropagation();
				el.setPointerCapture(e.pointerId);
				actions.selectLight?.(kind === "key" ? "key" : "live", i);
				const move = (ev) => {
					const r = p.cv.getBoundingClientRect();
					const nx = (ev.clientX - r.left) / r.width, ny = (ev.clientY - r.top) / r.height;
					if (kind === "key" || l.kind === "dir") {
						let x = (nx - 0.5) / 0.46, y = -(ny - 0.5) / 0.46;
						const m = Math.hypot(x, y);
						if (m > 0.95) (x *= 0.95 / m), (y *= 0.95 / m);
						const d = [+x.toFixed(2), +y.toFixed(2), +Math.sqrt(Math.max(0.05, 1 - x * x - y * y)).toFixed(2)];
						if (kind === "key") setStyle("light", d);
						else (l.dir = d), savePrefs();
					} else {
						(l.pos[0] = +nx.toFixed(3)), (l.pos[1] = +ny.toFixed(3)), (l.follow = false), (l.orbit = false);
						savePrefs();
					}
					invalidate();
					bus.paint("lightvals");
				};
				const up = (ev) => {
					if (ev.pointerId !== e.pointerId) return;
					for (const n of ["pointermove", "pointerup", "pointercancel", "lostpointercapture"]) el.removeEventListener(n, n === "pointermove" ? move : up);
					bus.paint("inspector", "left");
				};
				el.addEventListener("pointermove", move);
				for (const n of ["pointerup", "pointercancel", "lostpointercapture"]) el.addEventListener(n, up);
			});
			p.frame.append(el);
			p.handles.push({ el, kind, i, l });
		};
		if (p.ch() === "baked") add("key", 0, { dir: styleNow("light") });
		if (p.ch() === "lit") ST.lights.forEach((l, i) => l.on && add("live", i, l));
	}
}
function placeHandles(p, now) {
	const res = p.cv.width || 1;
	for (const hd of p.handles) {
		let x, y;
		const l = hd.kind === "key" ? { kind: "dir", dir: styleNow("light") } : hd.l;
		if (l.kind === "dir") (x = 0.5 + l.dir[0] * 0.46), (y = 0.5 - l.dir[1] * 0.46);
		else {
			const [px, py] = lightPos(l, res, now);
			(x = px / res), (y = py / res);
			hd.el.style.setProperty("--r", `${(l.radius ?? 1) * 100}%`);
		}
		hd.el.style.left = `${x * 100}%`;
		hd.el.style.top = `${y * 100}%`;
		hd.el.classList.toggle("on", (hd.kind === "key" && ST.sel.lightKind === "key") || (hd.kind === "live" && ST.sel.lightKind === "live" && ST.sel.light === hd.i));
	}
}

// ---------- Axes of the model view ----------
// The model axes through the origin (X red, Y green up, Z blue toward the front) with ticks, the point the view
// turns about, and a direction marker in the corner. Drawn while overlays are on.
const AXES = [["X", [1, 0, 0], "#e5534b"], ["Y", [0, 1, 0], "#5cc46a"], ["Z", [0, 0, 1], "#4f8ff7"]];
const dot3 = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
function drawAxes(p) {
	const a = cur();
	const cv = p.axes;
	const w = p.body.clientWidth, hgt = p.body.clientHeight, dpr = devicePixelRatio || 1;
	const on = ST.overlay && a && layoutNow() !== "maps";
	const cam = on ? modelCamera(a.doc) : null;
	const fw = p.frame.offsetWidth, fl = p.frame.offsetLeft, ft = p.frame.offsetTop;
	const key = on ? JSON.stringify([w, hgt, dpr, fw, fl, ft, cam.pivot, cam.right, cam.up]) : "off";
	if (p.axesKey === key) return;
	p.axesKey = key;
	if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(hgt * dpr)) (cv.width = Math.round(w * dpr)), (cv.height = Math.round(hgt * dpr));
	const g = cv.getContext("2d");
	g.setTransform(dpr, 0, 0, dpr, 0, 0);
	g.clearRect(0, 0, w, hgt);
	if (!on || !fw) return;
	const toScreen = (pt) => { const [fx, fy] = cam.project(pt); return [fl + fx * fw, ft + fy * fw]; };
	const perUnit = fw / cam.size; // screen pixels per model unit
	const step = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10].find((s) => s * perUnit >= 24) ?? 10;
	const len = Math.max(step * 2, Math.ceil((cam.size * 0.45) / step) * step);
	const fmt = (v) => `${+v.toFixed(2)}`;
	const mono = "10px ui-monospace, SFMono-Regular, Menlo, monospace", bold = "bold 11px ui-sans-serif, system-ui, sans-serif";
	g.lineCap = "round";
	// far axes first
	const order = [...AXES].sort((x, y) => dot3(x[1], cam.toward) - dot3(y[1], cam.toward));
	for (const [name, dir, color] of order) {
		const o = toScreen([0, 0, 0]), e = toScreen(dir.map((v) => v * len)), n = toScreen(dir.map((v) => -v * len));
		const sx = e[0] - o[0], sy = e[1] - o[1], sl = Math.hypot(sx, sy);
		g.strokeStyle = color;
		g.fillStyle = color;
		g.globalAlpha = 0.35;
		g.lineWidth = 1;
		g.setLineDash([3, 3]);
		g.beginPath(), g.moveTo(o[0], o[1]), g.lineTo(n[0], n[1]), g.stroke();
		g.setLineDash([]);
		g.globalAlpha = 0.9;
		g.lineWidth = 1.5;
		g.beginPath(), g.moveTo(o[0], o[1]), g.lineTo(e[0], e[1]), g.stroke();
		if (sl < 6) continue; // the axis points at the viewer: no ticks
		const nx = -sy / sl, ny = sx / sl; // across the axis on screen
		const every = (step / len) * sl >= 40 ? 1 : 2;
		g.font = mono;
		g.lineWidth = 1;
		for (let i = 1; i * step <= len + 1e-6; i++) {
			const q = toScreen(dir.map((v) => v * i * step));
			const big = i % every === 0, tk = big ? 4 : 2.5;
			g.beginPath(), g.moveTo(q[0] - nx * tk, q[1] - ny * tk), g.lineTo(q[0] + nx * tk, q[1] + ny * tk), g.stroke();
			if (big && i * step < len - 1e-6) g.fillText(fmt(i * step), q[0] + nx * 6 + 2, q[1] + ny * 6 + 3);
		}
		g.font = bold;
		g.fillText(`${name} ${fmt(len)}`, e[0] + (sx / sl) * 6 - 4, e[1] + (sy / sl) * 6 + 4);
	}
	// the point the view turns about: always the middle of the pane (a pan becomes the new center at the next rotation)
	const c = [w / 2, hgt / 2];
	g.globalAlpha = 0.9;
	g.strokeStyle = "#ffffff";
	g.lineWidth = 1.5;
	g.beginPath(), g.arc(c[0], c[1], 5, 0, Math.PI * 2), g.stroke();
	g.beginPath();
	for (const [x0, y0, x1, y1] of [[-9, 0, -3, 0], [3, 0, 9, 0], [0, -9, 0, -3], [0, 3, 0, 9]]) g.moveTo(c[0] + x0, c[1] + y0), g.lineTo(c[0] + x1, c[1] + y1);
	g.stroke();
	// direction marker in the lower left corner
	const gx = 30, gy = hgt - 30, gl = 20;
	g.globalAlpha = 0.6;
	g.fillStyle = "#000000";
	g.beginPath(), g.arc(gx, gy, 27, 0, Math.PI * 2), g.fill();
	g.globalAlpha = 1;
	g.font = "bold 10px ui-sans-serif, system-ui, sans-serif";
	for (const [name, dir, color] of order) {
		const ex = gx + dot3(dir, cam.right) * gl, ey = gy - dot3(dir, cam.up) * gl;
		g.strokeStyle = color, g.fillStyle = color, g.lineWidth = 2;
		g.beginPath(), g.moveTo(gx, gy), g.lineTo(ex, ey), g.stroke();
		g.fillText(name, ex + (ex - gx) * 0.25 - 3, ey + (ey - gy) * 0.25 + 4);
	}
	g.globalAlpha = 1;
}

// ---------- Selection outline (model workspace) ----------
function drawOutline(p, f) {
	const g = p.ov.getContext("2d");
	const on = ST.overlay && ST.ws === "model" && ST.sel.kind === "shape" && (p.src === "main" || p.src === "model") && !p.sheet;
	const m = on ? selectionMask(p.src === "model" ? "model" : "main", ST.sel.shape) : null;
	if (!m?.out) {
		if (p.ov.width) g.clearRect(0, 0, p.ov.width, p.ov.height);
		p.ovKey = null;
		return;
	}
	const res = m.out.meta.frame, fr = Math.min(f, m.out.meta.frames - 1);
	const key = `${aux[`mask:${p.src === "model" ? "model" : "main"}`]?.sig}|${fr}`;
	if (p.ovKey === key) return;
	p.ovKey = key;
	if (p.ov.width !== res) (p.ov.width = res), (p.ov.height = res);
	const img = g.createImageData(res, res);
	const names = m.out.meta.materials.map((x) => x.name.startsWith("~pick"));
	const inside = new Uint8Array(res * res);
	for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) { const px = pixelAt(m.out, "material", fr, x, y); inside[y * res + x] = px && px[3] > 127 && names[px[0]] ? 1 : 0; }
	for (let y = 0; y < res; y++)
		for (let x = 0; x < res; x++) {
			if (!inside[y * res + x]) continue;
			const edge = !x || !y || x === res - 1 || y === res - 1 || !inside[y * res + x - 1] || !inside[y * res + x + 1] || !inside[(y - 1) * res + x] || !inside[(y + 1) * res + x];
			const i = (y * res + x) * 4;
			(img.data[i] = 255), (img.data[i + 1] = 176), (img.data[i + 2] = 32), (img.data[i + 3] = edge ? 235 : 40);
		}
	g.putImageData(img, 0, 0);
}

// ---------- Drawing ----------
function drawAll(now) {
	if (!root?.isConnected) return;
	let resized = false;
	for (const p of panes) {
		const out = outOf(p);
		const busy = busyOf(p);
		p.el.classList.toggle("busy", busy);
		const err = p.src === "main" ? ST.error : aux[p.src]?.error;
		if (err && !p.msgShown) {
			p.msgShown = true;
			p.body.classList.add("stale"); // the image is the last render that worked, not this document
			put(p.msg, h("div", { className: "zs-err", role: "alert" }, h("b", {}, t("The engine could not render this asset")), h("span", { className: "selectable" }, err), canUndo() ? h("button", { type: "button", className: "small", onclick: undo }, t("Undo the last edit")) : null));
		} else if (!err && p.msgShown) (p.msgShown = false), p.body.classList.remove("stale"), put(p.msg);
		if (!out) continue;
		const before = p.cv.width;
		if (p.sheet) drawSheet(p.cv, out, p.ch());
		else {
			const f = p.src === "model" ? 0 : ST.frame;
			drawFrame(p.cv, out, f, p.ch(), now);
			drawOutline(p, f);
			if (p.axes) drawAxes(p);
			if (p.handles.length) placeHandles(p, now);
		}
		if (p.cv.width !== before) resized = true;
		if (p.sheet) {
			// the frame on the timeline is marked in the sheet
			const res = out.meta.frame, c = out.meta.sheet.cols;
			p.frame.style.setProperty("--fx", `${((ST.frame % c) * res * p.z).toFixed(1)}px`);
			p.frame.style.setProperty("--fy", `${(Math.floor(ST.frame / c) * res * p.z).toFixed(1)}px`);
			p.frame.style.setProperty("--fs", `${res * p.z}px`);
			p.frame.classList.add("sheet");
		}
	}
	if (resized) place();
}

export function viewport() {
	if (root) return root;
	stage = h("div", { className: "zs-stage" });
	root = h("section", { className: "zs-vp", "data-mouse": ST.mouse }, h("div", { className: "zs-vpbar", role: "toolbar", "aria-label": t("View") }), stage);
	new ResizeObserver(() => root.isConnected && (place(), panes.length === 1 && paneList().length === 1 && channelWidthCheck())).observe(stage);
	addDrawer(drawAll);
	bus.register("vpbar", paintBar);
	bus.register("viewport", () => (place(), invalidate()));
	bus.register("auxdone", () => (place(), invalidate()));
	bus.register("auxbusy", invalidate);
	bus.register("handles", () => (buildHandles(), invalidate()));
	build();
	return root;
}
// The channel strip turns into a dropdown when the viewport gets narrow
let wasNarrow = null;
function channelWidthCheck() {
	const narrow = root.clientWidth < 760;
	if (wasNarrow !== null && narrow !== wasNarrow) build();
	wasNarrow = narrow;
}
export const rebuildViewport = build;
export const cycleChannel = (i) => {
	const p = panes.find((x) => !x.fixed && x.id !== "model") ?? panes[0];
	(p?.set ?? ((v) => setChan(0, v)))(CHANNELS[i]);
	savePrefs();
	build();
	bus.paint("status");
};
