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
		lathe: (profile, o = {}) => ({ type: "lathe", profile, round: o.round ?? 0, smooth: o.smooth ?? 0 }),
		extrude: (points, depth, o = {}) => ({ type: "extrude", points, depth, round: o.round ?? 0, bevel: o.bevel ?? 0, smooth: o.smooth ?? 0 }),
		spring(bone, o = {}) {
			A.springs.push({ bone, ...o });
			return k;
		},
		ik(name, upper, lower, pole, end) {
			A.ik.push({ name, upper, lower, ...(pole ? { pole } : {}), ...(end ? { end } : {}) });
			return k;
		},
		// clip(name, { duration, loop, on, desc, osc, hitstops, smears, trails, bursts }, [key(t, pose, { ease, ik }), ...])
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
