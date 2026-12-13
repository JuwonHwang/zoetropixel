// Tool the agent runs in its work folder: voxel or mesh model check · preview images (job.json method)
//   node tools/studio.mjs check            builds model.mjs and prints size · parts · animations · warnings
//   node tools/studio.mjs preview [anim]   writes a per-direction preview to preview.png (preview-<anim>.png for an animation)
import { readFileSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { buildAny, modelStats, render, restHeight, renderSheet } from "./voxel.js";

const job = JSON.parse(readFileSync("job.json", "utf8"));
const palette = job.palette?.length ? job.palette : null;
const outline = job.outline ?? (palette ? palette[0] : "#1b1726");
const style = job.renderer ?? "app"; // renderer id or a custom settings object
const lightDir = job.light ?? null;
// Fixed frame size {w, h} (px) or null (each frame fits its poses)
const cell = job.cell ?? null;
// Frames that reach past the fixed frame: rest pose plus every animation the model has. The plain renderer is enough (same silhouette)
function overflow(m) {
	const anims = Object.keys(m.anims);
	const angles = job.angles?.length ? job.angles : [0, 45, 90, 135, 180, 225, 270, 315];
	const opt = { angles, elev: job.elev ?? 30, height: job.height ?? restHeight(m), palette, outline, cell };
	return [...renderSheet(m, { ...opt, anims: [] }).meta.over, ...(anims.length ? renderSheet(m, { ...opt, anims }).meta.over : [])];
}
// one image per frame of a sheet
const sheetCells = (sheet) =>
	Array.from({ length: sheet.meta.frames }, (_, i) => {
		const data = new Uint8ClampedArray(sheet.meta.w * sheet.meta.h * 4);
		for (let y = 0; y < sheet.meta.h; y++) data.set(sheet.data.subarray((y * sheet.width + i * sheet.meta.w) * 4, (y * sheet.width + (i + 1) * sheet.meta.w) * 4), y * sheet.meta.w * 4);
		return { w: sheet.meta.w, h: sheet.meta.h, data };
	});

async function load() {
	const mod = await import(`${pathToFileURL(resolve("model.mjs")).href}?t=${Date.now()}`);
	if (typeof mod.default !== "function") throw new Error("model.mjs does not export default function build(k)");
	return buildAny(job.method ?? "voxel", mod.default, palette ?? [], mod.edits, job.frames ?? null);
}

// ---------- PNG ----------
const CRC = new Int32Array(256).map((_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c;
});
const crc = (b) => {
	let c = -1;
	for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
	return (c ^ -1) >>> 0;
};
function png(w, h, rgba) {
	const chunk = (type, data) => {
		const out = Buffer.alloc(12 + data.length);
		out.writeUInt32BE(data.length, 0);
		out.write(type, 4, "ascii");
		data.copy(out, 8);
		out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
		return out;
	};
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0);
	ihdr.writeUInt32BE(h, 4);
	ihdr.set([8, 6, 0, 0, 0], 8);
	const raw = Buffer.alloc((w * 4 + 1) * h);
	for (let y = 0; y < h; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

// Enlarge cells and lay them out in a grid on a grey background (easier to see)
function board(cells, cols, zoom) {
	const cw = Math.max(...cells.map((c) => c.w)), ch = Math.max(...cells.map((c) => c.h));
	const gap = 4;
	const rows = Math.ceil(cells.length / cols);
	const W = cols * (cw * zoom + gap) + gap, H = rows * (ch * zoom + gap) + gap;
	const out = new Uint8ClampedArray(W * H * 4);
	for (let i = 0; i < W * H; i++) out.set([96, 100, 112, 255], i * 4);
	cells.forEach((c, i) => {
		const ox = gap + (i % cols) * (cw * zoom + gap), oy = gap + Math.floor(i / cols) * (ch * zoom + gap);
		for (let y = 0; y < ch * zoom; y++)
			for (let x = 0; x < cw * zoom; x++) {
				const sx = Math.floor(x / zoom), sy = Math.floor(y / zoom);
				const k = ((oy + y) * W + ox + x) * 4;
				if (sx >= c.w || sy >= c.h) continue;
				const j = (sy * c.w + sx) * 4;
				if (c.data[j + 3]) out.set(c.data.subarray(j, j + 4), k);
				else out.set(((sx + sy) & 1) ? [140, 144, 156, 255] : [124, 128, 140, 255], k);
			}
	});
	return { W, H, out };
}

const [cmd, arg] = process.argv.slice(2);
try {
	const m = await load();
	const st = modelStats(m);
	if (cmd === "check" || !cmd) {
		const warn = [];
		const mesh = !!m.mesh, unit = mesh ? "units" : "cells", any = mesh ? st.triangles : st.voxels;
		if (!any) warn.push(mesh ? "There are no shapes" : "There are no voxels");
		// A voxel model has its own cell count (job.cells); a mesh model is measured in units of 1px
		const want = mesh ? job.height : (job.cells ?? job.height);
		if (want && Math.abs(st.size[1] - want) > Math.max(2, want * 0.15)) warn.push(`Height is ${st.size[1]} ${unit}. Make it about ${want} ${unit}${want === job.height ? ` to match the sprite height of ${want}px` : ` (job.json cells; the sprite is ${job.height}px)`}`);
		if (job.stage !== "model") for (const a of job.anims ?? []) if (!m.anims[a]) warn.push(`Animation "${a}" is missing`);
		for (const p of m.parts) if (!(mesh ? p.tris.length : p.voxels.length)) warn.push(`Part ${p.name} is empty`);
		if (m.skipped.length) warn.push(`edits refers to parts that do not exist: ${[...new Set(m.skipped.map((e) => e[0]))].join(", ")} (those cells were not applied. Move them to the new part names · coordinates)`);
		if (palette) {
			const off = m.colors.filter((c) => !palette.includes(c));
			if (off.length) warn.push(`Colors not in the palette: ${off.join(" ")} (they become the nearest palette color when drawn)`);
		}
		if (cell && any)
			for (const o of overflow(m)) warn.push(`${o.tag}: ${o.frames} frame(s) reach up to ${o.px}px past the fixed ${cell.w}×${cell.h}px frame and are cut off there. Keep this pose inside the frame (smaller swing · tucked limbs · less travel)`);
		console.log(JSON.stringify({ ...st, target: { height: job.height, elev: job.elev, angles: job.angles, anims: job.anims, frame: cell ? `${cell.w}×${cell.h}px (fixed)` : "auto" } }, null, 1));
		console.log(warn.length ? `Warnings:\n- ${warn.join("\n- ")}` : "No warnings");
	} else if (cmd === "preview") {
		const scale = job.height ? job.height / restHeight(m) : 1;
		const angles = job.angles?.length ? job.angles : [0, 45, 90, 135, 180, 225, 270, 315];
		const zoom = Math.max(2, Math.round(160 / Math.max(job.height ?? 32, 16)));
		if (arg) {
			if (!m.anims[arg]) throw new Error(`Animation "${arg}" is missing. Available animations: ${Object.keys(m.anims).join(", ") || "none"}`);
			const sheet = renderSheet(m, { angles, elev: job.elev ?? 30, height: job.height ?? restHeight(m), anims: [arg], palette, outline, style, lightDir, cell });
			const n = m.anims[arg].frames.length;
			const cells = sheetCells(sheet);
			const b = board(cells, n, zoom);
			writeFileSync(`preview-${arg}.png`, png(b.W, b.H, b.out));
			console.log(`preview-${arg}.png: rows = directions (${angles.join("°, ")}°), columns = ${n} frames, zoomed ${zoom}x`);
		} else {
			// with a fixed frame, each image is that frame (anything outside it is cut off, as in the app)
			const cells = cell ? sheetCells(renderSheet(m, { angles, elev: job.elev ?? 30, height: job.height ?? restHeight(m), anims: [], palette, outline, style, lightDir, cell })) : angles.map((a) => render(m, { angle: a, elev: job.elev ?? 30, scale, palette, outline, style, lightDir }));
			const b = board(cells, Math.min(8, angles.length), zoom);
			writeFileSync("preview.png", png(b.W, b.H, b.out));
			console.log(`preview.png: rest pose, directions ${angles.join("°, ")}° (0 = front, 90 = facing screen left), view angle ${job.elev ?? 30}°, height ${job.height}px${cell ? `, fixed frame ${cell.w}×${cell.h}px` : ""}, zoomed ${zoom}x`);
		}
	} else throw new Error(`Unknown command: ${cmd} (check · preview [anim])`);
} catch (e) {
	console.error(`Error: ${e.message}`);
	process.exit(1);
}
