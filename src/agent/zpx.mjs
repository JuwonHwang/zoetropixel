// Checks and preview images of asset.zpa.json, made by the app's engine with the settings in job.json.
//   node tools/zpx.mjs validate
//   node tools/zpx.mjs turnaround                      -> preview/turnaround.png
//   node tools/zpx.mjs strip <clip>                    -> preview/<clip>.png
//   node tools/zpx.mjs sizes [angle,angle,...]         -> preview/sizes.png
//   node tools/zpx.mjs view <angle> [res] [channel]    -> preview/view-<angle>[-<channel>].png
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const { bin, pre } = JSON.parse(readFileSync(join(here, "zpx.json"), "utf8"));
const [cmd, ...rest] = process.argv.slice(2);
const asset = join(root, "asset.zpa.json");
const job = join(root, "job.json");
const USAGE = "usage: node tools/zpx.mjs validate | turnaround | strip <clip> | sizes [angle,angle,...] | view <angle> [res] [channel]";
if (!["validate", "turnaround", "strip", "sizes", "view"].includes(cmd)) {
	console.error(USAGE);
	process.exit(2);
}
if (!existsSync(asset)) {
	console.error("asset.zpa.json does not exist yet");
	process.exit(1);
}
mkdirSync(join(root, "preview"), { recursive: true });
const out = (f) => join(root, "preview", f);
// The sheet's view angle and sprite drawing settings (job.json settings.elev and settings.style), so the figure is
// judged as the sprite will be drawn
const sheet = (() => {
	try {
		return JSON.parse(readFileSync(job, "utf8").replace(/^\uFEFF/, "")).settings ?? {};
	} catch {
		return {};
	}
})();
const elev = sheet.elev ?? null;
const style = (o) => JSON.stringify({ ...(sheet.style && typeof sheet.style === "object" ? sheet.style : {}), ...(elev == null ? {} : { elev }), ...o });
let args;
let note = null;
if (cmd === "validate") args = ["validate", asset, "--job", job, ...(existsSync(join(here, "base.zpa.json")) ? ["--base", join(here, "base.zpa.json")] : [])];
else if (cmd === "turnaround") args = ["turnaround", asset, "--job", job, "--out", out("turnaround.png")];
else if (cmd === "strip") args = ["strip", asset, rest[0] ?? "", "--job", job, "--out", out(`${rest[0] ?? "clip"}.png`)];
else if (cmd === "sizes") {
	const angles = rest[0] ?? "0,45,90,180";
	args = ["sizes", asset, "--angles", angles, "--style", style({}), "--out", out("sizes.png")];
	note = `${out("sizes.png")}: rest pose at 16, 32, 64, 128 and 256 px (columns, each enlarged to the same size), one row per direction: ${angles
		.split(",")
		.map((a) => `${a}°`)
		.join(", ")} (0 = facing the camera, 90 = facing screen left)${elev == null ? "" : `, view angle ${elev}°`}.`;
} else {
	const angle = Number(rest[0]);
	if (!Number.isFinite(angle)) {
		console.error(USAGE);
		process.exit(2);
	}
	const res = Number(rest[1] ?? 128);
	const channel = rest[2] ?? "baked";
	const file = `view-${rest[0]}${channel === "baked" ? "" : `-${channel}`}.png`;
	args = ["still", asset, "--res", String(res), "--scale", String(Math.max(1, Math.floor(768 / res))), "--channel", channel, "--style", style({ angle }), "--out", out(file)];
	note = `${out(file)}: rest pose at ${res} px from direction ${angle}°${elev == null ? "" : `, view angle ${elev}°`}, channel ${channel}, enlarged.`;
}
const r = spawnSync(bin, [...pre, ...args], { stdio: "inherit" });
if (r.status === 0 && note) console.log(note);
process.exit(r.status ?? 1);
