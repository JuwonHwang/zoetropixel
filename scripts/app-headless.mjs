// The dev app without a window, for an agent that checks the app over MCP while the user works. Not together with
// `npm run app` (Vite allows one dev server per project). Its own identifier (app data, single-instance lock), Vite port 5193, MCP port 7339 (ZPX_MCP_PORT)
// and Rust build folder (src-tauri/target-headless; the Tauri config is compiled into the binary). The window
// stays hidden and is never focused; MCP `window` still captures what the webview shows.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

// absolute: cargo runs in src-tauri, so a relative folder would land inside the folder `tauri dev` watches and
// every build would start the next one
const target = fileURLToPath(new URL("../src-tauri/target-headless", import.meta.url));

const env = { ...process.env, ZPX_HEADLESS: "1", VITE_ZPX_HEADLESS: "1", ZPX_MCP_PORT: process.env.ZPX_MCP_PORT ?? "7339", CARGO_TARGET_DIR: target };
const args = ["tauri", "dev", "--config", "src-tauri/tauri.dev.conf.json", "--config", "src-tauri/tauri.headless.conf.json", ...process.argv.slice(2)];
const child = spawn(process.platform === "win32" ? "npx.cmd" : "npx", args, { stdio: "inherit", env, shell: process.platform === "win32" });
child.on("exit", (code) => process.exit(code ?? 0));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
