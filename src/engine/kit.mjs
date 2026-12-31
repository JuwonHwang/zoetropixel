// Authoring kit for engine assets. An asset script calls these helpers and returns the asset document (plain JSON)
// that the Rust engine reads. No DOM access: shared by the app, the agent's node tools and the asset build script.
// Coordinates: rest model space, y up (ground at 0), z+ front, x+ screen right seen from the front.

export function createKit(name, opt = {}) {
	const A = { name, desc: opt.desc ?? "", view: { size: opt.size ?? 3, pivot: opt.pivot ?? [0.5, 0.9] }, bones: [], materials: {}, groups: {}, shapes: [], springs: [], ik: [], clips: {}, style: opt.style ?? {} };
	const k = {
		asset: A,
		// bone(name, joint position, { parent, tip, lod: [[res, scale], ...] })
		bone(name, pos, o = {}) {
			A.bones.push({ name, pos, ...(o.parent ? { parent: o.parent } : {}), ...(o.tip ? { tip: o.tip } : {}), ...(o.lod ? { lod_scale: o.lod } : {}) });
			return name;
		},
		// mat(name, kind, "#rrggbb", { ramp, base, emission, gloss, outline, dither, round, shadow_hue, light_hue, contrast })
		mat(name, kind, color, o = {}) {
			A.materials[name] = { kind, color, ...o };
			return name;
		},
		group(name, blend) {
			A.groups[name] = { blend };
			return name;
		},
		// shape(bone, material, prim, { group, part, pos, rot, scale, op, blend, mirror, repeat, lod, min_px, priority, landmark, pattern, region, bend, twist, inflate, name })
		shape(bone, material, prim, o = {}) {
			A.shapes.push({ bone, material, prim, ...o });
			return k;
		},
		sphere: (r) => ({ type: "sphere", r }),
		ell: (rx, ry, rz) => ({ type: "ellipsoid", r: [rx, ry, rz] }),
		box: (x, y, z, round = 0) => ({ type: "box", size: [x, y, z], round }),
		cap: (a, b, ra, rb = ra) => ({ type: "capsule", a, b, ra, rb }),
		cone: (h, r1, r2, round = 0) => ({ type: "cone", h, r1, r2, round }),
		torus: (r, tube) => ({ type: "torus", r, tube }),
		bez: (a, b, c, ra, rb = ra) => ({ type: "bezier", a, b, c, ra, rb }),
		lathe: (profile, o = {}) => ({ type: "lathe", profile, round: o.round ?? 0, smooth: o.smooth ?? 0, ...(o.depth_ratio != null ? { depth_ratio: o.depth_ratio } : {}) }),
		// Rest-space dimensions. The two profiles overlap at the waist so the spine can bend.
		torso({ hips, chest, material, group = "body", center = [0, 0, 0], height, shoulder, waist, pelvis, depth = 0.65 }) {
			if (![height, shoulder, waist, pelvis].every(v => Number.isFinite(v) && v > 0) || !(depth >= 0.1 && depth <= 10))
				throw new Error("torso requires positive height and full widths, and a depth ratio from 0.1 to 10");
			const section = (bone, rows) => k.shape(bone, material,
				k.lathe(rows.map(([width, y]) => [width / 2, y * height]), { smooth: 2, depth_ratio: depth }),
				{ group, pos: [...center] });
			section(hips, [[0, 0], [pelvis * .8, .07], [pelvis, .2], [waist, .39], [waist * .8, .45], [0, .46]]);
			section(chest, [[0, .3], [waist * .88, .34], [waist, .4], [shoulder * .84, .69], [shoulder, .85], [shoulder * .86, .92], [shoulder * .36, .99], [0, 1]]);
			return k;
		},
		// One screen-space mask per material, all sharing a projected anchor.
		pixelMark(bone, part, pos, rows, colors, { lod = [1, 48], rot = [0, 0, 0], radius = 0.03 } = {}) {
			const w = rows[0]?.length, h = rows.length;
			if (!w || w > 32 || h > 32 || rows.some(row => row.length !== w || /[^!-~]/.test(row)))
				throw new Error("pixelMark needs equal-width printable ASCII rows up to 32x32");
			const symbols = [...new Set(rows.join(""))].filter(c => c !== ".");
			if (!symbols.length || symbols.some(c => !Object.hasOwn(colors, c) || !Object.hasOwn(A.materials, colors[c])))
				throw new Error("pixelMark needs a defined material for each non-dot symbol");
			for (const c of symbols) {
				const landmark_mask = rows.map(row => [...row].map(x => x === c ? "#" : ".").join(""));
				k.shape(bone, colors[c], k.sphere(radius), { pos, rot, part, group: part, lod, landmark: [w, h], landmark_max: lod[1], landmark_mask });
			}
			return k;
		},
		extrude: (points, depth, o = {}) => ({ type: "extrude", points, depth, round: o.round ?? 0, bevel: o.bevel ?? 0, smooth: o.smooth ?? 0 }),
		spring(bone, o = {}) {
			A.springs.push({ bone, ...o });
			return k;
		},
		ik(name, upper, lower, pole, end) {
			A.ik.push({ name, upper, lower, ...(pole ? { pole } : {}), ...(end ? { end } : {}) });
			return k;
		},
		// clip(name, { duration, loop, on, desc, osc, smears }, [key(t, pose, { ease, ik }), ...])
		clip(name, o, keys) {
			A.clips[name] = { loop: true, ...o, keys };
			return k;
		},
		key: (t, pose = {}, o = {}) => ({ t, pose, ...(o.ease ? { ease: o.ease } : {}), ...(o.ik ? { ik: o.ik } : {}) }),
	};
	return k;
}

// Pose helpers: r(x, y, z) = rotation, m(x, y, z) = move, with(...) merges
export const r = (x = 0, y = 0, z = 0) => ({ rot: [x, y, z] });
export const m = (x = 0, y = 0, z = 0) => ({ pos: [x, y, z] });
export const rm = (rot, pos) => ({ rot, pos });
export const st = (s) => ({ stretch: s });

// Checks an asset document for the mistakes the engine would reject; returns a list of messages
export function checkAsset(A) {
	const out = [];
	const bones = new Set();
	for (const b of A.bones ?? []) {
		if (bones.has(b.name)) out.push(`duplicate bone ${b.name}`);
		if (b.parent && !bones.has(b.parent)) out.push(`bone ${b.name}: parent ${b.parent} must be defined before it`);
		bones.add(b.name);
	}
	for (const [i, s] of (A.shapes ?? []).entries()) {
		if (s.prim?.type === "lathe" && s.prim.depth_ratio != null && !(s.prim.depth_ratio >= 0.1 && s.prim.depth_ratio <= 10))
			out.push(`shape ${i}: lathe depth_ratio must be between 0.1 and 10`);
		if (s.landmark_mask != null) {
			const [w, h] = s.landmark ?? [];
			if (!Array.isArray(s.landmark_mask) || !(w >= 1 && w <= 32 && h >= 1 && h <= 32) || s.landmark_mask.length !== h ||
				s.landmark_mask.some(row => typeof row !== "string" || row.length !== w || /[^#.]/.test(row)))
				out.push(`shape ${i}: landmark_mask must match landmark dimensions (1..32) and contain only # or .`);
		}
		if (!bones.has(s.bone)) out.push(`shape ${s.name ?? i}: bone ${s.bone} does not exist`);
		if (!A.materials?.[s.material]) out.push(`shape ${s.name ?? i}: material ${s.material} does not exist`);
		if (s.region && !A.materials?.[s.region.material]) out.push(`shape ${s.name ?? i}: region material ${s.region.material} does not exist`);
	}
	for (const [n, c] of Object.entries(A.clips ?? {})) {
		if (!(c.duration > 0)) out.push(`clip ${n}: duration must be positive`);
		for (const key of c.keys ?? []) for (const b of Object.keys(key.pose ?? {})) if (!bones.has(b)) out.push(`clip ${n}: bone ${b} does not exist`);
	}
	return out;
}
