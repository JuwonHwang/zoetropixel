import { test } from "node:test";
import assert from "node:assert/strict";
import { buildModel, renderSheet, restHeight, render } from "../src/app/voxel.js";
import { voxelMesh } from "../src/app/voxel3d.js";

const PAL = ["#1b1726", "#4fd1c5", "#f5f1e8"];
// body 4×8×4 + head 2×2×2 (child of body), 2-frame head-nod animation
const build = (k) => {
	const b = k.part("body", { pivot: [0, 0, 0] });
	b.box([-2, 0, -2], [1, 7, 1], k.c(1));
	const h = k.part("head", { pivot: [0, 8, 0], parent: "body" });
	h.box([-1, 8, -1], [0, 9, 0], "#f5f1e8");
	k.anim("idle", { frames: 2, fps: 4 }, (t) => ({ head: { move: [0, t < 0.5 ? 0 : 1, 0] } }));
};

test("buildModel: parts · colors (1-based) · animations", () => {
	const m = buildModel(build, PAL);
	assert.deepEqual(m.parts.map((p) => [p.name, p.voxels.length]), [["body", 128], ["head", 8]]);
	assert.deepEqual(m.colors, ["#4fd1c5", "#f5f1e8"]);
	assert.ok(m.parts[0].voxels.every((v) => v[3] === 1));
	assert.equal(m.anims.idle.frames.length, 2);
	assert.equal(restHeight(m), 10);
});

test("renderSheet: direction × frame in one row, frame cropped to painted area", () => {
	const m = buildModel(build, PAL);
	const s = renderSheet(m, { angles: [0, 45, 90], elev: 30, height: 10, anims: ["idle"], palette: PAL, outline: PAL[0] });
	assert.equal(s.meta.frames, 6);
	assert.deepEqual(s.meta.tags.map((t) => t.name), ["idle_s", "idle_sw", "idle_w"]);
	assert.equal(s.width, s.meta.w * 6);
	// top/bottom rows and left/right columns all have painted pixels (no margin)
	const at = (x, y) => s.data[(y * s.width + x) * 4 + 3];
	const row = (y) => Array.from({ length: s.width }, (_, x) => at(x, y)).some(Boolean);
	const col = (x) => Array.from({ length: s.height }, (_, y) => at(x, y)).some(Boolean);
	assert.ok(row(0) && row(s.height - 1));
	assert.ok([0, ...Array.from({ length: 6 }, (_, i) => i * s.meta.w)].some(col));
	// no larger than a single front view (not the loose box-corner bounds)
	const one = render(m, { angle: 45, elev: 30, scale: 1, palette: PAL, outline: PAL[0] });
	assert.ok(s.meta.w <= one.w);
});

test("voxelMesh: exposed faces only, follows the pose", () => {
	const m = buildModel(build, PAL);
	const rest = voxelMesh(m);
	// body 4×8×4 surface (16·2 + 32·4 = 160) + head 2×2×2 (24) = 184 faces = 368 triangles
	assert.equal(rest.count / 3, 368);
	assert.deepEqual(rest.hi, [2, 10, 2]);
	const up = voxelMesh(m, { head: { move: [0, 1, 0] } });
	assert.deepEqual(up.hi, [2, 11, 2]);
});

test("voxel edits: writes the edits block at the end of model.mjs and reads it back", async () => {
	const { withEdits } = await import("../src/app/voxel.js");
	const src = `export default function build(k) {\n\tk.part("body").box([0, 0, 0], [1, 1, 1], "#112233");\n}\n`;
	const a = withEdits(src, [["body", 0, 0, 0, "#ff0000"], ["body", 1, 1, 1, null], ["body", 0, 2, 0, "#00ff00"], ["gone", 0, 0, 0, "#000000"]]);
	const b = withEdits(a, [["body", 0, 2, 0, "#00ff00"]]);
	assert.equal(b.match(/export const edits/g).length, 1, "only one block");
	assert.equal(withEdits(b, []), src, "empty list restores the original source");
	const mod = await import(`data:text/javascript,${encodeURIComponent(a)}`);
	const m = buildModel(mod.default, [], mod.edits);
	const vox = new Map(m.parts[0].voxels.map((v) => [v.slice(0, 3).join(), m.colors[v[3] - 1]]));
	assert.equal(vox.get("0,0,0"), "#ff0000", "Paint");
	assert.equal(vox.has("1,1,1"), false, "Delete");
	assert.equal(vox.get("0,2,0"), "#00ff00", "Add");
	assert.equal(vox.size, 8, "8 cells - 1 + 1");
	assert.deepEqual(m.skipped.map((e) => e[0]), ["gone"], "missing parts are skipped");
});

test("renderers: every method renders at the same size", async () => {
	const { RENDERERS } = await import("../src/app/voxel.js");
	const m = buildModel((k) => {
		const b = k.part("body", { pivot: [0, 4, 0] });
		b.box([-2, 0, -1], [2, 6, 1], "#3f4a8a");
		k.part("head", { pivot: [0, 7, 0], parent: "body" }).ellipsoid([0, 8.5, 0], [2, 2, 2], "#f2c79b");
	}, []);
	const pal = ["#1b1726", "#2b2f5c", "#3f4a8a", "#5b6fb8", "#f2c79b", "#b07a45"];
	const base = render(m, { angle: 45, elev: 30, palette: pal, outline: pal[0] });
	for (const r of RENDERERS) {
		const im = render(m, { angle: 45, elev: 30, palette: pal, outline: pal[0], style: r.id });
		assert.equal(`${im.w}x${im.h}`, `${base.w}x${base.h}`, r.id);
		assert.ok(im.data.some((x, i) => i % 4 === 3 && x), `${r.id} is empty`);
	}
});

test("sheet: albedo and normal map match the color sheet in layout and size", () => {
	const m = buildModel((k) => {
		k.part("body").box([-2, 0, -1], [2, 6, 1], "#3f4a8a");
	}, []);
	const pal = ["#1b1726", "#2b2f5c", "#3f4a8a", "#5b6fb8"];
	const s = renderSheet(m, { angles: [0, 90], elev: 30, height: 7, anims: [], palette: pal, outline: pal[0], maps: true });
	assert.equal(s.albedo.length, s.data.length);
	assert.equal(s.normal.length, s.data.length);
	for (let i = 3; i < s.data.length; i += 4) assert.equal(!!s.albedo[i], !!s.data[i], "same transparent pixels");
	// center pixel of the front face (z+) points out of the screen: high blue
	const w = s.meta.w, x = Math.floor(w / 2), y = Math.floor(s.meta.h / 2), i = (y * s.width + x) * 4;
	assert.ok(s.normal[i + 2] > 200, `blue ${s.normal[i + 2]}`);
	// albedo has only the part's own palette color (excluding outline)
	const cols = new Set();
	for (let j = 0; j < s.albedo.length; j += 4) if (s.albedo[j + 3]) cols.add(s.albedo.slice(j, j + 3).join());
	assert.deepEqual([...cols].sort(), ["27,23,38", "63,74,138"].sort());
});

test("baked light direction · custom options object", () => {
	const m = buildModel((k) => {
		k.part("body").box([-3, 0, -3], [3, 6, 3], "#3f4a8a");
	}, []);
	const pal = ["#1b1726", "#2b2f5c", "#3f4a8a", "#5b6fb8"];
	const base = { angle: 45, elev: 30, scale: 1, palette: pal, outline: pal[0] };
	const a = render(m, base), same = render(m, { ...base, lightDir: [-0.45, 0.45, 0.771] });
	assert.deepEqual([...same.data], [...a.data], "default direction gives the same image");
	const b = render(m, { ...base, lightDir: [0.9, 0, 0.3] });
	assert.notDeepEqual([...b.data], [...a.data], "moving the light to the right changes shading");
	const flat = render(m, { ...base, lightDir: false });
	const body = new Set();
	for (let i = 0; i < flat.data.length; i += 4) if (flat.data[i + 3] && flat.data.slice(i, i + 3).join() !== "27,23,38") body.add(flat.data.slice(i, i + 3).join());
	assert.deepEqual([...body], ["63,74,138"], "with light off, the body is one flat color");
	const preset = render(m, { ...base, style: "bands" }), obj = render(m, { ...base, style: { bands: 3 } });
	assert.deepEqual([...obj.data], [...preset.data], "an options object equal to an id gives the same image");
});

test("duration/fps overrides: frame count = duration × fps", () => {
	const build = (k) => {
		k.part("body").box([0, 0, 0], [2, 4, 2], "#3f4a8a");
		k.anim("walk", { frames: 4, fps: 8 }, (t) => ({ body: { rot: [t * 90, 0, 0] } }));
		k.anim("idle", { frames: 2, fps: 4 }, () => ({}));
	};
	const a = buildModel(build, []);
	assert.equal(a.anims.walk.frames.length, 4);
	const b = buildModel(build, [], [], { fps: 16, per: { idle: { sec: 1.5, fps: 2 } } });
	assert.equal(b.anims.walk.fps, 16);
	assert.equal(b.anims.walk.frames.length, 8, "duration stays 0.5 s; at 16 fps that is 8 frames");
	assert.equal(b.anims.idle.fps, 2, "per-animation fps takes precedence over the global value");
	assert.equal(b.anims.idle.frames.length, 3, "1.5 s × 2 fps");
	assert.deepEqual(b.anims.walk.frames[2].body.rot, [22.5, 0, 0], "resampled at t = 2/8");
});

test("new animation: k.anim name and desc are kept on the model", () => {
	const m = buildModel((k) => {
		k.part("body").box([0, 0, 0], [2, 4, 2], "#3f4a8a");
		k.anim("spin_slash", { frames: 4, fps: 8, name: "Spin Slash", desc: "Slashes while spinning a full turn." }, (t) => ({ body: { rot: [0, t * 360, 0] } }));
		k.anim("idle", { frames: 2, fps: 4 }, () => ({}));
	}, []);
	assert.equal(m.anims.spin_slash.name, "Spin Slash");
	assert.equal(m.anims.spin_slash.desc, "Slashes while spinning a full turn.");
	assert.equal(m.anims.idle.name, undefined);
});

test("preview sheet: first frames only, frame box fits every pose of the chosen animations", () => {
	const m = buildModel((k) => {
		k.part("body").box([0, 0, 0], [2, 4, 2], "#3f4a8a");
		k.anim("idle", { frames: 2, fps: 4 }, () => ({}));
		k.anim("walk", { frames: 4, fps: 8 }, (t) => ({ body: { move: [0, Math.round(t * 6), 0] } }));
	}, []);
	const opt = { angles: [0, 90], elev: 30, height: 8, palette: [], outline: null };
	const full = renderSheet(m, { ...opt, anims: ["idle", "walk"] });
	const pv = renderSheet(m, { ...opt, anims: ["idle"], firstFrame: true, boxAnims: ["idle", "walk"] });
	assert.equal(pv.meta.frames, 2, "one image per direction");
	assert.ok(pv.meta.w >= full.meta.w && pv.meta.h >= full.meta.h, `${pv.meta.w}x${pv.meta.h} >= ${full.meta.w}x${full.meta.h}`);
	const alone = renderSheet(m, { ...opt, anims: ["idle"], firstFrame: true, boxAnims: ["idle", "walk"] });
	const walk = renderSheet(m, { ...opt, anims: ["walk"], firstFrame: true, boxAnims: ["idle", "walk"] });
	assert.deepEqual([alone.meta.w, alone.meta.h], [walk.meta.w, walk.meta.h], "same frame box across animation changes");
});
