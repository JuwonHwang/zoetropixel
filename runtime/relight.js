// ZoetroPixel runtime: draws exported sprite sets with palette-ramp relighting (WebGL2). No dependencies.
// It needs only the exported 2D textures and the meta JSON; the 3D model is not used at runtime.
// The fragment shader source (relight.frag) is passed in so the same file serves the app, this demo and other engines.

const VERT = `#version 300 es
uniform vec2 uTarget;   // render target size in pixels
uniform vec2 uPos;      // top-left of the frame in target pixels
uniform vec2 uSize;     // frame size
in vec2 aCorner;
out vec2 vPix;
void main() {
	vPix = aCorner * uSize;
	vec2 p = (uPos + vPix) / uTarget * 2.0 - 1.0;
	gl_Position = vec4(p.x, -p.y, 0.0, 1.0);
}`;
const COPY = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec4 uFrame;
uniform float uFlip;
in vec2 vPix;
out vec4 outColor;
void main() {
	ivec2 t = ivec2(uFrame.xy) + ivec2(uFlip > 0.5 ? uFrame.z - 1.0 - floor(vPix.x) : floor(vPix.x), floor(vPix.y));
	vec4 c = texelFetch(uTex, t, 0);
	if (c.a < 0.5) discard;
	outColor = vec4(c.rgb, 1.0);
}`;

function program(gl, vs, fs) {
	const mk = (type, src) => {
		const s = gl.createShader(type);
		gl.shaderSource(s, src);
		gl.compileShader(s);
		if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
		return s;
	};
	const p = gl.createProgram();
	gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
	gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
	gl.bindAttribLocation(p, 0, "aCorner");
	gl.linkProgram(p);
	if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
	const u = {};
	const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
	for (let i = 0; i < n; i++) {
		const name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, "");
		u[name] = gl.getUniformLocation(p, name);
	}
	return { p, u };
}

export const MODES = { lit: 0, normal: 2, depth: 3, ao: 4, material: 5, albedo: 6, emission: 7 };
export const DEFAULT_ENV = { ambient: [1, 1, 1], ambientLevel: 1, tint: 0.35, fill: 0.35, shadowSteps: 10 };

export class SpriteRenderer {
	constructor(gl, fragSrc) {
		this.gl = gl;
		this.lit = program(gl, VERT, fragSrc);
		this.copy = program(gl, VERT, COPY);
		this.quad = gl.createVertexArray();
		gl.bindVertexArray(this.quad);
		const b = gl.createBuffer();
		gl.bindBuffer(gl.ARRAY_BUFFER, b);
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
		this.target = [1, 1];
		this.fbo = null;
	}
	// Data textures must not be color-converted or premultiplied on upload
	texture(image) {
		const gl = this.gl, t = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, t);
		gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
		gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
		gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
		for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		return t;
	}
	// images: { baked, normal, packed, albedo, emission, ramps } (ImageBitmap or HTMLImageElement); meta: frame size and sheet columns
	makeSet(images, meta) {
		const tex = {};
		for (const [k, im] of Object.entries(images)) tex[k] = this.texture(im);
		return { tex, frame: meta.frame, cols: meta.cols, frames: meta.frames, meta };
	}
	freeSet(set) {
		for (const t of Object.values(set?.tex ?? {})) this.gl.deleteTexture(t);
	}
	// Low-resolution scene target; present() scales it to the canvas with nearest sampling
	begin(w, h, clear = [0, 0, 0, 0]) {
		const gl = this.gl;
		if (!this.fbo || this.target[0] !== w || this.target[1] !== h) {
			if (this.fbo) gl.deleteFramebuffer(this.fbo), gl.deleteTexture(this.color);
			this.color = gl.createTexture();
			gl.bindTexture(gl.TEXTURE_2D, this.color);
			gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
			this.fbo = gl.createFramebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.color, 0);
			this.target = [w, h];
		}
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
		gl.viewport(0, 0, w, h);
		gl.disable(gl.BLEND);
		gl.clearColor(...clear);
		gl.clear(gl.COLOR_BUFFER_BIT);
		gl.bindVertexArray(this.quad);
	}
	present(canvasW, canvasH) {
		const gl = this.gl;
		gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.fbo);
		gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
		gl.blitFramebuffer(0, 0, this.target[0], this.target[1], 0, 0, canvasW, canvasH, gl.COLOR_BUFFER_BIT, gl.NEAREST);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
	}
	rect(set, i) {
		return [(i % set.cols) * set.frame, Math.floor(i / set.cols) * set.frame, set.frame, set.frame];
	}
	// The baked sprite as exported (no runtime lighting)
	drawBaked(set, frame, x, y, flip = false) {
		this.drawTex(set, "baked", frame, x, y, flip);
	}
	// Any texture of the set as stored
	drawTex(set, name, frame, x, y, flip = false) {
		const gl = this.gl, { p, u } = this.copy;
		gl.useProgram(p);
		gl.uniform2f(u.uTarget, ...this.target);
		gl.uniform2f(u.uPos, Math.round(x), Math.round(y));
		gl.uniform2f(u.uSize, set.frame, set.frame);
		gl.uniform4f(u.uFrame, ...this.rect(set, frame));
		gl.uniform1f(u.uFlip, flip ? 1 : 0);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, set.tex[name]);
		gl.uniform1i(u.uTex, 0);
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
	}
	// lights: [{ kind: "dir" | "point" | "spot", pos: [x, y, z] in target pixels (z = height toward the viewer),
	//            dir: [x, y, z] toward the light (dir) or spot axis, color: [r, g, b], intensity, radius, cone }]
	draw(set, frame, x, y, { flip = false, lights = [], env = DEFAULT_ENV, mode = 0 } = {}) {
		const gl = this.gl, { p, u } = this.lit;
		x = Math.round(x), y = Math.round(y);
		gl.useProgram(p);
		gl.uniform2f(u.uTarget, ...this.target);
		gl.uniform2f(u.uPos, x, y);
		gl.uniform2f(u.uSize, set.frame, set.frame);
		gl.uniform4f(u.uFrame, ...this.rect(set, frame));
		gl.uniform1f(u.uFlip, flip ? 1 : 0);
		gl.uniform1i(u.uMode, mode);
		const names = ["normal", "packed", "albedo", "emission", "ramps"], unis = ["uNormal", "uPacked", "uAlbedo", "uEmission", "uRamps"];
		for (let i = 0; i < 5; i++) {
			gl.activeTexture(gl.TEXTURE0 + i);
			gl.bindTexture(gl.TEXTURE_2D, set.tex[names[i]]);
			gl.uniform1i(u[unis[i]], i);
		}
		// the closest or strongest 8 lights of the sprite
		const cx = x + set.frame / 2, cy = y + set.frame / 2;
		const use = lights.length <= 8 ? lights : [...lights].sort((a, b) => score(b, cx, cy) - score(a, cx, cy)).slice(0, 8);
		const pos = new Float32Array(32), dir = new Float32Array(32), col = new Float32Array(32), rad = new Float32Array(8);
		use.forEach((l, i) => {
			const kind = l.kind === "dir" ? 0 : l.kind === "spot" ? 2 : 1;
			// positions become frame-local; a mirrored sprite keeps world-space light directions
			pos.set([(l.pos?.[0] ?? 0) - x, (l.pos?.[1] ?? 0) - y, l.pos?.[2] ?? 0, kind], i * 4);
			dir.set([l.dir?.[0] ?? 0, l.dir?.[1] ?? 0, l.dir?.[2] ?? 1, l.cone ?? 0.8], i * 4);
			col.set([...(l.color ?? [1, 1, 1]), l.intensity ?? 1], i * 4);
			rad[i] = l.radius ?? 100;
		});
		gl.uniform1i(u.uLightCount, use.length);
		gl.uniform4fv(u.uLightPos, pos);
		gl.uniform4fv(u.uLightDir, dir);
		gl.uniform4fv(u.uLightColor, col);
		gl.uniform1fv(u.uLightRadius, rad);
		gl.uniform3f(u.uAmbient, ...env.ambient);
		gl.uniform1f(u.uAmbientLevel, env.ambientLevel);
		gl.uniform1f(u.uTint, env.tint);
		gl.uniform1f(u.uFill, env.fill);
		gl.uniform1i(u.uShadowSteps, env.shadowSteps);
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
	}
}
function score(l, cx, cy) {
	if (l.kind === "dir") return 1e9 * (l.intensity ?? 1);
	const d = Math.hypot(l.pos[0] - cx, l.pos[1] - cy);
	return (l.intensity ?? 1) * Math.max(0, 1 - d / (l.radius ?? 100));
}

// Loads an exported set by the URL of its meta JSON (<name>.json next to the PNG files)
export async function loadSet(renderer, metaUrl) {
	const meta = await (await fetch(metaUrl)).json();
	const base = metaUrl.slice(0, metaUrl.lastIndexOf("/") + 1);
	const images = {};
	await Promise.all(["baked", "normal", "packed", "albedo", "emission", "ramps"].map(async (k) => {
		const blob = await (await fetch(base + meta.images[k])).blob();
		images[k] = await createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none" });
	}));
	const set = renderer.makeSet(images, { frame: meta.frame.w, cols: meta.sheet.cols, frames: meta.frames.length });
	set.clips = Object.fromEntries(meta.clips.map((c) => [c.name, c]));
	set.pivot = meta.conventions.pivot_px;
	set.info = meta;
	return set;
}
