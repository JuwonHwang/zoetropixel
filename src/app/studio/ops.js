// Document operations of the studio: add, duplicate, rename, delete for shapes, bones, materials, clips.
// Every operation is a plain change of the asset document (the same data the fields edit) inside one undo step.
import { ST, bus, cur, edit, uniqueName, clampSel } from "./core.js";
import { PRIM_DEFAULT } from "./schema.js";

const doc = () => cur()?.doc;
export const shapeLabel = (s, i) => s.name || `${s.prim.type} ${i + 1}`;
export const shapesOf = (d, bone) => d.shapes.map((s, i) => [s, i]).filter(([s]) => s.bone === bone);
export const childrenOf = (d, bone) => d.bones.filter((b) => (b.parent ?? null) === bone);

// ---------- Shapes ----------
export function addShape(type) {
	const d = doc();
	if (!d) return;
	const sel = ST.sel.kind === "shape" ? d.shapes[ST.sel.shape] : null;
	const bone = sel?.bone ?? (ST.sel.kind === "bone" ? d.bones[ST.sel.bone]?.name : null) ?? d.bones[0].name;
	const at = sel ? ST.sel.shape + 1 : d.shapes.length;
	const b = d.bones.find((x) => x.name === bone);
	const s = { name: uniqueName(type, d.shapes.map((x) => x.name)), bone, group: sel?.group ?? "body", material: sel?.material ?? Object.keys(d.materials)[0], prim: structuredClone(PRIM_DEFAULT[type]), pos: [...(b?.pos ?? [0, 0, 0])] };
	edit((dd) => dd.shapes.splice(at, 0, s), { structural: true });
	(ST.sel.kind = "shape"), (ST.sel.shape = at);
	bus.paint("left", "inspector");
}
export function duplicateShape(i = ST.sel.shape) {
	const d = doc(), s = d?.shapes[i];
	if (!s) return;
	edit((dd) => dd.shapes.splice(i + 1, 0, { ...structuredClone(s), ...(s.name ? { name: uniqueName(s.name, dd.shapes.map((x) => x.name)) } : {}) }), { structural: true });
	(ST.sel.kind = "shape"), (ST.sel.shape = i + 1);
	bus.paint("left", "inspector");
}
export function deleteShape(i = ST.sel.shape) {
	const d = doc();
	if (!d || d.shapes.length < 2) return;
	edit((dd) => dd.shapes.splice(i, 1), { structural: true });
	ST.sel.shape = Math.max(0, Math.min(i, d.shapes.length - 1));
	bus.paint("left", "inspector");
}
// Shape order matters for subtract / intersect
export function moveShape(i, dir) {
	const d = doc(), j = i + dir;
	if (!d || j < 0 || j >= d.shapes.length) return;
	edit((dd) => dd.shapes.splice(j, 0, dd.shapes.splice(i, 1)[0]), { structural: true });
	if (ST.sel.shape === i) ST.sel.shape = j;
	bus.paint("left", "inspector");
}

// ---------- Bones ----------
export function boneRefs(d, name) {
	const refs = [];
	if (d.shapes.some((s) => s.bone === name)) refs.push("shapes");
	if (d.bones.some((b) => b.parent === name)) refs.push("child bones");
	if ((d.springs ?? []).some((s) => s.bone === name)) refs.push("springs");
	if ((d.ik ?? []).some((k) => [k.upper, k.lower, k.end].includes(name))) refs.push("IK");
	if (Object.values(d.clips ?? {}).some((c) => c.keys.some((k) => k.pose?.[name]) || ["osc", "smears", "trails", "bursts"].some((e) => (c[e] ?? []).some((x) => x.bone === name)))) refs.push("animations");
	return refs;
}
export function addBone() {
	const d = doc();
	if (!d) return;
	const parent = ST.sel.kind === "bone" ? d.bones[ST.sel.bone] : ST.sel.kind === "shape" ? d.bones.find((b) => b.name === d.shapes[ST.sel.shape]?.bone) : d.bones[0];
	const name = uniqueName("bone", d.bones.map((b) => b.name));
	const b = { name, parent: parent?.name ?? null, pos: parent ? [parent.pos[0], +(parent.pos[1] + 0.3).toFixed(3), parent.pos[2]] : [0, 0, 0] };
	edit((dd) => dd.bones.push(b), { structural: true });
	(ST.sel.kind = "bone"), (ST.sel.bone = d.bones.length - 1);
	bus.paint("left", "inspector");
}
export function deleteBone(i = ST.sel.bone) {
	const d = doc(), b = d?.bones[i];
	if (!b || d.bones.length < 2 || boneRefs(d, b.name).length) return;
	edit((dd) => dd.bones.splice(i, 1), { structural: true });
	clampSel();
	bus.paint("left", "inspector");
}
export function renameBone(old, name) {
	const d = doc();
	name = name.trim();
	if (!d || !name || name === old || d.bones.some((b) => b.name === name)) return false;
	const swapKey = (o) => { if (o && old in o) { o[name] = o[old]; delete o[old]; } };
	edit((dd) => {
		for (const b of dd.bones) { if (b.name === old) b.name = name; if (b.parent === old) b.parent = name; }
		for (const s of dd.shapes) if (s.bone === old) s.bone = name;
		for (const s of dd.springs ?? []) if (s.bone === old) s.bone = name;
		for (const k of dd.ik ?? []) for (const f of ["upper", "lower", "end"]) if (k[f] === old) k[f] = name;
		for (const c of Object.values(dd.clips ?? {})) {
			for (const k of c.keys) swapKey(k.pose);
			for (const e of ["osc", "smears", "trails", "bursts"]) for (const x of c[e] ?? []) if (x.bone === old) x.bone = name;
		}
	}, { structural: true });
	if (ST.sel.poseBone === old) ST.sel.poseBone = name;
	return true;
}
export function descendants(d, name) {
	const out = new Set([name]);
	let grew = true;
	while (grew) {
		grew = false;
		for (const b of d.bones) if (b.parent && out.has(b.parent) && !out.has(b.name)) (out.add(b.name), (grew = true));
	}
	return out;
}

// ---------- Materials ----------
export const materialUsers = (d, name) => d.shapes.map((s, i) => [s, i]).filter(([s]) => s.material === name || s.region?.material === name);
export function materialRefs(d, name) {
	return materialUsers(d, name).length + Object.values(d.clips ?? {}).reduce((n, c) => n + ["trails", "bursts"].reduce((m, e) => m + (c[e] ?? []).filter((x) => x.material === name).length, 0), 0);
}
// A copy of shape i's material for that shape alone (the others keep the shared one)
export function splitMaterial(i) {
	const d = doc();
	const s = d?.shapes[i];
	if (!s || !d.materials[s.material] || Object.keys(d.materials).length >= 32) return;
	const name = uniqueName(s.material, Object.keys(d.materials));
	edit((dd) => ((dd.materials[name] = structuredClone(dd.materials[s.material])), (dd.shapes[i].material = name)), { structural: true });
	bus.paint("left", "inspector");
}
export function addMaterial(from = null) {
	const d = doc();
	if (!d || Object.keys(d.materials).length >= 32) return;
	const name = uniqueName(from ?? "material", Object.keys(d.materials));
	const m = from ? structuredClone(d.materials[from]) : { kind: "matte", color: "#8aa0c8" };
	edit((dd) => (dd.materials[name] = m), { structural: true });
	ST.sel.mat = name;
	bus.paint("left", "inspector");
	return name;
}
export function deleteMaterial(name) {
	const d = doc();
	if (!d || materialRefs(d, name) || Object.keys(d.materials).length < 2) return;
	edit((dd) => delete dd.materials[name], { structural: true });
	ST.sel.mat = null;
	bus.paint("left", "inspector");
}
export function renameMaterial(old, name) {
	const d = doc();
	name = name.trim();
	if (!d || !name || name === old || d.materials[name]) return false;
	edit((dd) => {
		dd.materials[name] = dd.materials[old];
		delete dd.materials[old];
		for (const s of dd.shapes) { if (s.material === old) s.material = name; if (s.region?.material === old) s.region.material = name; }
		for (const c of Object.values(dd.clips ?? {})) for (const e of ["trails", "bursts"]) for (const x of c[e] ?? []) if (x.material === old) x.material = name;
	}, { structural: true });
	ST.sel.mat = name;
	return true;
}

// ---------- Clips ----------
export function duplicateClip(from = ST.clip) {
	const d = doc();
	if (!d) return null;
	const name = uniqueName(from ?? "clip", Object.keys(d.clips ?? {}));
	const c = from && d.clips?.[from] ? structuredClone(d.clips[from]) : { desc: "", duration: 1, loop: true, keys: [{ t: 0, pose: {} }, { t: 1, pose: {} }] };
	edit((dd) => ((dd.clips ??= {})[name] = c), { structural: true });
	return name;
}
export function renameClip(old, name) {
	const d = doc();
	name = name.trim();
	if (!d || !name || name === old || d.clips[name]) return false;
	edit((dd) => { dd.clips = Object.fromEntries(Object.entries(dd.clips).map(([k, v]) => [k === old ? name : k, v])); }, { structural: true });
	if (ST.clip === old) ST.clip = name;
	return true;
}
export function deleteClip(name) {
	const d = doc();
	if (!d?.clips[name]) return;
	edit((dd) => delete dd.clips[name], { structural: true });
}

// ---------- IK chains: animation keys name their chain, so a rename or removal updates the keys too ----------
export function addIk() {
	const d = cur()?.doc;
	if (!d || d.bones.length < 2) return;
	const name = uniqueName("ik", (d.ik ?? []).map((k) => k.name));
	edit((dd) => (dd.ik ??= []).push({ name, upper: dd.bones[0].name, lower: dd.bones[Math.min(1, dd.bones.length - 1)].name }), { structural: true });
}
export function renameIk(i, name) {
	const d = cur()?.doc, old = d?.ik?.[i]?.name;
	name = String(name ?? "").trim();
	if (old === undefined || !name || name === old || d.ik.some((k) => k.name === name)) return false;
	edit((dd) => {
		dd.ik[i].name = name;
		for (const c of Object.values(dd.clips ?? {})) for (const k of c.keys ?? []) if (k.ik && old in k.ik) (k.ik[name] = k.ik[old]), delete k.ik[old];
	}, { structural: true });
}
export function deleteIk(i) {
	const d = cur()?.doc, old = d?.ik?.[i]?.name;
	if (old === undefined) return;
	edit((dd) => {
		dd.ik.splice(i, 1);
		for (const c of Object.values(dd.clips ?? {})) for (const k of c.keys ?? []) if (k.ik && old in k.ik) delete k.ik[old];
	}, { structural: true });
}
