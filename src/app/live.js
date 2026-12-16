// The model as the agent builds it: while an agent stage runs, the asset in its work folder is read every second and,
// when it changed, drawn by the engine from four directions (d.live). The model stage shows these drawings until the
// stage ends and the project takes the result. Nothing here goes back to the project: it is a view of the work folder.
import { invoke } from "@tauri-apps/api/core";
import * as io from "./io.js";

const POLL_MS = 1000;
const RES = 128;
const ANGLES = [0, 45, 90, 180];

// The baked image of one engine render (zpx_engine::preview blob: u32 JSON length, JSON, PNG files) as a blob URL
async function still(text, style) {
	const buf = new Uint8Array(await invoke("engine_render", { asset: text, style, clip: null }));
	const n = new DataView(buf.buffer, buf.byteOffset).getUint32(0, true);
	const meta = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + n)));
	const [off, len] = meta.images.baked;
	return URL.createObjectURL(new Blob([buf.subarray(4 + n + off, 4 + n + off + len)], { type: "image/png" }));
}
const drop = (live) => live?.views?.forEach((v) => URL.revokeObjectURL(v.url));

// Starts watching dir/asset.zpa.json for d; returns stop(). `stage` names what the agent is making (model, clip:<id>)
export function watchLive(d, dir, stage, redraw) {
	let last = null;
	let stopped = false;
	let busy = false;
	const tick = async () => {
		if (stopped || busy) return;
		busy = true;
		try {
			const path = `${dir}/asset.zpa.json`;
			if (!(await io.exists(path))) return;
			const text = (await io.readText(path)).replace(/^﻿/, "");
			if (text === last) return;
			last = text;
			// A file caught half written, or a document the engine refuses, waits for the next change
			let views;
			try {
				JSON.parse(text);
				views = await Promise.all(ANGLES.map(async (angle) => ({ angle, url: await still(text, { res: RES, angle, elev: d.elev ?? 30 }) })));
			} catch (err) {
				if (stopped) return;
				d.live = { ...(d.live ?? {}), stage, error: String(err?.message ?? err), at: Date.now() };
				return redraw();
			}
			if (stopped) return views.forEach((v) => URL.revokeObjectURL(v.url));
			const n = (d.live?.n ?? 0) + 1;
			drop(d.live);
			d.live = { stage, views, n, at: Date.now(), error: null };
			redraw();
		} catch {
			/* the folder can be busy while the agent writes; the next tick tries again */
		} finally {
			busy = false;
		}
	};
	const timer = setInterval(tick, POLL_MS);
	tick();
	return () => {
		stopped = true;
		clearInterval(timer);
		drop(d.live);
		d.live = null;
		redraw();
	};
}
