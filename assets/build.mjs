// Builds every asset script in assets/src into an asset document (assets/<name>.zpa.json).
//   node assets/build.mjs [name ...]
import { readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkAsset } from "../src/engine/kit.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const only = process.argv.slice(2);
for (const f of readdirSync(join(here, "src")).filter((f) => f.endsWith(".mjs")).sort()) {
	const name = f.replace(/\.mjs$/, "");
	if (only.length && !only.includes(name)) continue;
	const A = (await import(pathToFileURL(join(here, "src", f)).href)).default;
	const errs = checkAsset(A);
	if (errs.length) {
		console.error(`${name}:\n  ${errs.join("\n  ")}`);
		process.exitCode = 1;
		continue;
	}
	writeFileSync(join(here, `${name}.zpa.json`), JSON.stringify(A));
	console.log(`${name}: ${A.bones.length} bones, ${A.shapes.length} shapes, ${Object.keys(A.materials).length} materials, clips ${Object.keys(A.clips).join(", ") || "none"}`);
}
