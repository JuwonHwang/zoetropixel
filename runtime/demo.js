// Runtime lighting test scene. It uses only exported sprite sets (PNG textures + meta JSON) listed in
// demo/manifest.json: { "sets": { "64": ["swordsman/swordsman.json", ...], "128": [...] } }.
//   ?bench=1      runs fixed configurations and writes the timing table into #result (and document.title = "done")
//   ?shot=<mode>  draws one fixed frame (for screenshots); &t=<seconds> picks the time
import { SpriteRenderer, loadSet, MODES, DEFAULT_ENV } from "./relight.js";

const Q = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);
const cv = $("cv");
const gl = cv.getContext("webgl2", { antialias: false, alpha: false, preserveDrawingBuffer: true });
if (!gl) throw new Error("WebGL2 is not available");
const frag = await (await fetch("./relight.frag")).text();
const R = new SpriteRenderer(gl, frag);
const manifest = await (await fetch("./demo/manifest.json")).json();
for (const k of Object.keys(manifest.sets)) $("res").append(new Option(`${k} px`, k));
$("res").value = Q.get("res") ?? (manifest.sets["64"] ? "64" : Object.keys(manifest.sets)[0]);
for (const id of ["mode", "count", "orb"]) if (Q.get(id)) $(id).value = Q.get(id);

const cache = {};
async function sets(res) {
	cache[res] ??= await Promise.all(manifest.sets[res].map((p) => loadSet(R, `./demo/${p}`)));
	return cache[res];
}

// deterministic pseudo-random
const rnd = (i) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

// scene size in pixels: sprites are drawn 1:1 on this grid, then the whole target is scaled up with nearest sampling
function sceneSize(res) {
	const h = Math.max(120, Math.round(res * +(Q.get("rows") ?? 3.4)));
	return [Math.round(h * (cv.clientWidth / Math.max(1, cv.clientHeight))), h];
}
function actors(list, n, W, H, res, t, grid) {
	const out = [];
	if (grid) {
		// fixed layout for screenshots: one cell per object, clip chosen by index
		const cols = Math.min(n, Math.max(1, Math.floor(W / (res * 1.05)))), rows = Math.ceil(n / cols);
		for (let i = 0; i < n; i++) {
			const set = list[i % list.length], names = Object.keys(set.clips);
			const clip = set.clips[names[Math.floor(i / list.length) % names.length]];
			const f = Math.floor(t * 60);
			const x = Math.round(((i % cols) + 0.5) * (W / cols) - res / 2), lane = Math.round(H - 6 - (rows - 1 - Math.floor(i / cols)) * (res + 6));
			out.push({ set, frame: clip.from + (clip.loop ? f % clip.count : Math.min(clip.count - 1, f)), x, y: lane - set.pivot[1], flip: false, lane });
		}
		return out;
	}
	const rows = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(W / (res * 0.7)))));
	for (let i = 0; i < n; i++) {
		const set = list[i % list.length];
		const names = Object.keys(set.clips);
		const row = i % rows;
		const lane = H - 10 - (rows - 1 - row) * Math.min(res * 0.6, (H - res) / Math.max(1, rows));
		// walk back and forth; the clip changes every few seconds
		const speed = (8 + 14 * rnd(i)) * (res / 64), span = W - res;
		const ph = (rnd(i + 9) * span * 2 + t * speed) % (span * 2);
		const x = ph < span ? ph : span * 2 - ph;
		const clip = set.clips[names[Math.floor(t / 2.5 + rnd(i + 3) * 7) % names.length]];
		const f = Math.floor(t * 60 + rnd(i + 5) * 600);
		const frame = clip.from + (clip.loop ? f % clip.count : Math.min(clip.count - 1, f % (clip.count + 30)));
		out.push({ set, frame, x, y: lane - set.pivot[1], flip: ph >= span, lane });
	}
	return out.sort((a, b) => a.lane - b.lane);
}
function lightsAt(t, W, H, res, o, acts) {
	const L = [];
	const tod = o.tod;
	// time of day: sun angle and color, ambient color and level
	const ang = tod * Math.PI, day = Math.sin(ang);
	const warm = 1 - Math.min(1, day * 1.6);
	const env = { ...DEFAULT_ENV, ambient: [0.45 + 0.5 * day, 0.48 + 0.45 * day, 0.75 + 0.2 * day], ambientLevel: 0.35 + 0.65 * day, tint: o.tint, shadowSteps: o.shadow ? 10 : 0 };
	if (o.sun) L.push({ kind: "dir", dir: [-Math.cos(ang) * 0.8, 0.25 + day * 0.6, 0.45], color: [1, 0.95 - 0.35 * warm, 0.85 - 0.55 * warm], intensity: 0.25 + 0.85 * day });
	const cols = [[1, 0.35, 0.2], [0.25, 0.6, 1], [0.4, 1, 0.5], [1, 0.4, 0.9], [1, 0.85, 0.3], [0.3, 0.9, 0.9]];
	for (let i = 0; i < o.orb; i++) {
		const a = t * (0.5 + 0.13 * i) + (i * Math.PI * 2) / Math.max(1, o.orb);
		L.push({ kind: "point", pos: [W / 2 + Math.cos(a) * W * 0.38, H * 0.55 + Math.sin(a * 1.3) * H * 0.3, res * 0.35], color: cols[i % cols.length], intensity: 1.3, radius: res * 1.8 });
	}
	if (o.mouse) L.push({ kind: "point", pos: [o.mx, o.my, res * 0.4], color: [1, 0.9, 0.7], intensity: 1.4, radius: res * 1.6 });
	// self-lit sprites light their neighbors: one point light per sprite whose current frame has emission
	if (o.emit) for (const a of acts) {
		const e = a.set.info.materials.find((m) => m.emission > 0 && m.kind === "energy");
		if (!e || L.length >= 24) continue;
		const c = e.ramp[e.base].match(/\w\w/g).map((h) => parseInt(h, 16) / 255);
		L.push({ kind: "point", pos: [a.x + res / 2, a.y + res * 0.45, res * 0.3], color: c, intensity: 0.9 + 0.2 * Math.sin(t * 9 + a.x), radius: res * 1.1, owner: a });
	}
	return { L, env };
}

const O = { mx: 0, my: 0 };
cv.addEventListener("pointermove", (e) => {
	const r = cv.getBoundingClientRect(), [W, H] = R.target;
	O.mx = ((e.clientX - r.left) / r.width) * W;
	O.my = ((e.clientY - r.top) / r.height) * H;
});

function drawScene(list, res, t, o) {
	const [W, H] = sceneSize(res);
	const acts = actors(list, o.count, W, H, res, t, o.grid);
	const { L, env } = lightsAt(t, W, H, res, o, acts);
	const sky = env.ambient.map((c) => c * 0.12 * (0.4 + env.ambientLevel));
	R.begin(W, H, [...sky, 1]);
	for (const a of acts) {
		const lit = o.mode === "lit" || (o.mode === "split" && a.x + res / 2 > W / 2);
		if (o.mode === "baked" || (o.mode === "split" && !lit)) R.drawBaked(a.set, a.frame, a.x, a.y, a.flip);
		else R.draw(a.set, a.frame, a.x, a.y, { flip: a.flip, lights: L.filter((l) => l.owner !== a), env, mode: MODES[o.mode] ?? 0 });
	}
	R.present(cv.width, cv.height);
	return { W, H, lights: L.length };
}
function fit() {
	const d = Math.min(2, devicePixelRatio || 1);
	const w = Math.round(cv.clientWidth * d), h = Math.round(cv.clientHeight * d);
	if (cv.width !== w || cv.height !== h) (cv.width = w), (cv.height = h);
}
const opts = () => ({ ...O, mode: $("mode").value, count: +$("count").value, tod: +$("tod").value, sun: $("sun").checked, mouse: $("mouse").checked, orb: +$("orb").value, emit: $("emit").checked, shadow: $("shadow").checked, tint: +$("tint").value });
const pct = (v, p) => v[Math.min(v.length - 1, Math.round((v.length - 1) * p))];

if (Q.get("bench")) {
	// each configuration: 240 frames; gl.finish() after each so the time includes the GPU work
	fit();
	const rows = [];
	for (const res of Object.keys(manifest.sets)) {
		const list = await sets(res);
		for (const [count, orb] of [[8, 0], [8, 2], [8, 6], [64, 6], [256, 6]]) {
			const o = { ...opts(), mode: "lit", count, orb, mouse: true, mx: 100, my: 80 };
			const ts = [];
			let info;
			for (let f = 0; f < 240; f++) {
				const t0 = performance.now();
				info = drawScene(list, +res, f / 60, o);
				gl.finish();
				ts.push(performance.now() - t0);
			}
			ts.splice(0, 20);
			ts.sort((a, b) => a - b);
			rows.push({ res: +res, objects: count, lights: info.lights, target: `${info.W}x${info.H}`, canvas: `${cv.width}x${cv.height}`, mean: ts.reduce((a, b) => a + b, 0) / ts.length, p50: pct(ts, 0.5), p95: pct(ts, 0.95), p99: pct(ts, 0.99), max: ts[ts.length - 1] });
		}
	}
	const dbg = gl.getExtension("WEBGL_debug_renderer_info");
	$("result").textContent = JSON.stringify({ renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER), rows });
	document.title = "done";
} else if (Q.get("shot")) {
	fit();
	const res = $("res").value;
	$("mode").value = Q.get("shot");
	for (const [id, q] of [["sun", "sun"], ["mouse", "mouse"]]) $(id).checked = Q.get(q) !== "0";
	if (Q.get("tod")) $("tod").value = Q.get("tod");
	const o = { ...opts(), grid: true, mouse: Q.get("mouse") !== "0", sun: Q.get("sun") !== "0", mode: Q.get("shot"), count: +(Q.get("count") ?? 8), orb: +(Q.get("orb") ?? 2), tod: +(Q.get("tod") ?? 0.3), mx: +(Q.get("mx") ?? 120), my: +(Q.get("my") ?? 90) };
	drawScene(await sets(res), +res, +(Q.get("t") ?? 1.2), o);
	gl.finish();
	document.title = "done";
} else {
	let t = 0, last = performance.now();
	const times = [];
	const tick = async (now) => {
		fit();
		const o = opts();
		if (!$("pause").checked) t += Math.min(0.1, (now - last) / 1000);
		last = now;
		const res = $("res").value;
		const list = cache[res] ?? (await sets(res));
		const t0 = performance.now();
		const info = drawScene(list, +res, t, o);
		gl.finish();
		times.push(performance.now() - t0);
		if (times.length >= 120) {
			const s = [...times].sort((a, b) => a - b);
			$("stats").textContent = `objects ${o.count}  lights ${info.lights}\ntarget ${info.W}x${info.H}\nmean ${(s.reduce((a, b) => a + b, 0) / s.length).toFixed(2)} ms\np50 ${pct(s, 0.5).toFixed(2)}  p95 ${pct(s, 0.95).toFixed(2)}\nmax ${s[s.length - 1].toFixed(2)} ms`;
			times.length = 0;
		}
		requestAnimationFrame(tick);
	};
	requestAnimationFrame(tick);
}
