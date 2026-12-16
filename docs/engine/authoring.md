# Authoring an engine asset

An asset is one script in `assets/src/<name>.mjs`. It calls the kit (`src/engine/kit.mjs`) and exports the asset
document. `node assets/build.mjs <name>` writes `assets/<name>.zpa.json`, which the Rust engine reads.

```bash
node assets/build.mjs <name>
Z=engine/target/release/zpx
$Z sizes assets/<name>.zpa.json --out /path/sizes.png --angles 35,90,200   # rest pose at 16..256 px, several directions
$Z still assets/<name>.zpa.json --res 128 --scale 6 --out /path/still.png   # one size, enlarged; --style '{"angle":90}'
$Z clip  assets/<name>.zpa.json <clip> --res 96 --out /path/dir --step 3    # <clip>_strip.png: every 3rd frame; add --gif 4
```

`--style` takes JSON layered over the asset's own `style` (fields: `res`, `angle` 0 = facing the camera, 90 = facing
screen left; `elev`; `light`; `outline` outer|inner|none; `inner_lines` auto|on|off; `bands`; `palette`; ...).

## Coordinates and frame

Rest model space: y up, ground at y = 0, z+ is the front of the character, x+ is screen right seen from the front.
`createKit(name, { size, pivot, style })`: `size` is the world width and height of the square sprite frame, `pivot`
is where the ground point (0, 0, 0) sits in the frame as fractions ([0.5, 0.86] = centered, 14 % above the bottom).
Set `size` and `pivot` so that everything a clip does stays inside the frame. Keep the frame as tight as the
widest clip allows, because a small figure in a big frame wastes pixels.

The camera turns about the vertical axis through the origin. Build the body around x = 0, z = 0 and keep `pivot` x
at 0.5, so the figure stays in the middle of the frame in every direction (`validate` reports `model.axis`
otherwise). `pivot` is where the origin lies seen from the side (view angle 0). At a higher view angle the camera
tilts about the point of the axis that is at the middle of the frame seen from the side, so that point stays in the
middle: seen from straight above the origin is at the middle of the frame. The sheet's metadata (`engine.pivot`,
pixels from a frame's top-left) and the game exports give the origin's place at the sheet's view angle.

## Skeleton

`k.bone(name, [joint x, y, z], { parent, tip, lod })`. A parent must be defined before its children. `tip` is the
end of the bone (needed for IK and springs). `lod: [[16, 1.3], [64, 1]]` scales the bone's subtree by sprite
height (bigger head or weapon at small sizes). Name left/right pairs with the suffixes `L` / `R`.

## Shapes

`k.shape(bone, material, prim, opts)`. All positions are rest model space (not relative to the bone).

Primitives: `k.sphere(r)`, `k.ell(rx, ry, rz)`, `k.box(hx, hy, hz, round)`, `k.cap(a, b, ra, rb)` (tapered
capsule between two points), `k.cone(h, r1, r2, round)` (along y, r1 at the bottom), `k.torus(R, tube)` (around
y), `k.bez(a, b, c, ra, rb)` (quadratic Bezier tube: tails, horns, tentacles, stems),
`k.lathe([[radius, y], ...], { smooth, round, depth_ratio })` (profile turned about y. The local z radius is the x radius times `depth_ratio`, default 1, range 0.1–10. Use `smooth: 2` for a continuous curve),
`k.extrude([[x, y], ...], depth, { bevel, smooth, round })` (2D outline with thickness ±depth along z; `bevel`
thins it toward the outline: blades, leaves, wings, fins, plates).

Options:
- `pos`, `rot` ([x, y, z] degrees, applied Z then Y then X), `scale`: placement of the primitive's local frame.
  `cap` and `bez` already take model-space points, so they need no `pos`.
- `group`: shapes of one group merge with a smooth union of radius `blend` (`k.group(name, blend)`, or `blend`
  per shape); different groups meet with a hard edge. Use one group for skin or flesh that must flow across
  joints, separate groups for armor plates, weapons, clothing layers. `part` (default: the group) is the unit
  inner outlines are drawn between.
- `op: "sub"` carves the shape out of the earlier shapes of its group (eye sockets, mouths, hollows);
  `"int"` intersects.
- `mirror: true` also places the shape reflected across x = 0 on the bone with the swapped L/R suffix.
- `repeat: { type: "radial", n, axis: "y", center, angle }` or `{ type: "linear", n, step: [x, y, z], scale }`.
- `lod: [minRes, maxRes]`: sprite heights at which the shape exists (small ornaments: `[48, 1e9]`).
- `min_px`: thickness floor in pixels (thin things that must not vanish: blades, antennae, stems).
- `priority`: wins a pixel with fewer samples (small features that must read).
- `landmark: [w, h]` with `landmark_max` (default 48): at sprite heights up to `landmark_max` the shape is not
  geometry; it claims exactly w×h pixels at its projected center when the surface there is visible (eyes).
- `pattern: { type, size, amp, axis }`: surface relief. `scales`, `plates` (overlapping segments along the
  axis), `fur`, `noise`, `ridges`. Relief under a third of a pixel is dropped automatically.
- `region: { material, type, size, offset, axis, threshold }`: a second material where the mask holds.
  `stripes`, `spots`, `above` / `below` (along the axis, at `offset` in shape-local units), `front`, `noise`.
  `axis` is a vector `[x, y, z]` (not a letter; only `repeat.axis` takes "x" / "y" / "z"). `offset` and `axis`
  are in the shape's local frame, which equals the bone's frame when the shape has no `pos` and `rot`.
  `scale` of a shape is one number.
- `bend`, `twist` (degrees per unit along local y), `inflate` (surface offset).

## Faces and body profiles

For a rig with separate hip and chest bones, start with `k.group("body", .025)` and
`k.torso({ hips: "hips", chest: "chest", material: "skin", center: [0, 1.4, 0], height: 1, shoulder: .6, waist: .38, pelvis: .54, depth: .65 })`.
Center is the bottom center in rest space. The three widths are full widths. Depth is a ratio. The spine joint belongs about 40% of the way up. Adjust the profiles independently for the actual anatomy.

Start with the front and side silhouettes. Measure the widths at the ribs, waist and hips and halve them for the profile radii. Set depth from the side view. Keep the pelvis on its own bone for bending. Overlap adjacent profiles in one blend group and check the join in a bent pose.

```js
// Example in rest coordinates. Adapt all dimensions to the character.
k.shape("chest", "skin", k.lathe([
  [0, -.31], [.21, -.25], [.176, -.09], [.203, .04],
  [.254, .15], [.287, .25], [.24, .33], [.108, .396], [0, .41]
], { smooth: 2, depth_ratio: .62 }), { pos: [0, 2.02, .006], group: "body" });
```

At small sizes measure the exposed face in pixels after projection. Clear the fringe from the eyes and leave a skin pixel between them. For a face about six pixels wide try two 2×2 eyes. Check both side views. Move the anchors apart if the eyes join. For a narrower face use single pixels. For larger sizes model the eyelid, iris and brow as geometry.

```js
// Define ink, iris and white as flat materials first. The head surface has part or group "face".
for (const sign of [-1, 1]) {
  const pos = [.108 * sign, 2.68, .182];
  const rot = [0, sign * 24, 0];
  const colors = { x: "ink", i: "iris", w: "white" };
  k.pixelMark("head", "face", pos, ["x"], colors, { rot, lod: [16, 41] });
  k.pixelMark("head", "face", pos, ["xx", sign < 0 ? "wi" : "iw"], colors, { rot, lod: [42, 64] });
}
```

`pixelMark(bone, part, pos, rows, colors, options)` draws screen-aligned pixels centered on a bone-attached point. Rows run top to bottom. Use equal-width ASCII strings up to 32×32, with dots for transparency. Each symbol creates one masked landmark. Local +Z points out from the face. Set `rot` to match the surface. Only visible pixels of the same part near the anchor receive ink, so give hair a different part. The optional sphere radius controls depth tolerance (default 0.03). Masks appear only within `lod` (default 1–48). Start the matching geometry above that range.

## Clothing and other soft parts

A garment is recognised by its form, not by its texture: the shape of its hem, its layers, what it covers and
where it hangs from. Texture (`pattern`, `region`) is lost or turns to noise at sprite sizes; build every one of
these features as shapes, and add texture last.

- Hang it from the body. A cloak or cape starts on the shoulders and covers their top; the arms come out from
  under it or through it, never out of its surface. A skirt or robe starts at the waist. Fill the inside (a
  body or an inner layer of the same color) so that the body does not show through gaps.
- Layers are separate shapes, stacked from the top down; each one overlaps the next a little and is a little
  wider, and can have its own value (a darker underside or inner layer) so the layers read.
- The hem carries the character of the material. A straight cut cloth: a smooth `lathe` or `extrude`. Straw,
  grass, feathers, fur, rags, leaves, scales of armour: many pieces with pointed or ragged ends, made once and
  placed around the body with `repeat: { type: "radial" }` (or in a loop with small changes of length and
  angle, so it does not look machine made). Pieces must be at least a pixel wide at the requested height
  (`min_px`) or they vanish.
- Openings (an open front, a slit, a hood's face opening) are cut with `op: "sub"` along the garment's own
  shape, not with a large unrelated solid that leaves a clean geometric edge.
- Loose parts (tails of a scarf, the lower layer of a cloak, sleeves, hanging straps) get their own bones with
  `spring`, so they follow the motion.
- Check it against the concept from its own view and from the back: `node tools/zpx.mjs compare <angle>`.
  A cloak that reads as a cone, a dome or a bell where the concept has layers and a ragged edge is wrong.

## Materials

`k.mat(name, kind, "#rrggbb", opts)`. The kind decides the ramp (how the color changes from shadow to light,
with hue shift) and the shading bands:

| kind | look |
|---|---|
| `matte` | plain surface, 4 bands |
| `cloth` | soft terminator, no highlight |
| `skin` | wrapped light, warm saturated shadows |
| `portrait` | softer occlusion and wider light wrap for a small face |
| `hair` | curved highlight band, controlled by gloss |
| `glossy` | crisp highlights for polished surfaces and glossy fabrics |
| `metal` | high contrast, highlight band, dark horizon band |
| `chitin` | glossy shell, tight highlight, strong rim |
| `wood`, `stone` | low contrast / hard with strong occlusion |
| `liquid` | very soft light, sharp highlight (slime, water) |
| `energy` | unlit and emissive: bright core, saturated edge (magic, fire) |
| `flat` | one color (eyes, markings) |

Options: `ramp: ["#..", ...]` (explicit ramp, dark to light) with `base` index, `emission` 0..1, `gloss`,
`outline`, `shadow_hue` / `light_hue` (degrees in OKLCH the shadows and lights lean toward), `contrast`,
`round` (0..1: shade the shape as one rounded form), `dither`.

Palette advice: 5 to 9 materials. Pick base colors with different lightness so parts separate without lines.
One or two saturated accents, the rest calmer. Avoid pure grey: tint metals and stone.

## Animation

Every clip is rendered at 60 fps. `k.clip(name, { duration, loop, desc, on, osc, smears }, keys)`.

- `k.key(t, pose, { ease, ik })`: `t` in seconds. `pose` is `{ bone: { rot: [x, y, z], pos: [x, y, z],
  scale: [x, y, z], stretch: s } }` (helpers `r(x, y, z)`, `m(x, y, z)`, `rm(rot, pos)`, `st(s)`). Rotations are
  degrees about the bone's joint in the parent's frame, positive x pitches the front of the bone downward
  ... check each rotation in a strip, do not trust the sign. A channel that a key leaves out is interpolated
  between the keys that have it. For a loop, time wraps: do not repeat the first key at the end.
- `ease` shapes the motion INTO that key: `linear`, `hold` (pose held, then a cut), `in`, `out`, `inout`
  (default), `in3`, `out3`, `inout3`, `in5`, `out5`, `back` (overshoots and settles), `backin` (pulls back
  first), `elastic`, `bounce`, `smooth` (spline through the neighboring keys: arcs).
- `stretch: s` scales the bone's subtree along y by s and across by 1/√s (squash and stretch, volume kept).
- IK: `k.ik("legL", "thighL", "shinL", [0, 0, 1])` (pole = bend direction), then `ik: { legL: { pos: [x, y, z], w: 1 } }`
  in keys puts the lower bone's `tip` on that point (planted feet, hands on a weapon). A fifth argument names the
  end bone (`k.ik("legL", "thighL", "shinL", [0, 0, 1], "footL")`): it keeps the orientation its keys give it,
  so a planted foot stays flat while the leg bends.
- Springs: `k.spring(bone, { stiffness, damping, gravity, limit })` makes the bone lag and overshoot its
  animated direction (tails, ears, cloth, antennae, hair): follow-through and overlapping action for free.
  Give spring bones a `tip`.
- `osc: [{ bone, ch: "rot.x" | "pos.y" | "stretch" | ..., amp, freq, phase }]`: sine layered on the keys
  (`freq` = cycles per clip; whole numbers keep a loop closed). Breathing, hover, sway.
- `on: 2` samples the pose every 2nd frame (animating on twos) while springs stay at 60 fps.
- `smears: [{ bone, from, to, span, samples }]`: earlier poses of the bone's shapes drawn together with the
  current one (stretched limb or body on fast frames).

Animation principles to apply, not just list: anticipation before every fast action (a slower key in the
opposite direction), a few frames of very fast motion for the action itself (`in3` / `in5` into the contact
key), overshoot and settle afterward (`back`, `elastic`), offset timing
between body parts (the hips lead, the chest follows, the head and arms follow later), arcs (`smooth`),
weight (heavy things start and stop slowly, squash on landing), holds on strong poses. Different creatures
must move differently.

## Quality bar

Look at every output image. Judge the sprite at 64 px first, then 32 and 128. Check: a clear silhouette in
every direction (parts that stick out of the body mass), distinct value groups, readable face or focal
point, no part lost in another of the same color, no broken or floating shapes in any frame of any clip,
feet that do not slide or sink below the ground, loops that close, the whole motion inside the frame.
Against the concept (`compare`): the same proportions (head, hands, feet, stance width, held things), the same
masses, and every garment and part with the outline the concept gives it.
