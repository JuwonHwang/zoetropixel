// Runs the agent-written model.mjs off the UI thread (worker) to build model data. The worker has no access to the app window or file commands
// op "sheet": also renders preview sheets after render settings change (combo renderers take up to 0.4 s per image)
import { buildModel, renderSheet } from "./voxel.js";

let cache = { key: null, model: null };
async function build(src, palette, frames) {
	const key = `${JSON.stringify([palette ?? [], frames ?? null])}\n${src}`;
	if (cache.key === key) return cache.model;
	const url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
	const mod = await import(/* @vite-ignore */ url);
	URL.revokeObjectURL(url);
	if (typeof mod.default !== "function") throw new Error("model.mjs does not export default function build(k)");
	cache = { key, model: buildModel(mod.default, palette ?? [], mod.edits, frames) };
	return cache.model;
}

self.onmessage = async (e) => {
	const { id, op, src, palette, sheet, frames } = e.data;
	try {
		const model = await build(src, palette, frames);
		if (op !== "sheet") return self.postMessage({ id, model });
		const s = renderSheet(model, { ...sheet, maps: true });
		self.postMessage({ id, sheet: s }, [s.data.buffer, s.albedo.buffer, s.normal.buffer]);
	} catch (err) {
		self.postMessage({ id, error: String(err?.message ?? err) });
	}
};
