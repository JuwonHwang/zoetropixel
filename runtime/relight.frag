#version 300 es
// ZoetroPixel reference shader: palette-ramp relighting of an exported sprite (GLSL ES 3.00 / WebGL2).
// Inputs are the exported textures of one sprite set, all sampled with NEAREST and no mipmaps:
//   uNormal   <name>_normal.png    view-space normal, rgb = n * 0.5 + 0.5, y up, z toward the viewer (linear data)
//   uPacked   <name>_packed.png    r = AO, g = depth (0.5 = pivot plane, range = frame size in px), b = material id + flags * 32
//                                  (flags: 1 outline, 2 inner line, 4 unlit), a = 255 where solid, 0 = empty
//   uAlbedo   <name>_albedo.png    unlit base color (sRGB)
//   uEmission <name>_emission.png  self-lit color (sRGB)
//   uRamps    <name>_ramps.png     one row per material: x 0..7 ramp dark to light, x 8 = (length, base index, kind)
// Lights do not multiply the albedo. They give a tone per pixel; the tone picks an entry of the material's ramp
// with the same thresholds the baked sprite uses; the light color tints that entry by a bounded amount.
precision highp float;
precision highp int;

uniform sampler2D uNormal, uPacked, uAlbedo, uEmission, uRamps;
uniform vec4 uFrame;        // frame rectangle in the sheet: x, y, w, h (pixels)
uniform float uFlip;        // 1 = mirrored horizontally (normals are mirrored too)
uniform int uLightCount;    // up to 8
uniform vec4 uLightPos[8];  // xyz = position in frame pixels (x right, y down, z toward the viewer), w = kind (0 dir, 1 point, 2 spot)
uniform vec4 uLightDir[8];  // xyz = direction toward the light (dir) or the spot axis, w = cos(half angle)
uniform vec4 uLightColor[8]; // rgb, a = intensity
uniform float uLightRadius[8];
uniform vec3 uAmbient;
uniform float uAmbientLevel; // 0..1
uniform float uTint;         // 0..1
uniform float uFill;         // weight of the lights other than the strongest
uniform int uShadowSteps;    // 0 = no contact shadows
uniform int uMode;           // 0 lit, 1 baked passthrough is done by the caller; 2 normal, 3 depth, 4 ao, 5 material, 6 albedo, 7 emission

in vec2 vPix; // pixel position inside the frame
out vec4 outColor;

struct Kind { float wrap; float deep; float shadow; float light; float specP; float specThr; float aow; };
Kind kindOf(int k) {
	if (k == 1) return Kind(0.15, 0.10, 0.34, 0.70, 0.0, 0.0, 1.0);   // cloth
	if (k == 2) return Kind(0.30, 0.09, 0.30, 0.70, 0.0, 0.0, 0.8);   // skin
	if (k == 3) return Kind(0.00, 0.12, 0.40, 0.64, 18.0, 0.55, 1.2); // metal
	if (k == 4) return Kind(0.05, 0.11, 0.36, 0.68, 28.0, 0.60, 1.0); // chitin
	if (k == 5) return Kind(0.12, 0.10, 0.34, 0.72, 0.0, 0.0, 1.0);   // wood
	if (k == 6) return Kind(0.00, 0.12, 0.38, 0.72, 0.0, 0.0, 1.4);   // stone
	if (k == 7) return Kind(0.60, 0.07, 0.28, 0.60, 40.0, 0.50, 0.5); // liquid
	if (k == 10) return Kind(0.18, 0.10, 0.34, 0.72, 8.0, 0.46, 0.9);
	if (k == 11) return Kind(0.04, 0.10, 0.37, 0.76, 22.0, 0.38, 1.0);
	if (k == 12) return Kind(0.46, 0.04, 0.24, 0.76, 0.0, 0.0, 0.45);
	return Kind(0.08, 0.10, 0.34, 0.70, 0.0, 0.0, 1.0);               // matte
}
int levelOf(int kind, Kind k, float tone, float spec, float nz, float ry, bool hiRes, float gloss) {
	if (kind == 9) return 0;
	if (kind == 8) return nz > 0.80 ? 2 : nz > 0.50 ? 1 : nz > 0.22 ? 0 : -1;
	int l = tone < k.deep ? -2 : tone < k.shadow ? -1 : tone < k.light ? 0 : 1;
	if (kind == 10 && gloss > 0.0) {
		if (spec > 0.12 && abs(ry) < 0.20) l = spec > k.specThr ? 2 : 1;
	} else if (k.specP > 0.0 && gloss > 0.0) {
		if (spec > k.specThr) l = 2;
		else if (kind == 3 && spec > k.specThr * 0.45 && l < 1) l += 1;
		if (kind == 3 && l >= 0 && l < 2 && ry > -0.30 && ry < -0.02) l -= 1;
	} else if (hiRes && tone > 0.95) l = 2;
	return l;
}
ivec2 texel(vec2 pix) { return ivec2(uFrame.xy) + ivec2(uFlip > 0.5 ? uFrame.z - 1.0 - floor(pix.x) : floor(pix.x), floor(pix.y)); }
float depthPx(vec4 packed) { return (packed.g - 0.5) * uFrame.z; }

void main() {
	if (vPix.x < 0.0 || vPix.y < 0.0 || vPix.x >= uFrame.z || vPix.y >= uFrame.w) discard;
	ivec2 t = texel(vPix);
	vec4 packed = texelFetch(uPacked, t, 0);
	if (packed.a < 0.25) discard;
	int packedB = int(packed.b * 255.0 + 0.5);
	int flags = packedB >> 5;
	int mat = packedB & 31;
	vec3 alb = texelFetch(uAlbedo, t, 0).rgb;
	vec3 emi = texelFetch(uEmission, t, 0).rgb;
	vec3 n = normalize(texelFetch(uNormal, t, 0).rgb * 2.0 - 1.0);
	if (uFlip > 0.5) n.x = -n.x;
	if (uMode == 2) { outColor = vec4(n * 0.5 + 0.5, 1.0); return; }
	if (uMode == 3) { outColor = vec4(vec3(packed.g), 1.0); return; }
	if (uMode == 4) { outColor = vec4(vec3(packed.r), 1.0); return; }
	if (uMode == 5) { outColor = vec4(fract(float(mat) * 0.381), fract(float(mat) * 0.619 + 0.3), float(flags) / 7.0, 1.0); return; }
	if (uMode == 6) { outColor = vec4(alb, 1.0); return; }
	if (uMode == 7) { outColor = vec4(emi, 1.0); return; }

	vec3 info = texelFetch(uRamps, ivec2(8, mat), 0).rgb * 255.0;
	int len = int(info.r + 0.5), base = int(info.g + 0.5), kind = int(info.b + 0.5);
	float gloss = texelFetch(uRamps, ivec2(9, mat), 0).g;
	Kind k = kindOf(kind);
	float d0 = depthPx(packed);
	float sum = 0.0, best = 0.0, spec = 0.0;
	vec3 tint = vec3(0.0);
	for (int i = 0; i < 8; i++) {
		if (i >= uLightCount) break;
		vec3 ldir; float att = 1.0; float reach = 1e9;
		if (uLightPos[i].w < 0.5) ldir = normalize(uLightDir[i].xyz);
		else {
			vec3 v = vec3(uLightPos[i].x - vPix.x, vPix.y - uLightPos[i].y, uLightPos[i].z - d0);
			reach = length(v.xy); // the shadow walk stops at the light
			float a = clamp(1.0 - length(v) / max(uLightRadius[i], 1.0), 0.0, 1.0);
			att = a * a;
			ldir = normalize(v);
			if (uLightPos[i].w > 1.5) att *= clamp((-dot(ldir, normalize(uLightDir[i].xyz)) - uLightDir[i].w) / max(1.0 - uLightDir[i].w, 0.001), 0.0, 1.0);
		}
		if (att <= 0.0) continue;
		float c = clamp((dot(n, ldir) + k.wrap) / (1.0 + k.wrap), 0.0, 1.0) * att * uLightColor[i].a;
		if (c <= 0.0) continue;
		// contact shadow: walk the depth map toward the light; an occluder is a nearer surface within a thickness limit
		if (uShadowSteps > 0 && (flags & 1) == 0) {
			float lxy = length(ldir.xy);
			if (lxy > 0.05) {
				vec3 s = vec3(ldir.x / lxy, -ldir.y / lxy, ldir.z / lxy);
				for (int j = 1; j <= 12; j++) {
					if (j > uShadowSteps || float(j) > reach) break;
					vec2 p = vPix + s.xy * float(j);
					if (p.x < 0.0 || p.y < 0.0 || p.x >= uFrame.z || p.y >= uFrame.w) break;
					vec4 q = texelFetch(uPacked, texel(p), 0);
					// empty texels and outline texels (on the silhouette, not on a surface) do not block
					if (q.a < 0.25 || ((int(q.b * 255.0 + 0.5) >> 5) & 1) != 0) continue;
					float ray = d0 + 1.5 + s.z * float(j);
					float dj = depthPx(q);
					if (dj > ray && dj < ray + 14.0) { c = 0.0; break; }
				}
			}
		}
		sum += c;
		best = max(best, c);
		tint += uLightColor[i].rgb * c;
		if (k.specP > 0.0 && c > 0.0) spec = max(spec, pow(max(dot(n, normalize(ldir + vec3(0.0, 0.0, 1.0))), 0.0), k.specP) * min(att * uLightColor[i].a, 1.0) * min(gloss, 1.0));
	}
	// bounded response: the strongest light sets the form, the others add a restrained fill
	float lit = min(best + uFill * (sum - best), 1.0);
	float tone = 0.85 * lit + 0.15 * pow(packed.r, k.aow) * uAmbientLevel;
	int level = levelOf(kind, k, tone, spec, n.z, 2.0 * n.z * n.y, uFrame.z >= 96.0, gloss);
	int idx = clamp(base + level, 0, len - 1);
	vec3 c = texelFetch(uRamps, ivec2(idx, mat), 0).rgb;
	bool unlit = (flags & 4) != 0;
	if (unlit) c = (emi.r + emi.g + emi.b > 0.0) ? emi : alb;
	else if ((flags & 1) != 0) c = lit > 0.75 ? texelFetch(uRamps, ivec2(0, mat), 0).rgb : alb;
	else if ((flags & 2) != 0) c = texelFetch(uRamps, ivec2(max(idx - 2, 0), mat), 0).rgb;
	// bounded tint: lit bands lean toward the light color, shadow bands toward the ambient color
	vec3 tcol = uAmbient;
	if (sum > 0.0001 && level >= 0) {
		vec3 lc = tint / sum;
		lc /= max(max(lc.r, max(lc.g, lc.b)), 0.0001);
		tcol = mix(uAmbient, lc, min(lit * 1.5, 1.0));
	}
	if (!unlit) c *= (1.0 - uTint) + uTint * tcol;
	outColor = vec4(max(c, emi), 1.0);
}
