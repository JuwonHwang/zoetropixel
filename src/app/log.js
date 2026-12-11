// Log file: console errors · warnings and uncaught errors go to the app's log (see open_log_dir in src-tauri/src/lib.rs).
// Import first so errors during startup are caught too
import { error as logError, warn as logWarn, info as logInfo } from "@tauri-apps/plugin-log";

const text = (a) => (a instanceof Error ? (a.stack ?? a.message) : typeof a === "string" ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })());
const fmt = (args) => args.map(text).join(" ");
// Logging must never throw or log about itself
const send = (fn, msg) => fn(msg).catch(() => {});

for (const [k, fn] of [["error", logError], ["warn", logWarn]]) {
	const orig = console[k].bind(console);
	console[k] = (...args) => (orig(...args), send(fn, fmt(args)));
}
addEventListener("error", (e) => send(logError, `Uncaught: ${text(e.error ?? e.message)}`));
addEventListener("unhandledrejection", (e) => send(logError, `Unhandled rejection: ${text(e.reason)}`));

export const info = (...args) => send(logInfo, fmt(args));
