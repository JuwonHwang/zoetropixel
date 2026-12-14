// App-side parts of the anim pipeline: renderer stage · shading stage (light grid · real-time lighting preview) · preview sheet
// When settings differ from the current version, a worker draws a preview sheet; a button makes the new version
import { $, S, h, img, isEngine, sheetOf } from "./state.js";
import { DEFAULT_LIGHT, RENDERERS, RENDER_DEFAULTS, rendererOpt } from "./voxel.js";
import { buildModelSrc, engineRender, lightOf, outlineColor, redoList, renderKey, renderVersion, shadingOf, specOf, styleOf } from "./flow.js";
import { touch } from "./files.js";
import { drawers, renderAll } from "./view.js";
import { toast } from "./main.js";
import { t } from "../i18n/i18n.js";
import { framePos, sheetSize } from "./sheet.js";

export const GLIGHT = { x: -4, y: -4, h: 14, range: 56, amb: 0.3, energy: 1.4 };

// ---------- Settings ----------
const fullOpt = (d) => ({ ...RENDER_DEFAULTS, ...rendererOpt(styleOf(d)) });
const same = (a, b) => Object.keys(RENDER_DEFAULTS).every((k) => a[k] === b[k]);
export const rendererName = (d) => (d.renderer === "custom" ? t("Custom settings") : t((RENDERERS.find((r) => r.id === (d.renderer ?? "app")) ?? RENDERERS[0]).name));

export function setPreset(d, id) {
	if (!d || d.job) return;
	d.renderer = id;
	d.renderOpt = null;
	touch(d);
	renderAll();
}
// Change one option. If the result matches a preset renderer, use that; else custom settings
export function setItem(d, k, v) {
	if (!d || d.job) return;
	const o = { ...fullOpt(d), [k]: v };
	// Keep thin parts only works with multisampling
	if (k === "thin" && v) o.ss = 4;
	if (k === "ss" && v === 1) o.thin = false;
	const preset = RENDERERS.find((r) => same({ ...RENDER_DEFAULTS, ...r.opt }, o));
	if (preset) (d.renderer = preset.id), (d.renderOpt = null);
	else (d.renderer = "custom"), (d.renderOpt = Object.fromEntries(Object.keys(RENDER_DEFAULTS).filter((x) => o[x] !== RENDER_DEFAULTS[x]).map((x) => [x, o[x]])));
	touch(d);
	renderAll();
}
const sameDir = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 0.002);
export function setLight(d, dir) {
	if (!d || d.job) return;
	// Default direction slots stay null: treated as the same settings as a version made with defaults
	d.light = dir && !sameDir(dir, DEFAULT_LIGHT) ? dir : null;
	touch(d);
}
export function setShading(d, m) {
	if (!d || d.job) return;
	d.shading = m;
	if (d.light === false) d.light = null;
	touch(d);
	renderAll();
}
// Revert only the render settings to those the current version was made with
export function revertRender(d) {
	if (!d || d.job) return;
	const s = specOf(d) ?? {};
	d.renderer = s.renderer ?? "app";
	d.renderOpt = s.renderOpt ?? null;
	d.light = s.light || null;
	d.shading = s.shading ?? "baked";
	if (s.elev != null) d.elev = s.elev;
	touch(d);
	renderAll();
}
// Redraw with the current model as a new version (no agent)
export function rerender(d, note = null) {
	if (!d?.model || d.job) return false;
	if (!d.anims.every((a) => d.model.anims?.[a])) return false;
	// An engine project: Rust draws the sheet
	if (isEngine(d)) return engineRender(d, note);
	// Drawing is synchronous and blocks the window, so show the busy state first and draw next frame (short, not cancellable)
	const job = { kind: "render", stage: "anim", quick: true, started: Date.now(), steps: [{ t: 0, label: t("Drawing sheet · {n} directions", { n: d.angles.length }) }] };
	d.job = job;
	renderAll();
	setTimeout(() => {
		try {
			renderVersion(d, note ?? t("Render settings: {name}", { name: rendererName(d) }));
		} catch (err) {
			toast(t("Could not draw the sheet: {err}", { err: err.message ?? String(err) }));
		} finally {
			if (d.job === job) d.job = null;
			renderAll();
		}
	}, 60);
	return true;
}
export const renderPending = (d) => !!d?.versions.length && redoList(d).includes("sprite");

// ---------- Preview sheet (worker) ----------
const pvKey = (d) => JSON.stringify([d.modelSrc, d.palette?.colors ?? [], d.elev, d.height, d.angles, d.anims, d.anims.includes(d.view.anim) ? d.view.anim : null, renderKey(d), d.frames ?? null, d.cell ?? null]);
// Sheet to draw: the preview if settings differ (once ready), else the version's
export function shownSheet(d, v) {
	if (!renderPending(d) || !d.model || !d.modelSrc || d.viewing != null || v.n !== d.current) return { src: v.src, meta: sheetOf(v.src), maps: !!v.maps };
	const key = pvKey(d);
	if (d._pvWant !== key) (d._pvWant = key), pumpPreview(d);
	// A single-anim preview sheet is used only while viewing that anim
	const pv = d._pv?.part && d._pv.part !== d.view.anim ? null : d._pv;
	return pv ? { meta: pv.sheet.meta, raw: pv.sheet, maps: true, stale: pv.key !== key, preview: true } : { src: v.src, meta: sheetOf(v.src), maps: !!v.maps, stale: true, preview: true };
}
// One worker request at a time: no pileup while dragging a point; when done, resend only the latest settings
function pumpPreview(d) {
	if (d._pvBusy) return;
	const key = d._pvWant;
	d._pvBusy = true;
	// Preview is only the first frame of the viewed anim (all directions). Other frames are drawn with the new version
	const anim = d.anims.includes(d.view.anim) ? d.view.anim : d.anims[0];
	buildModelSrc(d.modelSrc, d.palette?.colors ?? [], { angles: d.angles, elev: d.elev, height: d.height, anims: anim ? [anim] : [], palette: d.palette?.colors ?? null, outline: outlineColor(d), style: styleOf(d), lightDir: lightOf(d), firstFrame: true, boxAnims: d.anims, cell: d.cell ?? null }, d.frames ?? null, d.method)
		.then((sheet) => (d._pv = { key, sheet, part: anim ?? null }))
		.catch(() => {})
		.finally(() => {
			d._pvBusy = false;
			if (d._pvWant !== key && renderPending(d)) pumpPreview(d);
			// While dragging, redraw only the image without rebuilding the board (so the pointer isn't lost)
			if (S.dragging) redraw();
			else renderAll();
		});
}
export const redraw = () => drawers.forEach((x) => x.tick?.());

// ---------- Drawing ----------
const PIX = new Map(); // image key → RGBA (whole sheet)
function pixelsOf(key) {
	if (PIX.has(key)) return PIX.get(key);
	const im = img(key);
	if (!im?.complete || !im.naturalWidth) return null;
	const c = Object.assign(document.createElement("canvas"), { width: im.naturalWidth, height: im.naturalHeight });
	const ctx = c.getContext("2d", { willReadFrequently: true });
	ctx.drawImage(im, 0, 0);
	const px = ctx.getImageData(0, 0, c.width, c.height).data;
	PIX.set(key, px);
	return px;
}
// Draw one sheet frame to cv. With gl on, fake game lighting as unshaded color × (ambient + point light · normal)
export function paintFrame(cv, sh, idx, scale, gl) {
	const m = sh.meta;
	cv.width = m.w * scale;
	cv.height = m.h * scale;
	const ctx = cv.getContext("2d");
	ctx.imageSmoothingEnabled = false;
	ctx.clearRect(0, 0, cv.width, cv.height);
	// Stored sheets are wrapped into rows (sheet.js); a fresh preview (raw) is one row, which its meta (no cols) also describes
	const W = sheetSize(m).width;
	const p = framePos(m, idx);
	const lit = !!gl && sh.maps;
	const A = lit ? (sh.raw ? sh.raw.albedo : pixelsOf(`${sh.src}:alb`)) : null;
	const N = lit ? (sh.raw ? sh.raw.normal : pixelsOf(`${sh.src}:nm`)) : null;
	if (!sh.raw && !(lit && A && N)) {
		const im = img(sh.src);
		if (im?.complete) im.naturalWidth && ctx.drawImage(im, p.x, p.y, m.w, m.h, 0, 0, m.w * scale, m.h * scale);
		else im?.addEventListener("load", () => paintFrame(cv, sh, idx, scale, gl), { once: true });
		return;
	}
	const out = new ImageData(m.w, m.h);
	const C = sh.raw?.data;
	for (let y = 0; y < m.h; y++)
		for (let x = 0; x < m.w; x++) {
			const o = ((p.y + y) * W + p.x + x) * 4, q = (y * m.w + x) * 4;
			if (lit && A && N) {
				if (!A[o + 3]) continue;
				const nx = N[o] / 127.5 - 1, ny = N[o + 1] / 127.5 - 1, nz = N[o + 2] / 127.5 - 1;
				// To the light: screen y points down, normal y points up
				const dx = gl.x - (x + 0.5), dy = (y + 0.5) - gl.y, dz = gl.h;
				const len = Math.hypot(dx, dy, dz) || 1;
				const att = Math.max(0, 1 - Math.hypot(dx, dy) / gl.range);
				const k = gl.amb + gl.energy * att * Math.max(0, (nx * dx + ny * dy + nz * dz) / len);
				out.data[q] = A[o] * k;
				out.data[q + 1] = A[o + 1] * k;
				out.data[q + 2] = A[o + 2] * k;
				out.data[q + 3] = 255;
			} else {
				out.data[q] = C[o];
				out.data[q + 1] = C[o + 1];
				out.data[q + 2] = C[o + 2];
				out.data[q + 3] = C[o + 3];
			}
		}
	const c = Object.assign(document.createElement("canvas"), { width: m.w, height: m.h });
	c.getContext("2d").putImageData(out, 0, 0);
	ctx.drawImage(c, 0, 0, m.w * scale, m.h * scale);
}
// Game-light handle: drag to move (same spot in every cell when showing all directions)
export function lightHandle(d, scale) {
	const gl = d.view.glight;
	const el = h("span", { className: "glight", title: t("Drag to move the light"), style: `left:${(gl.x + 0.5) * scale}px;top:${(gl.y + 0.5) * scale}px` });
	el.onpointerdown = (e) => {
		e.stopPropagation();
		e.preventDefault();
		const wrap = el.parentElement.getBoundingClientRect();
		el.setPointerCapture(e.pointerId);
		S.dragging = true;
		el.onpointermove = (ev) => {
			gl.x = Math.round(((ev.clientX - wrap.left) / scale) * 2) / 2 - 0.5;
			gl.y = Math.round(((ev.clientY - wrap.top) / scale) * 2) / 2 - 0.5;
			for (const x of document.querySelectorAll(".glight")) (x.style.left = `${(gl.x + 0.5) * scale}px`), (x.style.top = `${(gl.y + 0.5) * scale}px`);
			redraw();
		};
		el.onpointerup = el.onpointercancel = () => ((el.onpointermove = null), (S.dragging = false));
	};
	return el;
}

// ---------- Board ----------
const TOGGLES = [
	["ss", "Multisample", "Casts 4×4 rays per pixel and paints the color that covers the most."],
	["thin", "Keep thin parts", "Paints a pixel when a quarter of it is covered. Turns on multisampling too."],
	["ao", "Darken crevices", "Darkens faces blocked by other voxels and areas under overhangs by one step."],
	["crease", "Crease lines", "Draws a line where depth changes sharply."],
	["rim", "Light top edges", "Lightens upward-facing silhouette pixels by one step."],
	["clean", "Stray pixel cleanup", "When all four neighbors share one different color, the pixel takes that color."],
];
const LINES = [
	["dark", "Dark"],
	["sel", "Neighbor"],
	[null, "None"],
];
const seg = (label, items, value, pick, disabled = false) =>
	h("div", { className: "rp-seg", role: "radiogroup", "aria-label": label }, ...items.map(([v, n]) => h("button", { type: "button", role: "radio", disabled, "aria-checked": String(value === v), onclick: () => pick(v) }, t(n))));
const row = (label, tip, ...kids) => h("div", { className: "rp-row" }, h("span", { className: "rp-label", title: tip ?? null }, label), ...kids);
const slider = (label, k, min, max, step, gl) => {
	const out = h("output", {}, String(gl[k]));
	const inp = h("input", { type: "range", min, max, step, value: gl[k], "aria-label": label, oninput: (e) => ((gl[k] = +e.target.value), (out.textContent = e.target.value), redraw()) });
	return row(label, null, inp, out);
};
const check = (label, tip, on, disabled, onchange) => h("label", { className: "rp-checkrow", title: tip }, h("input", { type: "checkbox", checked: on, disabled, onchange }), h("span", {}, label));

// Baked light direction grid: click one of 5×5 cells. Each cell draws a ball lit from that direction
const GRID_STEP = 0.45;
function cellLight(col, row) {
	let x = (col - 2) * GRID_STEP, y = (2 - row) * GRID_STEP;
	const l = Math.hypot(x, y);
	// Corner cells are pulled in to the ball's edge (lit almost from the side)
	if (l > 0.97) (x *= 0.97 / l), (y *= 0.97 / l);
	const r3 = (v) => Math.round(v * 1000) / 1000;
	return [r3(x), r3(y), r3(Math.sqrt(Math.max(0, 1 - x * x - y * y)))];
}
function ball(L, on) {
	const N = 20, R = 8, c = N / 2, cv = h("canvas", { width: N, height: N });
	const ctx = cv.getContext("2d"), im = ctx.createImageData(N, N);
	for (let y = 0; y < N; y++)
		for (let x = 0; x < N; x++) {
			const nx = (x + 0.5 - c) / R, ny = (c - y - 0.5) / R, r2 = nx * nx + ny * ny;
			if (r2 > 1) continue;
			const v = 45 + 180 * Math.max(0, nx * L[0] + ny * L[1] + Math.sqrt(1 - r2) * L[2]);
			im.data.set(on ? [v, v * 0.86, v * 0.45, 255] : [v * 0.82, v * 0.86, v, 255], (y * N + x) * 4);
		}
	ctx.putImageData(im, 0, 0);
	return cv;
}
function lightGrid(d, busy) {
	const cur = d.light || DEFAULT_LIGHT;
	const cells = [];
	for (let row = 0; row < 5; row++)
		for (let col = 0; col < 5; col++) {
			const L = cellLight(col, row), on = sameDir(L, cur), def = sameDir(L, DEFAULT_LIGHT);
			cells.push(h("button", { type: "button", className: "rp-cell", role: "radio", "aria-checked": String(on), "aria-label": t("Light direction, horizontal {x} · vertical {y}", { x: col - 2, y: 2 - row }), title: t("Horizontal {x} · vertical {y}", { x: col - 2, y: 2 - row }) + (def ? ` · ${t("Default direction")}` : ""), disabled: busy, onclick: () => (setLight(d, L), renderAll()) }, ball(L, on)));
		}
	return h("div", { className: "rp-grid", role: "radiogroup", "aria-label": t("Baked light direction") }, ...cells);
}

const SHADINGS = [["none", "No shading"], ["baked", "Painted shading"], ["live", "Real-time lighting"]];
const SHADING_NOTE = {
	none: "Paints the chosen colors regardless of face direction. Options such as darkened gaps and outlines still apply.",
	baked: "Paints shading into the sheet. The shading stays the same when the light changes in the game. Click a cell to choose where the light comes from. The center cell is the front.",
	live: "The sheet is drawn in unshaded color, and the game engine lights it with the normal map. Drag the yellow dot on the sprite to move the light. The values below are only used for the preview.",
};
// Renderer stage of the pipeline
export function rendererPart(d) {
	const o = fullOpt(d), busy = !!d.job;
	return h(
		"div",
		{ className: "rp", "aria-label": t("Renderer") },
		row(
			t("Renderer"),
			null,
			h(
				"select",
				{ className: "rp-select", disabled: busy, "aria-label": t("Renderer"), onchange: (e) => setPreset(d, e.target.value) },
				...RENDERERS.map((r) => h("option", { value: r.id, selected: d.renderer === r.id || (!d.renderer && r.id === "app") }, t(r.name))),
				d.renderer === "custom" ? h("option", { value: "custom", selected: true, disabled: true }, t("Custom settings")) : null,
			),
		),
		h("div", { className: "rp-checks" }, ...TOGGLES.map(([k, n, tip]) => check(t(n), t(tip), k === "ss" ? o.ss > 1 : !!o[k], busy, () => setItem(d, k, k === "ss" ? (o.ss > 1 ? 1 : 4) : !o[k])))),
		row(t("Outline"), null, seg(t("Outline"), LINES, o.outline, (x) => setItem(d, "outline", x))),
		row(t("Part lines"), null, seg(t("Part lines"), LINES, o.partLine, (x) => setItem(d, "partLine", x))),
	);
}
// Shading stage of the pipeline
export function shadingPart(d) {
	const gl = d.view.glight, busy = !!d.job;
	const v = d.versions.find((x) => x.n === (d.viewing ?? d.current));
	const mode = shadingOf(d), maps = !!(v?.maps || renderPending(d));
	return h(
		"div",
		{ className: "rp", "aria-label": t("Shading") },
		seg(t("Shading"), SHADINGS, mode, (x) => setShading(d, x), busy),
		h("p", { className: "rp-note" }, t(SHADING_NOTE[mode])),
		// Shading stage: number of brightness bands in sheet shading (only for shaded images)
		mode === "baked" ? row(t("Shading steps"), null, seg(t("Shading steps"), [[2, "2 steps"], [3, "3 steps"]], fullOpt(d).bands, (x) => setItem(d, "bands", x), busy)) : null,
		mode === "baked" ? h("div", { className: "rp-light" }, lightGrid(d, busy)) : null,
		mode === "live"
			? maps
				? h("div", { className: "rp-game" }, slider(t("Light height"), "h", 2, 48, 1, gl), slider(t("Range"), "range", 8, 160, 1, gl), slider(t("Ambient"), "amb", 0, 1, 0.05, gl), slider(t("Energy"), "energy", 0, 3, 0.1, gl))
				: h("p", { className: "rp-note warn" }, t("This version has no unshaded color sheet or normal map. A new version renders both."))
			: null,
	);
}
