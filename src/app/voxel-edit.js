// Voxel editor: writes user-edited cells to export const edits at the end of model.mjs (the agent reads and keeps them on later fixes)
import { buildModelSrc } from "./flow.js";
import { withEdits } from "./voxel.js";
import { touch } from "./files.js";
import { S } from "./state.js";
import { renderAll } from "./view.js";
import { toast } from "./main.js";
import { t } from "../i18n/i18n.js";

export const VOX_TOOLS = ["paint", "erase", "add", "pick"];
// re-editing a cell drops the earlier entry and appends the new one
const merge = (list, e) => [...list.filter((x) => !(x[0] === e[0] && x[1] === e[1] && x[2] === e[2] && x[3] === e[3])), e];
const curEdits = (d) => (d._voxBase === d.modelSrc ? d._voxEdits : d.model?.edits) ?? [];

export const voxColors = (d) => (d.palette?.colors?.length ? d.palette.colors : (d.model?.colors ?? []));
export const voxColor = (d) => d.voxColor ?? voxColors(d)[1] ?? voxColors(d)[0] ?? "#ffffff";
export const canUndoVox = (d) => !!d._voxUndo?.length && d._voxUndo.at(-1).after === d.modelSrc;

export function editVoxel(d, tool, hit) {
	if (d.job) return toast(t("Voxels cannot be edited while a job is running. Edit them after the job finishes."));
	if (!d.modelSrc) return toast(t("There is no editable voxel model. Only models made by the agent can be edited."));
	// picking a color switches back to paint
	if (tool === "pick") return (d.voxColor = hit.color), (S.tool = "paint"), renderAll();
	const color = voxColor(d);
	if (tool === "paint" && hit.color?.toLowerCase() === color.toLowerCase()) return;
	const [x, y, z] = tool === "add" ? hit.voxel.map((v, a) => v + hit.face[a]) : hit.voxel;
	const before = { src: d.modelSrc, edits: curEdits(d) };
	const edits = merge(before.edits, [hit.part, x, y, z, tool === "erase" ? null : color]);
	apply(d, withEdits(d.modelSrc, edits), edits);
	if (!canUndoVox(d)) d._voxUndo = [];
	d._voxUndo.push({ ...before, after: d.modelSrc });
	if (d._voxUndo.length > 200) d._voxUndo.shift();
}

export function undoVoxel(d) {
	if (d.job || !canUndoVox(d)) return;
	const u = d._voxUndo.pop();
	apply(d, u.src, u.edits);
}

// update source and list immediately (so rapid edits aren't lost), rebuild the model in the worker
function apply(d, src, edits) {
	d.modelSrc = src;
	d._voxBase = src;
	d._voxEdits = edits;
	touch(d);
	const seq = (d._voxSeq = (d._voxSeq ?? 0) + 1);
	buildModelSrc(src, d.palette?.colors ?? [], null, d.frames ?? null)
		.then((m) => {
			if (seq !== d._voxSeq || d.modelSrc !== src) return;
			d._voxKeep = m; // keep the view framing (center · zoom), swap only the model
			d.model = m;
			d._turn = null;
			renderAll();
		})
		.catch((err) => toast(t("Could not build the model with the edited voxels: {err}", { err: err.message ?? err })));
}
