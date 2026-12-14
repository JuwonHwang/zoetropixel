// Reads and writes the asset the app's engine draws (asset.zpa.json in the work folder).
import { readFileSync, writeFileSync } from "node:fs";
export { createKit, r, m, rm, st, checkAsset } from "./kit.mjs";

const FILE = new URL("../asset.zpa.json", import.meta.url);
export const load = () => JSON.parse(readFileSync(FILE, "utf8").replace(/^﻿/, ""));
export function save(asset) {
	writeFileSync(FILE, `${JSON.stringify(asset, null, 1)}\n`);
	return asset;
}
// key(t seconds, { bone: { rot, pos, scale, stretch } }, { ease, ik })
export const key = (t, pose = {}, o = {}) => ({ t, pose, ...(o.ease ? { ease: o.ease } : {}), ...(o.ik ? { ik: o.ik } : {}) });
// Replaces (or adds) one clip. options: { duration, loop, desc, on, osc, hitstops, smears, trails, bursts }
export function setClip(asset, name, options, keys) {
	asset.clips ??= {};
	asset.clips[name] = { loop: true, ...options, keys };
	return asset;
}
