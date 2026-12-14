// Calls to the Rust engine (engine_render) and the WebGL viewer of its textures.
// The engine output is used as returned: this layer only decodes the PNG sheets and draws them with nearest sampling.
import { invoke } from "@tauri-apps/api/core";
import { SpriteRenderer, MODES, DEFAULT_ENV } from "../../../runtime/relight.js";
import FRAG from "../../../runtime/relight.frag?raw";
import { ST, bus, cur, layoutNow, SIZES, perf, styleNow } from "./core.js";

let glcv = null, R = null;
function renderer() {
	if (R) return R;
	glcv = document.createElement("canvas");
	R = new SpriteRenderer(glcv.getContext("webgl2", { antialias: false, alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true }), FRAG);
	return R;
}

// One engine render: every channel of a clip (or the rest pose) as textures
async function renderSet(doc, style, clip) {
	const buf = new Uint8Array(await invoke("engine_render", { asset: JSON.stringify(doc), style, clip }));
	const n = new DataView(buf.buffer, buf.byteOffset).getUint32(0, true);
	const meta = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + n)));
	const data = buf.subarray(4 + n);
	const images = {};
	await Promise.all(Object.entries(meta.images).map(async ([k, [off, len]]) => {
		images[k] = await createImageBitmap(new Blob([data.subarray(off, off + len)], { type: "image/png" }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
	}));
	return { meta, images, bytes: buf.length, set: renderer().makeSet(images, { frame: meta.frame, cols: meta.sheet.cols, frames: meta.frames }), px: {} };
}
function free(out) {
	if (!out) return;
	R?.freeSet(out.set);
	for (const im of Object.values(out.images)) im.close?.();
}

// ---------- Main render (current asset, clip, size and camera) ----------
let pending = 0, seq = 0;
export function schedule(ms = 80) {
	clearTimeout(pending);
	pending = setTimeout(rerender, ms);
}
bus.render = schedule;
const hooks = new Set();
export const onRendered = (fn) => hooks.add(fn);
export async function rerender() {
	const a = cur();
	if (!a) return;
	const my = ++seq;
	ST.busy = true;
	bus.paint("status");
	const t0 = performance.now();
	try {
		const out = await renderSet(a.doc, ST.style, ST.clip);
		if (my !== seq) return free(out);
		out.roundtrip = performance.now() - t0;
		out.rev = a.rev ?? 0;
		out.assetId = a.id;
		free(ST.out);
		ST.out = out;
		ST.error = a.projectError ?? "";
		if (ST.frame >= out.meta.frames) (ST.frame = 0), (clock = 0);
		invalidate();
		for (const fn of hooks) fn();
		bus.paint("timeline", "viewport", "status", "ramps");
		runAux();
	} catch (e) {
		if (my === seq) (ST.error = a.projectError || String(e)), bus.paint("status", "viewport");
	} finally {
		if (my === seq) (ST.busy = false), bus.paint("status");
	}
}

// ---------- Extra renders: other sizes, the model view, pick and selection masks ----------
// Each has a signature of what it depends on; it is rendered again only when the signature changes.
// They run one at a time after the main render so the main preview is never delayed by them.
export const aux = {}; // name → { sig, out, busy }
const wanted = new Map(); // name → { sig, make }
let auxRunning = false;
export function want(name, sig, make) {
	if (aux[name]?.sig === sig) return aux[name].out;
	wanted.set(name, { sig, make });
	runAux();
	return aux[name]?.out ?? null; // the previous result stays on screen until the new one arrives
}
export function unwant(prefix) {
	for (const k of [...wanted.keys()]) if (k.startsWith(prefix)) wanted.delete(k);
	for (const k of Object.keys(aux)) if (k.startsWith(prefix)) (free(aux[k].out), delete aux[k]);
}
async function runAux() {
	if (auxRunning) return;
	auxRunning = true;
	try {
		while (wanted.size) {
			const [name, { sig, make }] = wanted.entries().next().value;
			wanted.delete(name);
			if (aux[name]?.sig === sig) continue;
			(aux[name] ??= {}).busy = true;
			bus.paint("auxbusy");
			try {
				const { doc, style, clip } = make();
				const out = await renderSet(doc, style, clip);
				free(aux[name].out);
				aux[name] = { sig, out, busy: false };
			} catch (e) {
				aux[name] = { sig, out: null, busy: false, error: String(e) };
			}
			invalidate();
			bus.paint("auxdone");
		}
	} finally {
		auxRunning = false;
	}
}
export const auxBusy = () => auxRunning;
const docSig = () => `${ST.cur}#${cur()?.rev ?? 0}`;
const styleSig = (extra = {}) => JSON.stringify({ ...ST.style, ...extra });

// Other sizes of the same clip, for the size comparison
export function sizeSet(res) {
	if (res === (ST.out?.meta.frame ?? -1) && ST.out?.assetId === ST.cur) return ST.out;
	const a = cur();
	if (!a) return null;
	return want(`size:${res}`, `${docSig()}|${styleSig({ res })}|${ST.clip}`, () => ({ doc: a.doc, style: { ...ST.style, res }, clip: ST.clip }));
}
// The model view's camera: its own size, and the sprite camera's direction and elevation. While a rotation is
// dragged in the model view, angle / elev hold the new direction until the button is released.
const modelOver = () => {
	const m = ST.modelCam;
	return { res: m.res ?? 256, angle: m.angle ?? styleNow("angle"), elev: m.elev ?? styleNow("elev") };
};
// Middle of the skeleton's bounding box (bone joints and tips), in model units
export function skeletonCenter(doc) {
	const pts = (doc.bones ?? []).flatMap((b) => [b.pos, b.tip].filter(Array.isArray));
	if (!pts.length) return [0, (doc.view?.size ?? 2) * 0.3, 0];
	const lo = [0, 1, 2].map((i) => Math.min(...pts.map((p) => p[i]))), hi = [0, 1, 2].map((i) => Math.max(...pts.map((p) => p[i])));
	return lo.map((v, i) => (v + hi[i]) / 2);
}
// Middle of the figure as drawn: the box around the rest pose seen from the front (x, y) and from the side (z, y),
// rendered small with the origin well inside the frame. Measured again after every edit; until a measurement of
// the current document arrives, the last one of the same asset is used.
const centers = new Map(); // asset id → { key, c }
let measuring = null;
export function bodyCenter(doc) {
	const key = docSig(), known = centers.get(ST.cur);
	if (known?.key !== key && measuring !== key) measureCenter(doc, key, ST.cur);
	return known?.c ?? null;
}
async function measureCenter(doc, key, id) {
	measuring = key;
	let c = null;
	try {
		const size = (doc.view?.size || 2) * 2, res = 96, piv = [0.5, 0.75], k = size / res;
		const d = { ...doc, view: { ...doc.view, size, pivot: piv } };
		const box = async (angle) => {
			const out = await renderSet(d, { ...ST.style, ...PLAIN, res, angle, elev: 0, projection: "ortho" }, null);
			let x0 = res, x1 = -1, y0 = res, y1 = -1;
			for (let y = 0; y < res; y++)
				for (let x = 0; x < res; x++)
					if ((pixelAt(out, "baked", 0, x, y)?.[3] ?? 0) > 127) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
			free(out);
			return x1 < 0 ? null : { u: ((x0 + x1 + 1) / 2 - piv[0] * res) * k, v: (piv[1] * res - (y0 + y1 + 1) / 2) * k };
		};
		const front = await box(0), side = await box(90);
		// front: u = x; side (angle 90): u = -z
		if (front && side) c = [front.u, (front.v + side.v) / 2, -side.u];
	} catch {}
	if (measuring === key) measuring = null;
	centers.set(id, { key, c: c ?? centers.get(id)?.c ?? null });
	bus.paint("viewport");
}
// The model view's camera. The sprite camera turns about the model origin (the ground point under the figure),
// which stays at view.pivot in every frame. The model view is a camera that circles the middle of the figure:
// it keeps that point at the middle of its frame; zoom and pan only frame the picture and never move that point.
// right / up: the screen directions in model space (as render.rs camera: rx(elev) · ry(-angle));
// project(p): a model point as a fraction of the frame (x right, y down).
export function modelCamera(doc) {
	const size = doc.view?.size || 1;
	const R = Math.PI / 180, a = -(ST.modelCam.angle ?? styleNow("angle")) * R, el = (ST.modelCam.elev ?? styleNow("elev")) * R;
	const ca = Math.cos(a), sa = Math.sin(a), ce = Math.cos(el), se = Math.sin(el);
	const right = [ca, 0, sa];
	const up = styleNow("projection") === "oblique" ? [se * sa, 1, -se * ca] : [se * sa, ce, -se * ca];
	const toward = [-ce * sa, se, ce * ca]; // toward the viewer
	const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
	const center = bodyCenter(doc) ?? skeletonCenter(doc);
	const pivot = [0.5 - dot(center, right) / size, 0.5 + dot(center, up) / size];
	return { size, right, up, toward, center, pivot, project: (p) => [pivot[0] + dot(p, right) / size, pivot[1] - dot(p, up) / size] };
}
export const modelViewDoc = (doc) => (doc.view ? { ...doc, view: { ...doc.view, pivot: modelCamera(doc).pivot } } : doc);
const targetSig = () => JSON.stringify(centers.get(ST.cur)?.c ?? null);
// Model view: the rest pose at a large size with its own camera
export function modelSet() {
	const a = cur();
	if (!a) return null;
	const { res, angle, elev, ...rest } = ST.style; // same key order whether the camera is set here or in ST.style
	const style = { ...rest, ...modelOver() };
	return want("model", `${docSig()}|${JSON.stringify(style)}|${targetSig()}`, () => ({ doc: modelViewDoc(a.doc), style, clip: null }));
}
// A copy of the document in which chosen shapes get marker materials, rendered to find those shapes in the image.
// The engine stores at most 32 materials, so a pass marks only as many shapes as there are free ids.
function markedDoc(doc, shapeIdx) {
	const d = structuredClone(doc);
	const names = Object.keys(d.materials);
	const marks = {};
	const mark = (si, name) => {
		d.shapes[si].material = name;
		delete d.shapes[si].region;
		marks[name] = si;
	};
	if (names.length >= 32 && shapeIdx.length) {
		// no free id: one existing material is lent as the marker for this pass. The shapes that used it take
		// another material in the copy (their look does not matter here); references from clips stay valid.
		const lent = names.at(-1), other = names[0];
		for (const sh of d.shapes) {
			if (sh.material === lent) sh.material = other;
			if (sh.region?.material === lent) sh.region.material = other;
		}
		d.materials[lent] = { kind: "flat", color: "#ff00ff" };
		mark(shapeIdx[0], lent);
		return { d, marks };
	}
	shapeIdx.slice(0, 32 - names.length).forEach((si, i) => {
		const name = `~pick${String(i).padStart(2, "0")}`;
		d.materials[name] = { kind: "flat", color: "#ff00ff" };
		mark(si, name);
	});
	return { d, marks };
}
const PLAIN = { outline: "none", clean: false, stable: false, dither: 0, palette: [] };
function markPass(name, shapeIdx, styleOver, clip, model = false) {
	const a = cur();
	if (!a) return null;
	const style = { ...ST.style, ...styleOver, ...PLAIN };
	const doc = model ? modelViewDoc(a.doc) : a.doc;
	let marks = null;
	const out = want(name, `${docSig()}|${JSON.stringify(style)}|${clip}|${shapeIdx.join(",")}|${model ? targetSig() : ""}`, () => {
		const m = markedDoc(doc, shapeIdx);
		return { doc: m.d, style, clip };
	});
	if (out) marks = markedDoc(doc, shapeIdx).marks;
	return out ? { out, marks } : null;
}
// Pixels of one shape in the main view or the model view (for the selection outline)
export function selectionMask(where, shape) {
	const model = where === "model";
	return markPass(`mask:${where}`, [shape], model ? modelOver() : {}, model ? null : ST.clip, model);
}

// ---------- Reading pixels of a channel ----------
function pixels(out, channel) {
	if (out.px[channel]) return out.px[channel];
	const im = out.images[channel];
	if (!im) return null;
	const c = new OffscreenCanvas(im.width, im.height);
	const g = c.getContext("2d", { willReadFrequently: true });
	g.drawImage(im, 0, 0);
	return (out.px[channel] = g.getImageData(0, 0, im.width, im.height));
}
export function pixelAt(out, channel, frame, x, y) {
	const px = pixels(out, channel), res = out.meta.frame;
	if (!px || x < 0 || y < 0 || x >= res || y >= res) return null;
	const sx = (frame % out.meta.sheet.cols) * res + x, sy = Math.floor(frame / out.meta.sheet.cols) * res + y;
	const i = (sy * px.width + sx) * 4;
	return [px.data[i], px.data[i + 1], px.data[i + 2], px.data[i + 3]];
}
// Material under a pixel: the material channel stores the id in red
export function materialAt(out, frame, x, y) {
	const p = pixelAt(out, "material", frame, x, y);
	if (!p || p[3] < 128) return null;
	return out.meta.materials[p[0]] ?? null;
}
// Shape under a pixel. The material narrows the candidates; when several shapes share it, a marked render tells them apart.
export async function shapeAt(where, frame, x, y) {
	const model = where === "model";
	const base = model ? aux.model?.out : ST.out;
	const a = cur();
	if (!base || !a) return null;
	const mat = materialAt(base, frame, x, y);
	if (!mat) return null;
	const cand = a.doc.shapes.map((s, i) => (s.material === mat.name || s.region?.material === mat.name ? i : -1)).filter((i) => i >= 0);
	if (cand.length <= 1) return cand[0] ?? null;
	const style = { ...ST.style, ...(model ? modelOver() : {}), ...PLAIN };
	const doc = model ? modelViewDoc(a.doc) : a.doc;
	const free = Math.max(1, 32 - Object.keys(a.doc.materials).length);
	for (let off = 0; off < cand.length; off += free) {
		const part = cand.slice(off, off + free);
		const { d, marks } = markedDoc(doc, part);
		const out = await renderSet(d, style, model ? null : ST.clip);
		const hit = materialAt(out, Math.min(frame, out.meta.frames - 1), x, y);
		free_(out);
		if (hit && marks[hit.name] !== undefined) return marks[hit.name];
	}
	return cand[0];
}
const free_ = free;

// ---------- Thumbnails ----------
const thumbs = new Map(); // asset id → { sig, url }
const thumbQueue = [];
let thumbBusy = false;
export function thumb(a) {
	const sig = a.saved?.length + ":" + (a.rev ?? 0);
	const hit = thumbs.get(a.id);
	if (hit?.sig === sig) return hit.url;
	if (!thumbQueue.includes(a)) thumbQueue.push(a);
	pumpThumbs();
	return hit?.url ?? null;
}
async function pumpThumbs() {
	if (thumbBusy) return;
	thumbBusy = true;
	while (thumbQueue.length) {
		const a = thumbQueue.shift();
		const sig = a.saved?.length + ":" + (a.rev ?? 0);
		try {
			const buf = new Uint8Array(await invoke("engine_render", { asset: JSON.stringify(a.doc), style: { res: 32 }, clip: null }));
			const n = new DataView(buf.buffer, buf.byteOffset).getUint32(0, true);
			const meta = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + n)));
			const [off, len] = meta.images.baked;
			const old = thumbs.get(a.id)?.url;
			thumbs.set(a.id, { sig, url: URL.createObjectURL(new Blob([buf.subarray(4 + n + off, 4 + n + off + len)], { type: "image/png" })) });
			if (old) URL.revokeObjectURL(old);
		} catch {
			thumbs.set(a.id, { sig, url: thumbs.get(a.id)?.url ?? null });
		}
		bus.paint("thumbs");
	}
	thumbBusy = false;
}

// ---------- Drawing ----------
export const hex3 = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
export let pointer = null; // pointer position in frame pixels of the main pane (for "follow pointer" lights)
export const setPointer = (p) => (pointer = p);
export function activeLights(res, now) {
	const L = [];
	for (const l of ST.lights) {
		if (!l.on) continue;
		const color = hex3(l.color);
		if (l.kind === "dir") L.push({ kind: "dir", dir: l.dir, color, intensity: l.intensity });
		else {
			const [x, y] = lightPos(l, res, now);
			L.push({ kind: l.kind, pos: [x, y, l.pos[2] * res], dir: l.dir ?? [0, 0, 1], cone: l.cone ?? 0.8, color, intensity: l.intensity, radius: l.radius * res });
		}
	}
	return L;
}
// Where a point or spot light is now, in frame pixels
export function lightPos(l, res, now) {
	if (l.follow && pointer) return [pointer[0] * res, pointer[1] * res];
	if (l.orbit) return [res / 2 + Math.cos(now / 900) * res * 0.45, res * 0.5 + Math.sin(now / 900) * res * 0.35];
	return [l.pos[0] * res, l.pos[1] * res];
}
const env = () => ({ ...DEFAULT_ENV, ambient: hex3(ST.env.ambient), ambientLevel: ST.env.ambientLevel, tint: ST.env.tint, shadowSteps: ST.env.shadows ? 10 : 0 });
// Draws one frame of a channel into a 2D canvas of the frame's own size (CSS scales it with nearest sampling)
export function drawFrame(cv, out, frame, channel, now) {
	const res = out.meta.frame, r = renderer();
	if (glcv.width !== res || glcv.height !== res) (glcv.width = res), (glcv.height = res);
	if (cv.width !== res || cv.height !== res) (cv.width = res), (cv.height = res);
	const f = Math.min(frame, out.meta.frames - 1);
	r.begin(res, res, [0, 0, 0, 0]);
	if (channel === "lit") r.draw(out.set, f, 0, 0, { lights: activeLights(res, now), env: env() });
	else if (channel in MODES) r.draw(out.set, f, 0, 0, { mode: MODES[channel] });
	else r.drawTex(out.set, channel, f, 0, 0);
	r.present(res, res);
	const g = cv.getContext("2d");
	g.clearRect(0, 0, res, res);
	g.drawImage(glcv, 0, 0);
}
// The whole sheet of a channel as stored (export preview)
export function drawSheet(cv, out, channel) {
	const im = out.images[channel === "lit" ? "baked" : channel] ?? out.images.baked;
	if (cv.width !== im.width || cv.height !== im.height) (cv.width = im.width), (cv.height = im.height);
	const g = cv.getContext("2d");
	g.clearRect(0, 0, im.width, im.height);
	g.drawImage(im, 0, 0);
}

// ---------- Playback clock ----------
let clock = 0, lastNow = 0, raf = 0, dirty = true;
const drawers = new Set(); // functions (now) that draw the visible panes
export const addDrawer = (fn) => (drawers.add(fn), () => drawers.delete(fn));
export const invalidate = () => (dirty = true);
export function seek(f, { pause = true } = {}) {
	const n = ST.out?.meta.frames ?? 1;
	ST.frame = Math.max(0, Math.min(n - 1, Math.round(f)));
	clock = ST.frame;
	const was = ST.playing;
	if (pause) ST.playing = false;
	invalidate();
	bus.paint("playhead", was !== ST.playing && "transport");
}
export function setPlaying(p) {
	ST.playing = p;
	clock = ST.frame;
	// a clip that does not loop restarts from the first frame when it is played from its end
	if (p && ST.out && ST.out.meta.clip?.loop === false && ST.frame >= ST.out.meta.frames - 1) (clock = 0), (ST.frame = 0);
	bus.paint("transport", "playhead");
}
export const resetClock = () => ((clock = 0), (ST.frame = 0));
const litShown = () => {
	const l = layoutNow();
	return l === "maps" || ST.view === "lit" || (l === "split" && ST.viewB === "lit");
};
function tick(now) {
	raf = requestAnimationFrame(tick);
	const m = ST.out?.meta;
	const dt = Math.min(100, now - lastNow);
	lastNow = now;
	if (m && ST.playing && m.frames > 1) {
		clock += (dt / 1000) * 60 * ST.speed;
		const f = Math.floor(clock);
		// a clip that does not loop holds its last frame for 24 frames, then starts again
		const next = m.clip?.loop === false ? (f >= m.frames + 24 ? ((clock = 0), 0) : Math.min(f, m.frames - 1)) : f % m.frames;
		if (next !== ST.frame) (ST.frame = next), (dirty = true), bus.paint("playhead");
	}
	// moving lights change the lit view every frame
	if (!dirty && litShown() && ST.lights.some((l) => l.on && l.kind !== "dir" && (l.orbit || l.follow))) dirty = true;
	if (!dirty) return;
	dirty = false;
	const t0 = performance.now();
	for (const fn of drawers) fn(now);
	// time to draw one viewport frame, and the gap between animation frames (the display's pace when nothing stalls)
	const ms = performance.now() - t0;
	perf.draw += ms, (perf.drawMax = Math.max(perf.drawMax, ms)), (perf.gap += dt), (perf.gapMax = Math.max(perf.gapMax, dt)), perf.frames++;
}
export function startLoop() {
	cancelAnimationFrame(raf);
	raf = requestAnimationFrame(tick);
}
export { SIZES };
