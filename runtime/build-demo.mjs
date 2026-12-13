// Exports every asset in assets/*.zpa.json into runtime/demo/<size>/<name>/ and writes runtime/demo/manifest.json.
// Usage: node runtime/build-demo.mjs [sizes...]   (default 32 64 128)
import { execFileSync } from "node:child_process";
import { readdirSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const zpx = join(root, "engine/target/release/zpx");
const sizes = process.argv.slice(2).map(Number).filter(Boolean);
if (!sizes.length) sizes.push(32, 64, 128);
const names = readdirSync(join(root, "assets")).filter((f) => f.endsWith(".zpa.json")).map((f) => f.replace(".zpa.json", ""));
const demo = join(root, "runtime/demo");
rmSync(demo, { recursive: true, force: true });
const sets = {};
for (const s of sizes) {
	sets[s] = [];
	for (const n of names) {
		const out = join(demo, String(s), n);
		mkdirSync(out, { recursive: true });
		console.log(execFileSync(zpx, ["export", join(root, "assets", `${n}.zpa.json`), "--res", String(s), "--out", out]).toString().trim());
		sets[s].push(`${s}/${n}/${n}.json`);
	}
}
writeFileSync(join(demo, "manifest.json"), JSON.stringify({ sets }, null, "\t"));
