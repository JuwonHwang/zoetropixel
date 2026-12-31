// Real agent · image engine: runs Claude Code CLI or Codex CLI in the work folder and reads its JSON-lines output
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { t } from "../i18n/i18n.js";

const procs = new Map(); // id → { onLine, done }
let seq = 0;
const ready = Promise.all([
	listen("proc-line", (e) => procs.get(e.payload.id)?.onLine(e.payload.line, e.payload.err)),
	listen("proc-exit", (e) => {
		const p = procs.get(e.payload.id);
		if (!p) return;
		procs.delete(e.payload.id);
		p.done(e.payload.code);
	}),
]);

// One process: { id, exit (Promise<code>) }
export async function spawn(program, args, cwd, onLine) {
	await ready;
	const id = `p${++seq}-${Date.now()}`;
	let done;
	const exit = new Promise((r) => (done = r));
	procs.set(id, { onLine, done });
	try {
		await invoke("proc_run", { id, program, args, cwd });
	} catch (e) {
		procs.delete(id);
		throw new Error(t("Could not start {program}: {err}", { program, err: e }));
	}
	return { id, exit };
}
export const kill = (id) => invoke("proc_kill", { id }).catch(() => {});

// Tool call → human-readable step name
function stepLabel(name, input = {}) {
	const f = (p) => String(p ?? "").split(/[\\/]/).pop();
	const cmd = String(input.command ?? "");
	// tools/zpx.mjs (src/agent/zpx.mjs): validate · strip <clip> · turnaround, sizes, view, compare
	if (/zpx\.mjs["']?\s+validate/.test(cmd)) return t("Check model");
	const strip = /zpx\.mjs["']?\s+strip\s+["']?([\w-]+)/.exec(cmd);
	if (strip) return t("Animation preview ({anim})", { anim: strip[1] });
	if (/zpx\.mjs["']?\s+(?:turnaround|sizes|view|compare)/.test(cmd)) return t("Render preview");
	if (name === "Write") return t("Write {file}", { file: f(input.file_path) });
	if (name === "Edit" || name === "MultiEdit") return t("Edit {file}", { file: f(input.file_path) });
	if (name === "Read") return /\.png$/i.test(input.file_path ?? "") ? t("View {file}", { file: f(input.file_path) }) : t("Read {file}", { file: f(input.file_path) });
	if (name === "Bash" || name === "PowerShell") return cmd.length > 48 ? `${cmd.slice(0, 48)}…` : cmd || name;
	return name;
}

// Per-backend command line · output parsing
const BACKENDS = {
	claude: {
		program: "claude",
		args: (prompt, session) => ["-p", prompt, "--output-format", "stream-json", "--verbose", "--permission-mode", "acceptEdits", "--allowedTools", "Read", "Write", "Edit", "Glob", "Grep", "Bash(node:*)", "PowerShell(node:*)", ...(session ? ["--resume", session] : [])],
		parse(j, st) {
			if (j.type === "system" && j.subtype === "init") st.session = j.session_id;
			if (j.type === "assistant")
				for (const c of j.message?.content ?? []) {
					if (c.type === "tool_use") st.step(stepLabel(c.name, c.input));
					if (c.type === "tool_use" && /^(Write|Edit|MultiEdit)$/.test(c.name) && c.input?.file_path) st.writes.set(c.id, c.input.file_path);
					if (c.type === "text" && c.text.trim()) st.text = c.text.trim();
				}
			if (j.type === "user")
				for (const c of j.message?.content ?? [])
					if (c.type === "tool_result" && st.writes.has(c.tool_use_id)) {
						const f = st.writes.get(c.tool_use_id);
						st.writes.delete(c.tool_use_id);
						if (!c.is_error) st.file(f);
					}
			if (j.type === "result") {
				st.cost = j.total_cost_usd ?? null;
				if (j.result) st.text = String(j.result).trim();
				if (j.is_error) st.error = String(j.result ?? j.subtype);
			}
		},
	},
	codex: {
		program: "codex",
		// images: files attached to the prompt (each -i takes one path; the next flag ends its value list)
		args: (prompt, session, cwd, images = []) => ["exec", "--json", "--skip-git-repo-check", "-s", "workspace-write", ...images.flatMap((f) => ["-i", f]), "-C", cwd, ...(session ? ["resume", session] : []), prompt],
		parse(j, st) {
			if (j.type === "thread.started") st.session = j.thread_id;
			const it = j.item;
			if (j.type === "item.started" && it?.type === "command_execution") st.step(stepLabel("Bash", { command: String(it.command).replace(/^.*?-Command\s+/, "").replace(/^['"]|['"]$/g, "") }));
			if (j.type === "item.completed" && it?.type === "file_change")
				for (const c of it.changes ?? []) {
					const file = String(c.path).split(/[\\/]/).pop();
					st.step(c.kind === "add" ? t("Write {file}", { file }) : t("Edit {file}", { file }));
					if (c.kind !== "delete") st.file(String(c.path));
				}
			if (j.type === "item.completed" && it?.type === "agent_message" && it.text?.trim()) st.text = it.text.trim();
			if (j.type === "error" || j.type === "turn.failed") st.error = j.message ?? j.error?.message ?? t("Codex error");
		},
	},
};
export const AGENT_NAMES = { claude: "Claude Code", codex: "Codex" };

// Install check: whether the program is on PATH. Assumed installed until first checked
export const installed = { claude: true, codex: true };
const exists = (program) => invoke("program_exists", { program }).catch(() => true);
export async function checkInstalled() {
	let changed = false;
	for (const p of Object.keys(installed)) {
		const ok = await exists(p);
		changed ||= ok !== installed[p];
		installed[p] = ok;
	}
	return changed;
}
async function requireProgram(program, name) {
	if (!(installed[program] = await exists(program))) throw new Error(t("{name} CLI is not installed (the {program} executable is not on PATH). Install it, sign in, and try again.", { name, program }));
}
// Check the engine before drawing (before the agent writes prompts)
export const requireEngine = (engine) => (engine === "codex" ? requireProgram("codex", ENGINE_NAMES.codex) : Promise.resolve());
// Agent · image engine labels: marks programs that are not installed
export const withInstall = (names) => Object.fromEntries(Object.entries(names).map(([k, n]) => [k, installed[k] === false ? t("{name} (not installed)", { name: t(n) }) : t(n)]));

// One agent run: steps go to onStep, onFile (path) after a file is written or edited, resolves to { text, session, cost }
export async function runAgent({ backend, cwd, prompt, session, images, onStep, onFile, onStart }) {
	const B = BACKENDS[backend];
	if (!B) throw new Error(t("Unknown agent: {backend}", { backend }));
	await requireProgram(B.program, AGENT_NAMES[backend]);
	const st = { session: session ?? null, text: "", cost: null, error: null, step: (l) => onStep?.(l), file: (f) => onFile?.(f), writes: new Map(), errLines: [] };
	const p = await spawn(B.program, B.args(prompt, session, cwd, images), cwd, (line, err) => {
		if (err) return void (st.errLines.push(line), st.errLines.length > 30 && st.errLines.shift());
		try {
			B.parse(JSON.parse(line), st);
		} catch {
			/* skip non-JSON lines */
		}
	});
	onStart?.(p.id);
	const code = await p.exit;
	if (st.error || (code !== 0 && !st.text)) throw Object.assign(new Error(st.error ?? t("{name} stopped with exit code {code}. {log}", { name: AGENT_NAMES[backend], code, log: st.errLines.slice(-3).join(" ") })), { killed: code === null || code === 1 && !st.text });
	return { text: st.text, session: st.session, cost: st.cost };
}

// ---------- Image engine ----------
export const ENGINE_NAMES = { codex: "Codex", local: "Local (SD)" };
// One image: the engine makes it and saves a PNG at out (absolute path)
// refs: reference images from the user, attached to the request (whether the engine follows them has not been measured)
export async function genImage({ engine, cwd, prompt, out, onStart, refs = [] }) {
	if (engine !== "codex") throw new Error(t("The {name} engine is not connected yet.", { name: t(ENGINE_NAMES[engine] ?? engine) }));
	const ask = `Generate exactly one image with your image generation tool, using this prompt:\n\n${prompt}\n\n${refs.length ? "The attached images are reference images from the user. Follow them where the prompt refers to them.\n\n" : ""}Then copy the generated PNG file to this exact path: ${out}\nDo nothing else. Reply with only the path.`;
	const r = await runAgent({ backend: "codex", cwd, prompt: ask, images: refs, onStart });
	return r;
}
