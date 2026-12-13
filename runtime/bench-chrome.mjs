// Runs the runtime lighting benchmark page in headless Chrome and writes the result JSON.
// Usage: node runtime/bench-chrome.mjs <url of index.html?bench=1> <out.json> [chrome binary]
import { spawn } from "node:child_process";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [url, out, bin = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"] = process.argv.slice(2);
const port = 9300 + Math.floor(Math.random() * 500);
const chrome = spawn(bin, ["--headless=new", "--use-angle=metal", "--enable-gpu", "--window-size=1280,720", `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "zpx-bench-"))}`, url], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
	let page;
	for (let i = 0; i < 50 && !page; i++) {
		await sleep(200);
		page = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).then((l) => l.find((p) => p.type === "page" && p.url.startsWith(url.split("?")[0]))).catch(() => null);
	}
	if (!page) throw new Error("Chrome did not open the page");
	const ws = new WebSocket(page.webSocketDebuggerUrl);
	await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
	let id = 0;
	const evaluate = (expression) => new Promise((r) => {
		const me = ++id;
		const on = (e) => { const m = JSON.parse(e.data); if (m.id === me) (ws.removeEventListener("message", on), r(m.result?.result?.value)); };
		ws.addEventListener("message", on);
		ws.send(JSON.stringify({ id: me, method: "Runtime.evaluate", params: { expression } }));
	});
	for (let i = 0; i < 600; i++) {
		if ((await evaluate("document.title")) === "done") break;
		await sleep(500);
	}
	const text = await evaluate("document.getElementById('result').textContent");
	if (!text) throw new Error("the benchmark did not finish");
	writeFileSync(out, JSON.stringify(JSON.parse(text), null, "\t"));
	console.log(`written ${out}`);
} finally {
	chrome.kill();
}
