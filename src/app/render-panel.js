// Stored sheets on the board: the frame painter, the game-light preview (unshaded color lit by the normal map) and
// drawing a new sheet version from the current asset
import { S, h, img, sheetOf } from "./state.js";
import { engineRender, redoList } from "./flow.js";
import { drawers } from "./view.js";
import { t } from "../i18n/i18n.js";
import { framePos, sheetSize } from "./sheet.js";

export const GLIGHT = { x: -4, y: -4, h: 14, range: 56, amb: 0.3, energy: 1.4 };
// The light of the game-light preview, or null when the sheet is shown as stored. The preview is on in files whose
// shading setting is "live" (set by an earlier version of the app; the board has no control for it)
export const gameLight = (d) => (d.shading === "live" ? d.view.glight : null);

// A new sheet version from the current asset and settings, without the agent (Rust draws it).
// Returns false when a task is running or a chosen motion is not made yet
export function rerender(d, note = null) {
	if (!d?.model || d.job) return false;
	return engineRender(d, note);
}
export const renderPending = (d) => !!d?.versions.length && redoList(d).includes("sprite");
// The sheet of a version as the board draws it
export const shownSheet = (d, v) => ({ src: v.src, meta: sheetOf(v.src), maps: !!v.maps, fx: !!v.fx });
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
	// Stored sheets are wrapped into rows (sheet.js)
	const W = sheetSize(m).width;
	const p = framePos(m, idx);
	const lit = !!gl && sh.maps;
	const A = lit ? pixelsOf(`${sh.src}:alb`) : null;
	const N = lit ? pixelsOf(`${sh.src}:nm`) : null;
	// trails and particles are not lit: the back layer under the body, the front one over it
	const F = lit && sh.fx ? pixelsOf(`${sh.src}:fx`) : null, B = lit && sh.fx ? pixelsOf(`${sh.src}:fxb`) : null;
	if (!(A && N)) {
		const im = img(sh.src);
		if (im?.complete) im.naturalWidth && ctx.drawImage(im, p.x, p.y, m.w, m.h, 0, 0, m.w * scale, m.h * scale);
		else im?.addEventListener("load", () => paintFrame(cv, sh, idx, scale, gl), { once: true });
		return;
	}
	const out = new ImageData(m.w, m.h);
	for (let y = 0; y < m.h; y++)
		for (let x = 0; x < m.w; x++) {
			const o = ((p.y + y) * W + p.x + x) * 4, q = (y * m.w + x) * 4;
			const layer = F?.[o + 3] ? F : !A[o + 3] && B?.[o + 3] ? B : null;
			if (layer) {
				out.data.set(layer.subarray(o, o + 4), q);
				continue;
			}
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
