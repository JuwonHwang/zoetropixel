// Checks and preview images of asset.zpa.json, made by the app's engine with the settings in job.json.
//   node tools/zpx.mjs validate
//   node tools/zpx.mjs turnaround          -> preview/turnaround.png
//   node tools/zpx.mjs strip <clip>        -> preview/<clip>.png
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
if (!["validate", "turnaround", "strip"].includes(cmd)) {
	console.error("usage: node tools/zpx.mjs validate | turnaround | strip <clip>");
	process.exit(2);
}
if (!existsSync(asset)) {
	console.error("asset.zpa.json does not exist yet");
	process.exit(1);
}
mkdirSync(join(root, "preview"), { recursive: true });
const args =
	cmd === "validate" ? ["validate", asset, "--job", job, ...(existsSync(join(here, "base.zpa.json")) ? ["--base", join(here, "base.zpa.json")] : [])] : cmd === "turnaround" ? ["turnaround", asset, "--job", job, "--out", join(root, "preview", "turnaround.png")] : ["strip", asset, rest[0] ?? "", "--job", job, "--out", join(root, "preview", `${rest[0] ?? "clip"}.png`)];
const r = spawnSync(bin, [...pre, ...args], { stdio: "inherit" });
process.exit(r.status ?? 1);
