// Runs the model task of the app's harness outside the app, to compare harness changes on the same concepts.
//   node scripts/model-trial.mjs --concept <png> --prompt "<brief>" --out <dir> [--height 32] [--elev 30]
//        [--angles 0,45,90,135,180,225,270,315] [--palette "#aabbcc #..."] [--ref <git ref>] [--agent claude|codex]
// <dir> becomes the work folder the app would make: AGENT.md, docs, tools and examples from this checkout (or from
// <git ref>: the harness of another commit), concept.png and a job.json for the model task. The agent runs there as
// the app runs it; its stream goes to <dir>/agent.jsonl. After it ends the engine writes validate.txt, preview/
// turnaround.png and preview/sizes.png, and trial.json records time, cost and the asset's size.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { copyFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const opt = {};
for (let i = 2; i < process.argv.length; i += 2) opt[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
if (!opt.concept || !opt.out || !opt.prompt) {
	console.error('usage: node scripts/model-trial.mjs --concept <png> --prompt "<brief>" --out <dir> [--height 32] [--elev 30] [--angles ...] [--palette "..."] [--ref <git ref>] [--agent claude|codex]');
	process.exit(2);
}
const out = resolve(opt.out);
const ref = opt.ref ?? null;
const read = (p) => (ref ? execFileSync("git", ["show", `${ref}:${p}`], { cwd: repo, encoding: "utf8", maxBuffer: 1 << 26 }) : readFileSync(join(repo, p), "utf8"));
const list = (dir) => (ref ? execFileSync("git", ["ls-tree", "--name-only", `${ref}:${dir}`], { cwd: repo, encoding: "utf8" }).split("\n").filter(Boolean) : readdirSync(join(repo, dir)));

// The work folder's own files, assembled as the app assembles them (from the same ref when there is a workFiles there)
const src = { agentMd: read("src/agent/AGENT_ENGINE.md"), authoringMd: read("docs/engine/authoring.md"), kit: read("src/engine/kit.mjs"), asset: read("src/agent/asset.mjs"), zpx: read("src/agent/zpx.mjs") };
let files;
if (list("src/agent").includes("workfolder.mjs")) {
	const tmp = join(out, ".workfolder.mjs");
	mkdirSync(out, { recursive: true });
	writeFileSync(tmp, read("src/agent/workfolder.mjs"));
	const { workFiles } = await import(`file://${tmp.replace(/\\/g, "/")}`);
	const examples = Object.fromEntries(list("assets/src").filter((f) => f.endsWith(".mjs")).map((f) => [f, read(`assets/src/${f}`)]));
	files = workFiles({ ...src, examples });
} else {
	// Before workfolder.mjs: the folder flow.js wrote then (no examples)
	const doc = `# Authoring an engine asset\n\nThe asset is asset.zpa.json in the work folder. tools/kit.mjs builds one (createKit); tools/asset.mjs loads, changes and saves it.\n\n${src.authoringMd.slice(src.authoringMd.indexOf("## Coordinates and frame"))}`;
	files = { "AGENT.md": src.agentMd, "docs/authoring.md": doc, "tools/kit.mjs": src.kit, "tools/asset.mjs": src.asset, "tools/zpx.mjs": src.zpx };
}
for (const [f, text] of Object.entries(files)) {
	mkdirSync(dirname(join(out, f)), { recursive: true });
	writeFileSync(join(out, f), text);
}
const bin = join(repo, "engine", "target", "release", process.platform === "win32" ? "zpx.exe" : "zpx");
if (!existsSync(bin)) throw new Error(`build the engine first (cargo build --release in engine/): ${bin}`);
writeFileSync(join(out, "tools", "zpx.json"), JSON.stringify({ bin, pre: [] }));
copyFileSync(resolve(opt.concept), join(out, "concept.png"));
const angles = (opt.angles ?? "0,45,90,135,180,225,270,315").split(",").map(Number);
const job = {
	task: "model",
	prompt: opt.prompt,
	files: { concept: "concept.png", refs: [], own: [] },
	settings: { height: Number(opt.height ?? 32), frame: [Number(opt.height ?? 32), Number(opt.height ?? 32)], angles, elev: Number(opt.elev ?? 30), palette: opt.palette ? opt.palette.split(/\s+/) : [], engine_fps: 60 },
	clips: [],
	scope: { may_change: ["*"], note: '"*" = any part. Parts outside the scope must stay byte-for-byte as they are; the app refuses the result otherwise.' },
	model_state: "missing",
};
writeFileSync(join(out, "job.json"), JSON.stringify(job, null, 1));

// The prompt of the app's model stage (src/app/flow.js stagePrompt and replyRule), with no clips asked
const prompt = `Read AGENT.md first, then job.json. Task: model. Build the model of the sprite in asset.zpa.json as the "model" task in AGENT.md describes. Reply in 2 sentences on how you built it.\n\nReply to the user in the language they write in (the user's last message, the brief in job.json, or their feedback). If there is no user text to go by, use English.`;
const agent = opt.agent ?? "claude";
const args =
	agent === "claude"
		? ["-p", prompt, "--output-format", "stream-json", "--verbose", "--permission-mode", "acceptEdits", "--allowedTools", "Read", "Write", "Edit", "Glob", "Grep", "Bash(node:*)", "PowerShell(node:*)"]
		: ["exec", "--json", "--skip-git-repo-check", "-s", "workspace-write", "-C", out, prompt];
const t0 = Date.now();
const log = createWriteStream(join(out, "agent.jsonl"));
const st = { cost: null, text: "", turns: null, error: null };
await new Promise((done) => {
	const p = spawn(agent, args, { cwd: out, stdio: ["ignore", "pipe", "pipe"] });
	let buf = "";
	p.stdout.on("data", (b) => {
		log.write(b);
		buf += b;
		let i;
		while ((i = buf.indexOf("\n")) >= 0) {
			const line = buf.slice(0, i);
			buf = buf.slice(i + 1);
			try {
				const j = JSON.parse(line);
				if (j.type === "result") Object.assign(st, { cost: j.total_cost_usd ?? null, text: j.result ?? "", turns: j.num_turns ?? null, error: j.is_error ? String(j.subtype) : null });
				if (j.type === "item.completed" && j.item?.type === "agent_message") st.text = j.item.text;
			} catch {}
		}
	});
	p.stderr.on("data", (b) => log.write(b));
	p.on("close", done);
});
log.end();
const sec = Math.round((Date.now() - t0) / 1000);

// The engine's view of the result
const zpx = (a) => spawnSync("node", [join(out, "tools", "zpx.mjs"), ...a], { cwd: out, encoding: "utf8" });
const has = existsSync(join(out, "asset.zpa.json"));
let size = null;
if (has) {
	const v = zpx(["validate"]);
	writeFileSync(join(out, "validate.txt"), `${v.stdout}${v.stderr}`);
	zpx(["turnaround"]);
	zpx(["sizes"]);
	const A = JSON.parse(readFileSync(join(out, "asset.zpa.json"), "utf8"));
	size = { bones: A.bones?.length ?? 0, shapes: A.shapes?.length ?? 0, materials: Object.keys(A.materials ?? {}).length, script_lines: existsSync(join(out, "build.mjs")) ? readFileSync(join(out, "build.mjs"), "utf8").split("\n").length : null };
}
const result = { ref: ref ?? "working tree", agent, sec, cost: st.cost, turns: st.turns, error: st.error, asset: has, size, reply: st.text };
writeFileSync(join(out, "trial.json"), JSON.stringify(result, null, 1));
console.log(JSON.stringify(result, null, 1));
