# Using exported sprite sets in a game

`zpx export <asset.zpa.json> --res <size> --out <dir>` (or Export in the Engine studio) writes one sprite set.
A game needs only these 2D files. The 3D model is not used at runtime.

## Files

| File | Content | Color space | Sampling |
|---|---|---|---|
| `<name>.png` | Baked sprite (final colors under the baked light), transparent background | sRGB | nearest |
| `<name>_albedo.png` | Unlit base color of each pixel's material; outline pixels carry the outline color | sRGB | nearest |
| `<name>_normal.png` | Shading normal (smoothed over about one pixel, pulled toward the form's center) | linear data | nearest |
| `<name>_normal_geo.png` | Geometric normal of the surface | linear data | nearest |
| `<name>_depth.png` | 16-bit depth | linear data | nearest |
| `<name>_ao.png` | Ambient occlusion, 255 = open | linear data | nearest |
| `<name>_emission.png` | Self-lit color, black where none | sRGB | nearest |
| `<name>_material.png` | R = material id, G = gloss, B = flags (1 outline, 2 inner line, 4 unlit) | linear data | nearest |
| `<name>_motion.png` | Screen motion since the previous frame: R, G = (127.5 + 8 · pixels) / 255, x right, y down | linear data | nearest |
| `<name>_alpha.png` | Coverage, 0 or 255 | linear data | nearest |
| `<name>_packed.png` | R = AO, G = depth (8 bit), B = material id + flags · 32, A = 255 where solid (0 = empty) | linear data | nearest |
| `<name>_ramps.png` | 16 × N lookup: row = material id; x 0..7 ramp from dark to light; x 8 = (ramp length, base index, kind); x 9 = (emission, gloss); x 10 = outline color | sRGB colors, data in x 8..9 | nearest, no mipmaps |
| `<name>.json` | Frame rectangles, clips (first frame, count, loop, frame durations), materials, palette, conventions | | |
| `<name>_<clip>.gif` | Preview of each clip | | |
| `frames/` | One PNG per frame (with `--frames`) | sRGB | |
| `<name>.asset.json` | The editable source document the set was rendered from | | |
| `relight.glsl` | Reference fragment shader | | |

All sheets have the same layout: frame `i` is at column `i % cols`, row `i / cols`, every frame `frame.w × frame.h`.
Every channel of a frame covers exactly the same pixels as the baked sprite.

Import rules that matter:

- Data textures (`normal`, `normal_geo`, `depth`, `ao`, `material`, `motion`, `packed`, the data columns of
  `ramps`) must be loaded without sRGB decoding, without premultiplied alpha, without mipmaps and without
  compression that changes values (material ids are exact byte values).
- Every texture is sampled with nearest filtering. Draw sprites at integer positions and integer scale.
- Normals: `n = rgb · 2 − 1`, view space, x right, y up, z toward the viewer. When a sprite is mirrored
  horizontally, negate `n.x`.
- Depth: `d = (value / 65535 − 0.5) · range_px` pixels toward the viewer from the pivot plane
  (`conventions.depth.range_px` = frame size). The 8-bit copy in `packed.g` uses `value / 255`.
- The pivot (`conventions.pivot_px`, from the top-left of a frame) is the ground contact point of the model's origin.
- Frames last 1/60 s each (`clips[].durations_ms`). A clip with `loop: false` stops on its last frame.

## Baked only

Draw `<name>.png` with nearest sampling. Nothing else is needed.

## Runtime lighting (palette-ramp relighting)

Pixel art keeps a small set of chosen colors per material. Multiplying the albedo by a light produces colors
outside that set and smooth gradients. This shader does not do that. For each pixel it

1. computes one tone from the lights: `N·L` per light with the material's wrap, distance and cone falloff, a short
   contact shadow walked through the depth map toward the light (an occluder counts only within a thickness limit
   of 14 px), the strongest light at full weight and the others at `uFill`, AO on the ambient part only;
2. picks an entry of the material's ramp with the same thresholds the baked sprite uses (per material kind:
   matte, cloth, skin, metal, chitin, wood, stone, liquid; energy and flat are not lit);
3. tints that entry by a bounded amount (`uTint`) toward the light color on lit bands and the ambient color on
   shadow bands;
4. keeps outline, inner-line and unlit pixels under their own rules, and adds emission on top.

Files: `runtime/relight.frag` (GLSL ES 3.00), `runtime/relight.js` (WebGL2 module: `SpriteRenderer`, `loadSet`),
`runtime/index.html` + `runtime/demo.js` (test scene). `engine/src/relight.rs` is the same algorithm on the CPU.

```js
import { SpriteRenderer, loadSet } from "./relight.js";
const R = new SpriteRenderer(gl, await (await fetch("./relight.frag")).text());
const set = await loadSet(R, "./demo/64/swordsman/swordsman.json");
R.begin(320, 180, [0.05, 0.05, 0.08, 1]);            // low-resolution scene target
R.draw(set, frame, x, y, { lights: [
	{ kind: "dir", dir: [-0.5, 0.6, 0.6], color: [1, 0.95, 0.9], intensity: 1 },
	{ kind: "point", pos: [200, 90, 24], color: [1, 0.5, 0.2], intensity: 1.3, radius: 110 },
], env: { ambient: [0.6, 0.65, 0.9], ambientLevel: 0.7, tint: 0.4, fill: 0.35, shadowSteps: 10 } });
R.present(canvas.width, canvas.height);              // nearest upscale
```

Test scene: `node runtime/build-demo.mjs 32 64 128`, then serve `runtime/` over HTTP
(`python3 -m http.server --directory runtime 5391`) and open `index.html`.
`?bench=1` runs the timing configurations and prints a JSON table.

### Other engines

The shader uses only `texelFetch`, integer math and loops with fixed bounds.

- **Godot 4**: a `CanvasItem` shader with the five textures as `uniform sampler2D` (`filter_nearest`,
  `repeat_disable`; data textures imported with "sRGB → linear" off and compression "Lossless"). Replace
  `texelFetch(tex, ivec2, 0)` by the same call (available in Godot's shading language), pass lights as uniform
  arrays, and take `uFrame` from the sprite's region. Lights of Godot's own 2D light system are not used.
- **Unity (URP)**: a custom unlit sprite shader (HLSL). `texelFetch` → `Texture2D.Load(int3(x, y, 0))`. Textures:
  Filter Mode = Point, Compression = None, sRGB off for data textures, Generate Mip Maps off. Texture rows start
  at the bottom in Unity: use `y = height − 1 − y` when loading, and keep normals as they are.
- **Custom engines**: bind the five textures, draw one quad per sprite with `vPix` = pixel position inside the
  frame, set the uniforms listed at the top of `relight.frag`.

### Limits

- The shadow uses one depth layer: surfaces hidden behind the front one are unknown, so a shadow is at most
  `shadowSteps` pixels long and misses occluders behind the visible surface. Sprites do not shadow each other.
- Depth is relative to each sprite's own pivot plane; there is no scene depth, so a point light's height against
  a sprite is an artistic value.
- The band choice has no memory between frames at runtime (the baked sprite has frame stabilization); a moving
  light can make a band edge change by one pixel per frame.
- Strong colored light on a saturated material cannot leave the ramp: red cloth under blue light gets darker and
  slightly tinted, not purple. This is the intended trade-off.
- Up to 8 lights per sprite. Cost grows with lights × shadow steps per covered pixel.
- Roughness, metallic, specular and height are not exported as separate maps: gloss (`material.g`), the material
  kind (`ramps` x 8) and depth stand in for them.
