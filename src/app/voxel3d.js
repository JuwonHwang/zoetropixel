// 3D view of voxel and mesh models: draws cells as cubes or a mesh model's triangles, and rotates by dragging (WebGL). Same angle convention as sprite rendering (voxel.js render):
// yaw 0 = front (faces z+), yaw 90 = character faces screen left, pitch + = looking down from above
import { partMatrices, TRI } from "./voxel.js";

const RAD = Math.PI / 180;
// 6 faces: outward normal · four corners (relative to cell [x, x+1])
const FACES = [
	{ n: [1, 0, 0], v: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
	{ n: [-1, 0, 0], v: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]] },
	{ n: [0, 1, 0], v: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]] },
	{ n: [0, -1, 0], v: [[0, 0, 1], [0, 0, 0], [1, 0, 0], [1, 0, 1]] },
	{ n: [0, 0, 1], v: [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]] },
	{ n: [0, 0, -1], v: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]] },
];
const UV = [[0, 0], [0, 1], [1, 1], [1, 0]];
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

// model (+ pose) → triangles for exposed faces only: position 3 · normal 3 · color 3 · face UV 2
export function voxelMesh(m, pose = {}) {
	const mats = partMatrices(m, pose);
	const cols = m.colors.map(hex);
	const out = [];
	const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
	// mesh model: its triangles as they are, with the face UV at the middle (no cell edge lines)
	if (m.mesh) {
		for (const p of m.parts) {
			const M = mats.get(p.name), T = p.tris;
			for (let o = 0; o < T.length; o += TRI) {
				const c = cols[T[o + 18] - 1] ?? [1, 0, 1];
				for (let k = 0; k < 18; k += 6) {
					const x = T[o + k], y = T[o + k + 1], z = T[o + k + 2], nx = T[o + k + 3], ny = T[o + k + 4], nz = T[o + k + 5];
					const P = [M[0] * x + M[1] * y + M[2] * z + M[3], M[4] * x + M[5] * y + M[6] * z + M[7], M[8] * x + M[9] * y + M[10] * z + M[11]];
					for (let a = 0; a < 3; a++) (lo[a] = Math.min(lo[a], P[a])), (hi[a] = Math.max(hi[a], P[a]));
					out.push(...P, M[0] * nx + M[1] * ny + M[2] * nz, M[4] * nx + M[5] * ny + M[6] * nz, M[8] * nx + M[9] * ny + M[10] * nz, ...c, 0.5, 0.5);
				}
			}
		}
		return { data: new Float32Array(out), count: out.length / 11, lo, hi };
	}
	for (const p of m.parts) {
		const M = mats.get(p.name);
		const has = new Set(p.voxels.map((v) => `${v[0]},${v[1]},${v[2]}`));
		const tp = (q) => [M[0] * q[0] + M[1] * q[1] + M[2] * q[2] + M[3], M[4] * q[0] + M[5] * q[1] + M[6] * q[2] + M[7], M[8] * q[0] + M[9] * q[1] + M[10] * q[2] + M[11]];
		const tn = (q) => [M[0] * q[0] + M[1] * q[1] + M[2] * q[2], M[4] * q[0] + M[5] * q[1] + M[6] * q[2], M[8] * q[0] + M[9] * q[1] + M[10] * q[2]];
		for (const [x, y, z, ci] of p.voxels) {
			const c = cols[ci - 1] ?? [1, 0, 1]; // color indices are 1-based (0 = empty)
			for (const f of FACES) {
				if (has.has(`${x + f.n[0]},${y + f.n[1]},${z + f.n[2]}`)) continue;
				const n = tn(f.n);
				const q = f.v.map((o) => tp([x + o[0], y + o[1], z + o[2]]));
				for (const P of q) for (let a = 0; a < 3; a++) (lo[a] = Math.min(lo[a], P[a])), (hi[a] = Math.max(hi[a], P[a]));
				for (const k of [0, 1, 2, 0, 2, 3]) out.push(...q[k], ...n, ...c, ...UV[k]);
			}
		}
	}
	return { data: new Float32Array(out), count: out.length / 11, lo, hi };
}

// 4×4 (column-major)
const m4 = {
	mul(a, b) {
		const o = new Float32Array(16);
		for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
		return o;
	},
	T: (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]),
	RX(d) { const c = Math.cos(d * RAD), s = Math.sin(d * RAD); return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]); },
	RY(d) { const c = Math.cos(d * RAD), s = Math.sin(d * RAD); return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]); },
	persp(fov, asp, n, f) {
		const t = 1 / Math.tan((fov * RAD) / 2);
		return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, (2 * f * n) / (n - f), 0]);
	},
};

export function invert4(m) {
	const o = new Float32Array(16);
	const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m;
	const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
	const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
	const det = 1 / (b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06);
	o[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det; o[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det; o[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det; o[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
	o[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det; o[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det; o[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det; o[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
	o[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det; o[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det; o[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det; o[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
	o[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det; o[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det; o[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det; o[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
	return o;
}

const VS = `attribute vec3 aP; attribute vec3 aN; attribute vec3 aC; attribute vec2 aU;
uniform mat4 uM; uniform mat4 uV;
varying vec3 vN; varying vec3 vC; varying vec2 vU;
void main(){ vN = (uV * vec4(aN, 0.0)).xyz; vC = aC; vU = aU; gl_Position = uM * vec4(aP, 1.0); }`;
// light from the viewer's upper-left front (like sprite rendering); cell edges slightly darkened so cells read
const FS = `precision mediump float; varying vec3 vN; varying vec3 vC; varying vec2 vU; uniform float uLine;
void main(){
	if (uLine > 0.5) { gl_FragColor = vec4(vC, 1.0); return; }
	float l = 0.5 + 0.5 * max(dot(normalize(vN), normalize(vec3(-0.35, 0.55, 0.75))), 0.0);
	float e = min(min(vU.x, 1.0 - vU.x), min(vU.y, 1.0 - vU.y));
	float edge = mix(0.88, 1.0, smoothstep(0.0, 0.06, e));
	gl_FragColor = vec4(vC * l * edge, 1.0);
}`;

// one view attached to a canvas. onView(yaw, pitch) fires on every rotation
export function createViewer(canvas, { yaw = 0, pitch = 25, onView, onZoom, onResize, canDrag = () => true } = {}) {
	const gl = canvas.getContext("webgl", { antialias: true, alpha: true, preserveDrawingBuffer: true });
	if (!gl) throw new Error("WebGL is not available");
	const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; };
	const prog = gl.createProgram();
	gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
	gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
	gl.linkProgram(prog);
	gl.useProgram(prog);
	const A = Object.fromEntries(["aP", "aN", "aC", "aU"].map((k) => [k, gl.getAttribLocation(prog, k)]));
	const U = { M: gl.getUniformLocation(prog, "uM"), V: gl.getUniformLocation(prog, "uV"), L: gl.getUniformLocation(prog, "uLine") };
	const mesh = gl.createBuffer(), grid = gl.createBuffer(), hl = gl.createBuffer(), guide = gl.createBuffer();
	let count = 0, gridCount = 0, hlCount = 0, guideCount = 0, center = [0, 0, 0], radius = 10, zoom = 1, model = null, pose = {}, mvp = null;
	const st = { yaw, pitch };
	const bind = (buf) => {
		gl.bindBuffer(gl.ARRAY_BUFFER, buf);
		const S = 44;
		gl.vertexAttribPointer(A.aP, 3, gl.FLOAT, false, S, 0);
		gl.vertexAttribPointer(A.aN, 3, gl.FLOAT, false, S, 12);
		gl.vertexAttribPointer(A.aC, 3, gl.FLOAT, false, S, 24);
		gl.vertexAttribPointer(A.aU, 2, gl.FLOAT, false, S, 36);
		for (const k in A) gl.enableVertexAttribArray(A[k]);
	};
	// what the projection depends on: canvas size and the view (angle · zoom · framing)
	let drawnSize = "";
	const viewKey = () => `${canvas.clientWidth}x${canvas.clientHeight}:${st.yaw}:${st.pitch}:${zoom}:${center}:${radius}`;
	function draw() {
		const dpr = devicePixelRatio || 1;
		const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
		// not on screen (another stage is shown): keep the last projection, which a size of 0 would break
		if (!w || !h) return;
		drawnSize = viewKey();
		if (canvas.width !== w || canvas.height !== h) (canvas.width = w), (canvas.height = h);
		gl.viewport(0, 0, w, h);
		gl.clearColor(0, 0, 0, 0);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		gl.enable(gl.DEPTH_TEST);
		const dist = (radius / Math.sin(15 * RAD)) / zoom;
		const view = m4.mul(m4.T(0, 0, -dist), m4.mul(m4.RX(st.pitch), m4.mul(m4.RY(-st.yaw), m4.T(-center[0], -center[1], -center[2]))));
		mvp = m4.mul(m4.persp(30, w / Math.max(1, h), dist * 0.05, dist * 4), view);
		gl.uniformMatrix4fv(U.M, false, mvp);
		gl.uniformMatrix4fv(U.V, false, view);
		if (gridCount) (bind(grid), gl.uniform1f(U.L, 1), gl.drawArrays(gl.LINES, 0, gridCount));
		if (count) (bind(mesh), gl.uniform1f(U.L, 0), gl.drawArrays(gl.TRIANGLES, 0, count));
		if (guideCount) (bind(guide), gl.uniform1f(U.L, 1), gl.drawArrays(gl.LINES, 0, guideCount));
		// edit-cell outline: no depth test so it shows through
		if (hlCount) (gl.disable(gl.DEPTH_TEST), bind(hl), gl.uniform1f(U.L, 1), gl.drawArrays(gl.LINES, 0, hlCount));
	}
	let raf = 0;
	const redraw = () => raf || (raf = requestAnimationFrame(() => ((raf = 0), draw())));

	// drag = rotate (horizontal yaw · vertical pitch), wheel = zoom, double-click = reset view
	let drag = null;
	const down = (e) => {
		if (e.button !== 0 || !canDrag()) return;
		drag = { x: e.clientX, y: e.clientY, yaw: st.yaw, pitch: st.pitch };
		canvas.setPointerCapture(e.pointerId);
	};
	const move = (e) => {
		if (!drag) return;
		st.yaw = drag.yaw - (e.clientX - drag.x) * 0.5;
		st.pitch = Math.max(-89, Math.min(89, drag.pitch + (e.clientY - drag.y) * 0.4));
		st.yaw = ((st.yaw % 360) + 360) % 360;
		redraw();
		onView?.(st.yaw, st.pitch);
	};
	const up = () => (drag = null);
	const wheel = (e) => {
		e.preventDefault();
		setZoom(zoom * Math.exp(-e.deltaY * 0.0015));
	};
	// zoom 1 = the model's bounding sphere fills the view height
	const setZoom = (z) => ((zoom = Math.max(0.4, Math.min(6, z))), redraw(), onZoom?.(zoom));
	// model-space point → canvas CSS px (null if behind the camera)
	// the projection follows the canvas size and the view: draw first if either changed since the last drawing
	const fresh = () => (!mvp || drawnSize !== viewKey()) && draw();
	const project = (P) => {
		fresh();
		if (!mvp) return null;
		const x = mvp[0] * P[0] + mvp[4] * P[1] + mvp[8] * P[2] + mvp[12], y = mvp[1] * P[0] + mvp[5] * P[1] + mvp[9] * P[2] + mvp[13], w = mvp[3] * P[0] + mvp[7] * P[1] + mvp[11] * P[2] + mvp[15];
		if (w <= 0) return null;
		return [((x / w + 1) / 2) * canvas.clientWidth, ((1 - y / w) / 2) * canvas.clientHeight];
	};
	// picked cell: unproject the screen point to a ray and test it against each part's cell boxes (in part space)
	const pick = (cx, cy) => {
		fresh();
		if (!model || !mvp) return null;
		const r = canvas.getBoundingClientRect();
		const nx = ((cx - r.left) / r.width) * 2 - 1, ny = 1 - ((cy - r.top) / r.height) * 2;
		const inv = invert4(mvp);
		const un = (z) => { const v = [0, 1, 2, 3].map((i) => inv[i] * nx + inv[4 + i] * ny + inv[8 + i] * z + inv[12 + i]); return [v[0] / v[3], v[1] / v[3], v[2] / v[3]]; };
		const o = un(-1), f = un(1), dir = [f[0] - o[0], f[1] - o[1], f[2] - o[2]];
		const mats = partMatrices(model, pose);
		let best = null;
		for (const p of model.parts) {
			const M = mats.get(p.name);
			// bring the ray into part space via the inverse rotation/translation
			const R = [M[0], M[4], M[8], M[1], M[5], M[9], M[2], M[6], M[10]];
			const t = [o[0] - M[3], o[1] - M[7], o[2] - M[11]];
			const lo = [R[0] * t[0] + R[1] * t[1] + R[2] * t[2], R[3] * t[0] + R[4] * t[1] + R[5] * t[2], R[6] * t[0] + R[7] * t[1] + R[8] * t[2]];
			const ld = [R[0] * dir[0] + R[1] * dir[1] + R[2] * dir[2], R[3] * dir[0] + R[4] * dir[1] + R[5] * dir[2], R[6] * dir[0] + R[7] * dir[1] + R[8] * dir[2]];
			// mesh: nearest triangle the ray crosses (Möller–Trumbore), in part space
			if (p.tris) {
				const T = p.tris;
				for (let o = 0; o < T.length; o += TRI) {
					const A = [T[o], T[o + 1], T[o + 2]], e1 = [T[o + 6] - A[0], T[o + 7] - A[1], T[o + 8] - A[2]], e2 = [T[o + 12] - A[0], T[o + 13] - A[1], T[o + 14] - A[2]];
					const pv = [ld[1] * e2[2] - ld[2] * e2[1], ld[2] * e2[0] - ld[0] * e2[2], ld[0] * e2[1] - ld[1] * e2[0]];
					const det = e1[0] * pv[0] + e1[1] * pv[1] + e1[2] * pv[2];
					if (Math.abs(det) < 1e-12) continue;
					const tv = [lo[0] - A[0], lo[1] - A[1], lo[2] - A[2]];
					const u = (tv[0] * pv[0] + tv[1] * pv[1] + tv[2] * pv[2]) / det;
					if (u < 0 || u > 1) continue;
					const qv = [tv[1] * e1[2] - tv[2] * e1[1], tv[2] * e1[0] - tv[0] * e1[2], tv[0] * e1[1] - tv[1] * e1[0]];
					const w = (ld[0] * qv[0] + ld[1] * qv[1] + ld[2] * qv[2]) / det;
					if (w < 0 || u + w > 1) continue;
					const t = (e2[0] * qv[0] + e2[1] * qv[1] + e2[2] * qv[2]) / det;
					if (t < 0 || (best && t >= best.t)) continue;
					const at = [lo[0] + ld[0] * t, lo[1] + ld[1] * t, lo[2] + ld[2] * t];
					best = { t, part: p.name, point: at.map((x) => Math.round(x * 10) / 10), voxel: null, color: model.colors[T[o + 18] - 1], at };
				}
				continue;
			}
			for (const v of p.voxels) {
				let t0 = -Infinity, t1 = Infinity, ax = 0;
				for (let a = 0; a < 3 && t0 <= t1; a++) {
					if (Math.abs(ld[a]) < 1e-9) { if (lo[a] < v[a] || lo[a] > v[a] + 1) t0 = Infinity; continue; }
					let ta = (v[a] - lo[a]) / ld[a], tb = (v[a] + 1 - lo[a]) / ld[a];
					if (ta > tb) [ta, tb] = [tb, ta];
					if (ta > t0) (t0 = ta), (ax = a);
					t1 = Math.min(t1, tb);
				}
				// face = outward normal of the entry face (part space); adding places the cell on that side
				if (t0 <= t1 && t1 >= 0 && (!best || t0 < best.t)) best = { t: t0, part: p.name, voxel: v.slice(0, 3), face: [0, 1, 2].map((a) => (a === ax ? (ld[a] > 0 ? -1 : 1) : 0)), color: model.colors[v[3] - 1], at: [v[0] + 0.5, v[1] + 0.5, v[2] + 0.5] };
			}
		}
		if (best) {
			const M = mats.get(best.part), c = best.at;
			best.world = [M[0] * c[0] + M[1] * c[1] + M[2] * c[2] + M[3], M[4] * c[0] + M[5] * c[1] + M[6] * c[2] + M[7], M[8] * c[0] + M[9] * c[1] + M[10] * c[2] + M[11]];
		}
		return best;
	};
	const reset = () => ((st.yaw = yaw), (st.pitch = pitch), setZoom(1), onView?.(st.yaw, st.pitch));
	canvas.addEventListener("pointerdown", down);
	canvas.addEventListener("pointermove", move);
	canvas.addEventListener("pointerup", up);
	canvas.addEventListener("pointercancel", up);
	canvas.addEventListener("wheel", wheel, { passive: false });
	canvas.addEventListener("dblclick", reset);
	// a new size moves every projected point: draw now and let the owner place its overlays again
	const ro = new ResizeObserver(() => canvas.clientWidth && canvas.clientHeight && (draw(), onResize?.()));
	ro.observe(canvas);

	return {
		get yaw() { return st.yaw; },
		get pitch() { return st.pitch; },
		get zoom() { return zoom; },
		// one zoom step in or out (dir 1 · -1); fit = back to the whole model, keeping the angle
		zoomStep: (dir) => setZoom(zoom * 1.25 ** dir),
		// draw now instead of on the next animation frame (a hidden window gets none)
		drawNow: () => draw(),
		fit: () => setZoom(1),
		project,
		pick,
		canvas,
		// draws one cell's outline (part space); null clears it
		highlight(part, cell, color = [1, 1, 1]) {
			const g = [];
			if (model && part && cell) {
				const M = partMatrices(model, pose).get(part);
				if (M) {
					const P = (o) => { const q = [cell[0] + o[0], cell[1] + o[1], cell[2] + o[2]]; return [M[0] * q[0] + M[1] * q[1] + M[2] * q[2] + M[3], M[4] * q[0] + M[5] * q[1] + M[6] * q[2] + M[7], M[8] * q[0] + M[9] * q[1] + M[10] * q[2] + M[11]]; };
					for (let a = 0; a < 3; a++)
						for (const u of [0, 1]) for (const w of [0, 1]) {
							const s = [0, 0, 0], e = [0, 0, 0];
							s[(a + 1) % 3] = e[(a + 1) % 3] = u;
							s[(a + 2) % 3] = e[(a + 2) % 3] = w;
							e[a] = 1;
							g.push(...P(s), 0, 1, 0, ...color, 0, 0, ...P(e), 0, 1, 0, ...color, 0, 0);
						}
				}
			}
			gl.bindBuffer(gl.ARRAY_BUFFER, hl);
			gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(g), gl.DYNAMIC_DRAW);
			hlCount = g.length / 11;
			redraw();
		},
		// Frame-size guide: closed loops of [x, y, z] (cross-sections, bottom to top), drawn as lines with vertical edges
		// joining loops that have the same number of corners. null clears it
		setGuide(loops) {
			const g = [], c = [0.96, 0.72, 0.3];
			const seg = (a, b) => g.push(...a, 0, 1, 0, ...c, 0, 0, ...b, 0, 1, 0, ...c, 0, 0);
			(loops ?? []).forEach((l, i) => {
				l.forEach((p, k) => seg(p, l[(k + 1) % l.length]));
				const prev = loops[i - 1];
				if (prev?.length === l.length) l.forEach((p, k) => seg(prev[k], p));
			});
			gl.bindBuffer(gl.ARRAY_BUFFER, guide);
			gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(g), gl.STATIC_DRAW);
			guideCount = g.length / 11;
			redraw();
		},
		// keep: when only cells changed by editing, keep center, grid and zoom
		setModel(m, ps = {}, keep = false) {
			model = m;
			pose = ps;
			const me = voxelMesh(m, ps);
			gl.bindBuffer(gl.ARRAY_BUFFER, mesh);
			gl.bufferData(gl.ARRAY_BUFFER, me.data, gl.STATIC_DRAW);
			count = me.count;
			if (keep) return redraw();
			if (!isFinite(me.lo[0])) (me.lo = [-4, 0, -4]), (me.hi = [4, 8, 4]);
			center = [0, 1, 2].map((a) => (me.lo[a] + me.hi[a]) / 2);
			radius = Math.max(4, Math.hypot(me.hi[0] - me.lo[0], me.hi[1] - me.lo[1], me.hi[2] - me.lo[2]) / 2);
			// floor grid (y = 0)
			const R = Math.ceil(radius * 1.4), g = [];
			const cx = Math.round(center[0]), cz = Math.round(center[2]);
			for (let i = -R; i <= R; i++) {
				const c = i === 0 ? [0.36, 0.38, 0.44] : [0.22, 0.23, 0.27];
				g.push(cx + i, 0, cz - R, 0, 1, 0, ...c, 0, 0, cx + i, 0, cz + R, 0, 1, 0, ...c, 0, 0);
				g.push(cx - R, 0, cz + i, 0, 1, 0, ...c, 0, 0, cx + R, 0, cz + i, 0, 1, 0, ...c, 0, 0);
			}
			gl.bindBuffer(gl.ARRAY_BUFFER, grid);
			gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(g), gl.STATIC_DRAW);
			gridCount = g.length / 11;
			redraw();
		},
		// animation playback: change only the mesh; keeping center, grid and zoom stops the view from jittering
		setPose(ps = {}) {
			if (!model) return;
			pose = ps;
			const me = voxelMesh(model, ps);
			gl.bindBuffer(gl.ARRAY_BUFFER, mesh);
			gl.bufferData(gl.ARRAY_BUFFER, me.data, gl.STATIC_DRAW);
			count = me.count;
			redraw();
		},
		setView(y, p) {
			if (y != null) st.yaw = y;
			if (p != null) st.pitch = p;
			redraw();
		},
		reset,
		dispose() {
			ro.disconnect();
			cancelAnimationFrame(raf);
			gl.getExtension("WEBGL_lose_context")?.loseContext();
		},
	};
}
