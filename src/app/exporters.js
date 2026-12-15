// Version sprite sheet → game files (.pix · PNG sheet + JSON · GIF). UI-agnostic: works on pixel arrays only
import * as gifenc from "gifenc";
import { t } from "../i18n/i18n.js";
import { framePos, packCols, sheetSize } from "./sheet.js";

// gifenc loads as CommonJS in Node (tests) and as ESM in Vite
const GIFEncoder = gifenc.GIFEncoder ?? gifenc.default.GIFEncoder;

// sheet: { w, h, ms[], tags[{name, from, to}], rgba (Uint8ClampedArray, frames side by side) }
// Collects frames in chosen anim × direction (s · sw · w … names) order. Frame numbers start at 0
// No anims means a still: one frame per direction (first frame of its first tag), tag named after the direction
// dirs items are direction names or { key: sheet key, name: export name } (e.g. 75° as w)
// What a sheet tag says about its animation, carried into the export: the clip, the direction (export name and angle)
// and whether it loops. Sheets drawn before directions were recorded have no angle and carry nothing
const about = (t, clip, dir) => (t.angle === undefined ? {} : { clip, dir, angle: t.angle, loop: clip == null ? false : (t.loop ?? true) });
export function pickFrames(sheet, anims, dirs) {
	const frames = [];
	const tags = [];
	dirs = dirs.map((x) => (typeof x === "string" ? { key: x, name: x } : x));
	if (!anims.length) {
		for (const { key, name } of dirs) {
			const t = sheet.tags.find((x) => x.name.endsWith(`_${key}`));
			if (!t) continue;
			tags.push({ name, from: frames.length, to: frames.length, ...about(t, null, name) });
			frames.push({ src: t.from, ms: sheet.ms[t.from] ?? 100 });
		}
		return { frames, tags };
	}
	for (const a of anims) {
		for (const { key, name } of dirs) {
			const t = sheet.tags.find((x) => x.name === `${a}_${key}`);
			if (!t) continue;
			const from = frames.length;
			for (let i = t.from; i <= t.to; i++) frames.push({ src: i, ms: sheet.ms[i] ?? 100 });
			tags.push({ name: `${a}_${name}`, from, to: frames.length - 1, ...about(t, a, name) });
		}
	}
	return { frames, tags };
}

function pixel(sheet, frame, x, y) {
	const o = ((y * sheet.frames + frame) * sheet.w + x) * 4;
	return [sheet.rgba[o], sheet.rgba[o + 1], sheet.rgba[o + 2], sheet.rgba[o + 3]];
}
const hex = (n) => n.toString(16).padStart(2, "0");

// .pix color keys: one ASCII char other than '#', '.' or space
const KEYS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!$%&*+-/:;<=>?@^_~|,'\"`()[]{}\\";

export function toPix(sheet, sel) {
	const keyOf = new Map();
	const palette = [];
	const rows = sel.frames.map((f) => {
		const lines = [];
		for (let y = 0; y < sheet.h; y++) {
			let line = "";
			for (let x = 0; x < sheet.w; x++) {
				const [r, g, b, a] = pixel(sheet, f.src, x, y);
				if (a === 0) {
					line += ".";
					continue;
				}
				const c = `#${hex(r)}${hex(g)}${hex(b)}${a === 255 ? "" : hex(a)}`;
				if (!keyOf.has(c)) {
					if (palette.length >= KEYS.length) throw new Error(t("There are more than {n} colors, so the file cannot be written as .pix.", { n: KEYS.length }));
					keyOf.set(c, KEYS[palette.length]);
					palette.push(c);
				}
				line += keyOf.get(c);
			}
			lines.push(line);
		}
		return lines;
	});
	const out = [`size ${sheet.w} ${sheet.h}`, "palette", ". transparent", ...palette.map((c) => `${keyOf.get(c)} ${c}`)];
	for (const t of sel.tags) out.push(`tag ${t.name} ${t.from + 1} ${t.to + 1}`);
	sel.frames.forEach((f, i) => out.push(`frame ms=${f.ms}`, ...rows[i]));
	return `${out.join("\n")}\n`;
}

// Chosen frames as RGBA (scaled by `scale`): left to right, wrapping into rows so the image stays within SHEET_MAX (sheet.js)
const exportLayout = (sheet, n, scale) => ({ w: sheet.w * scale, h: sheet.h * scale, frames: n, cols: packCols(sheet.w * scale, n) });
export function stripRGBA(sheet, sel, scale = 1) {
	const L = exportLayout(sheet, sel.frames.length, scale);
	const { width: W, height: H } = sheetSize(L);
	const out = new Uint8ClampedArray(W * H * 4);
	sel.frames.forEach((f, i) => {
		const o = framePos(L, i);
		for (let y = 0; y < L.h; y++)
			for (let x = 0; x < L.w; x++) {
				const p = pixel(sheet, f.src, Math.floor(x / scale), Math.floor(y / scale));
				out.set(p, ((o.y + y) * W + o.x + x) * 4);
			}
	});
	return { w: W, h: H, rgba: out };
}

// Directions and animations of the exported frames: per animation its direction, frame range, frame count,
// frames per second, length of one pass and whether it repeats. Angles: 0 = facing the camera, 90 = facing screen left
function playback(sel) {
	const tags = sel.tags.filter((t) => t.dir !== undefined);
	if (!tags.length) return {};
	const directions = [];
	for (const t of tags) if (!directions.some((d) => d.key === t.dir)) directions.push({ key: t.dir, angle: t.angle });
	const animations = tags.map((t) => {
		const n = t.to - t.from + 1;
		let ms = 0;
		for (let i = t.from; i <= t.to; i++) ms += sel.frames[i].ms;
		return { name: t.name, clip: t.clip, direction: t.dir, angle: t.angle, from: t.from, to: t.to, frames: n, fps: t.clip == null ? 0 : +((n * 1000) / ms).toFixed(3), durationMs: t.clip == null ? 0 : Math.round(ms), loop: t.loop };
	});
	return { directions, animations };
}
// Where the model's origin (the point between the feet) lies in every frame, in pixels from the frame's top-left, and the
// model units one frame side spans. Sheets the engine drew carry both; the engine may move the origin from the asset's
// view.pivot so that the figure stays inside the frame at the sheet's view angle (engine framing.rs).
const origin = (sheet) => (sheet.engine?.pivot ? { pivot: sheet.engine.pivot, ...(sheet.engine.span ? { span: sheet.engine.span } : {}) } : {});
export function sheetJson(sheet, sel, image, maps = {}) {
	return `${JSON.stringify(
		{
			image,
			...(maps.albedo ? { albedo: maps.albedo } : {}),
			...(maps.normal ? { normal: maps.normal, normalSpace: "x right · y up · z out of screen (OpenGL · Godot convention)" } : {}),
			frameWidth: sheet.w,
			frameHeight: sheet.h,
			...origin(sheet),
			frames: sel.frames.map((f, i) => ({ ...framePos(exportLayout(sheet, sel.frames.length, 1), i), ms: f.ms })),
			tags: sel.tags.map((t) => ({ name: t.name, from: t.from, to: t.to })),
			...playback(sel),
		},
		null,
		"\t",
	)}\n`;
}

// Pixel art has few colors: use the exact palette without quantizing, with index 0 transparent
export function toGif(sheet, sel, scale) {
	const colors = new Map([["t", 0]]);
	const palette = [[0, 0, 0]];
	const W = sheet.w * scale;
	const H = sheet.h * scale;
	const enc = GIFEncoder();
	const indexed = sel.frames.map((f) => {
		const idx = new Uint8Array(W * H);
		for (let y = 0; y < H; y++)
			for (let x = 0; x < W; x++) {
				const [r, g, b, a] = pixel(sheet, f.src, Math.floor(x / scale), Math.floor(y / scale));
				if (a < 128) continue;
				const k = `${r},${g},${b}`;
				if (!colors.has(k)) {
					if (palette.length >= 256) throw new Error(t("There are more than 255 colors, so the file cannot be written as GIF."));
					colors.set(k, palette.length);
					palette.push([r, g, b]);
				}
				idx[y * W + x] = colors.get(k);
			}
		return idx;
	});
	indexed.forEach((idx, i) => enc.writeFrame(idx, W, H, { palette, delay: sel.frames[i].ms, transparent: true, transparentIndex: 0, dispose: 2, repeat: 0 }));
	enc.finish();
	return enc.bytes();
}

// Godot 4 SpriteFrames (.tres): one animation per anim · direction tag. Frames are AtlasTextures cut from the horizontal sheet
// The sheet is wrapped in a CanvasTexture: nearest filtering keeps pixels crisp (texture_filter = 1), and the normal map goes in too if present.
// Image paths are file names next to the .tres (confirmed to load as relative paths in Godot 4.7)
export function toSpriteFrames(sheet, sel, { image, normal = null }) {
	const ext = [`[ext_resource type="Texture2D" path="${image}" id="1"]`];
	if (normal) ext.push(`[ext_resource type="Texture2D" path="${normal}" id="2"]`);
	const subs = [`[sub_resource type="CanvasTexture" id="sheet"]\ndiffuse_texture = ExtResource("1")${normal ? '\nnormal_texture = ExtResource("2")' : ""}\ntexture_filter = 1`];
	sel.frames.forEach((_, i) => subs.push(`[sub_resource type="AtlasTexture" id="f${i}"]\natlas = SubResource("sheet")\nregion = Rect2(${i * sheet.w}, 0, ${sheet.w}, ${sheet.h})`));
	// If frame durations differ within a tag, the first frame sets the base speed and the rest are multiples of it
	const anims = sel.tags.map((t) => {
		const base = sel.frames[t.from].ms || 100;
		const frames = [];
		for (let i = t.from; i <= t.to; i++) frames.push(`{\n"duration": ${+(sel.frames[i].ms / base).toFixed(4)},\n"texture": SubResource("f${i}")\n}`);
		return `{\n"frames": [${frames.join(", ")}],\n"loop": ${t.loop === false ? "false" : "true"},\n"name": &"${t.name}",\n"speed": ${+(1000 / base).toFixed(4)}\n}`;
	});
	// the origin as resource metadata: with AnimatedSprite2D.centered, offset = frame size / 2 - pivot puts it on the node
	const o = origin(sheet).pivot;
	const meta = o ? `\nmetadata/pivot = Vector2(${o[0]}, ${o[1]})` : "";
	return `[gd_resource type="SpriteFrames" load_steps=${ext.length + subs.length + 1} format=3]\n\n${ext.join("\n")}\n\n${subs.join("\n\n")}\n\n[resource]\nanimations = [${anims.join(", ")}]${meta}\n`;
}
