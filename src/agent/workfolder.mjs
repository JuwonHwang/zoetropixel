// The files of the agent's work folder besides the task's own (job.json, the asset, the images): instructions, the
// authoring reference, the tools and the example assets. The app passes the sources as text (Vite ?raw imports);
// scripts/model-trial.mjs reads the same files from disk, so a trial runs the harness the app runs.
//   src: { agentMd, authoringMd, kit, asset, zpx, examples: { "<name>.mjs": text } }
// Returns { "<path in the work folder>": text }
export function workFiles(src) {
	// The authoring reference as the agent reads it: the part about this repository's build script is left out
	const doc = `# Authoring an engine asset\n\nThe asset is asset.zpa.json in the work folder. tools/kit.mjs builds one (createKit); tools/asset.mjs loads, changes and saves it. examples/ holds finished assets written with the same kit.\n\n${src.authoringMd.slice(src.authoringMd.indexOf("## Coordinates and frame"))}`;
	const files = { "AGENT.md": src.agentMd, "docs/authoring.md": doc, "tools/kit.mjs": src.kit, "tools/asset.mjs": src.asset, "tools/zpx.mjs": src.zpx };
	// Example assets import the kit from this repository: in the work folder it is tools/kit.mjs
	for (const [name, text] of Object.entries(src.examples ?? {})) files[`examples/${name}`] = text.replace(/from\s+["'][./]*src\/engine\/kit\.mjs["']/g, 'from "../tools/kit.mjs"');
	return files;
}
