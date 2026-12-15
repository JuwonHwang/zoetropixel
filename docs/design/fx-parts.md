# FX assets and swappable parts

Two changes to what an asset is. Branch: `fx-parts`.

1. **FX leave the model.** An effect (muzzle flash, dust, sparks, a slash) becomes an asset of its own, kept in the
   project like any other asset. A model's clip places FX on its bones at given times. The sheet of a model is drawn
   as the body and, separately, the FX in front of and behind the body, so the game can blend FX (additive, tinted)
   and reuse them.
2. **Parts are swappable.** A part (helmet, sword, cannon) is an asset that hangs shapes on bones by name. A model
   names slots and the parts they hold; parts are shared by every model whose skeleton has the bones they use. A
   sheet is drawn for each combination the user picks; the game chooses a sheet, nothing is composed at run time.

**Outcome of the FX part (2026-12-15): FX are not part of the app.** Steps 0 to 2 were built (FX assets placed
on model clips, drawn as layers apart from the body, stored and exported), then removed again by the user's
decision: the app makes the figure and its motion; effects and hit stops are the game's. The engine has no
particles, trails, FX placements, FX layers or hit stops any more; a model's clips hold keys, `osc`, `on` and
`smears`. Fields of those kinds left in saved documents are ignored. The sections below record the design and
what was measured, for the parts that build on it (commit `d128b24` holds the FX implementation).

FX came first: they settle what stays in a model document, and parts build on that. Before either, the agent
stops making effects (step 0): effects made inside a model cannot be told apart from the body afterwards (mech's
muzzle flash is a shape like any other), so they are left out from the start and added as FX when needed.

The app was never released: old documents are not migrated. The examples in `assets/src/*.mjs` are rebuilt in the
new form.

## What there was before this plan

- A clip holds `osc`, `hitstops`, `smears`, `trails` and `bursts` (`engine/src/spec.rs` Clip). `anim.rs` turns
  trails and bursts into `extras` of a frame, which `render.rs` draws in the same scene as the body (groups 1000+
  and 2000+), so FX pixels and body pixels are one image.
- Effects made of shapes are model shapes on extra bones: mech's muzzle flash (`flash` bone) and charge glow
  (`charge` bone) are hidden by keying their scale to 0.01 in every key of every clip.
- An asset is one skeleton and one list of shapes. Nothing names a slot or a variant.

Counts in the examples: mech 18 bursts over 3 clips (9 in `fire`); wisp 12 bursts and 1 trail over 3 clips;
swordsman 4 bursts; beast 2 bursts.

## FX

### Step 0: the agent makes no effects

- Candidate image prompts ask for the subject itself, without effects around it or coming from it (sparks,
  muzzle flashes, projectiles, smoke, dust, speed lines, halos). A body made of fire, light or smoke stays.
- `AGENT_ENGINE.md` (**No effects**): no effect shapes in the model, no particles or trails in clips; an effect the
  user asks for becomes the motion that goes with it, and the reply says the effect is added separately. Smears
  stay: they are motion of the body.
- The agent's copy of `docs/engine/authoring.md` leaves out `bursts` and `trails` (the `<!-- fx -->` blocks).
- `project::new_fx`: a task's result (submit, and `validate` with a job) may keep or remove the particles and trails
  the asset had, not add or change any (`job.fx`). Hand edits in the studio are not limited.
- Checked by running the whole pipeline once with the agents (issue #2), on a subject that invites effects
  ("a small goblin mage that shoots fire from the tip of its staff", Claude Code and Codex, 2026-12-15): the
  candidate prompts asked for no flames, sparks or glow and none of the 4 images had any; the model has no effect
  shapes or emissive materials; idle and cast have no particles or trails, and the replies say the fire is added
  separately. A fix asking for sparks at the staff tip changed only the motion of cast (a shake and a recoil) and
  said the same. The agent never tried to add particles, so `job.fx` was checked by running `validate` on a copy
  with an added burst.

### What moves and what stays

| Now in a clip | After | Why |
|---|---|---|
| `bursts` | FX asset (emitter), placed by the clip | Reusable; drawn into the FX layer |
| `trails` | FX asset (ribbon style), placed on a bone edge by the clip | The ribbon follows the host bone, so it is drawn with the host's pose, but into the FX layer |
| shapes on effect bones (mech `flash`, `charge`) | FX asset with its own shapes and timeline | No more hiding by scale 0.01 |
| `smears` | stay in the clip | A smear is ghosts of the body itself |
| `osc` | stays in the clip | Motion of the body |
| `hitstops` | removed from the engine (after step 2) | The game freezes the sprite at a hit at run time |

### Documents

An FX asset is an engine asset with `kind: "fx"`: materials, emitters, ribbons, shapes on its own small skeleton
(often one bone) and one or more clips. It has its own frame (`view`) so it can be drawn and exported on its own
(an explosion used anywhere in the game).

A model clip places FX:

```jsonc
"fx": [
  { "use": "fx/muzzle-flash", "clip": "fire", "bone": "barrel", "pos": [0, 0.1, 0.4], "rot": [0, 0, 0],
    "t": 0.35, "scale": 1, "seed": 3 },
  { "use": "fx/slash", "bone": "blade", "pos": [0.3, 1.1, 0.2], "t": 0.2 }
]
```

A ribbon is a trail of the FX asset on its own bone (`a`, `b`, `from`, `to` in the FX clip's time); the placement
puts that bone on the host bone, so the ribbon is swept by the host's motion. The placement has no `edge`.

`use` is the FX asset's path in the project. The engine gets the FX documents a clip uses with the model (the app
reads them from the project; the CLI from paths), so a render needs no file access of its own.

### Drawing

Per frame, two scenes: the body (shapes and smears) and the FX (placed FX assets, ribbons and particles), each with
its depth. Per pixel, an FX pixel nearer than the body goes to **fx front**, one behind it to **fx back**. Outputs of
a model sheet: `sheet.png` (body), `sheet.fx.png` (front), `sheet.fx-back.png` (back), with the same layout; the game
draws back, body, front. Albedo and normal maps are for the body only. Frames without FX skip the second scene.

To measure: render time of a sheet with FX (two scenes on frames that have FX), against now.

### App

- New asset: "FX" next to request / blank model / example. An FX asset's stages: request → FX (studio: shapes,
  emitters, timeline) → sheet.
- The animation stage's timeline shows placed FX as bars; picking an FX asset from the project places it on the
  selected bone at the playhead. The inspector edits `use`, bone, position, time and seed.
- Agent tasks: "fx" (author an FX asset) and placing FX in the "clip" and "fix" tasks; AGENT.md and the kit
  (`src/engine/kit.mjs`) gain `kit.fx(...)` and `clip.fx(...)`.
- Export: the body sheet as now, plus `_fx` and `_fx-back` PNGs; the JSON names them; Godot gets three
  AnimatedSprite2D frames sets with the same timing.
- Checks: a clip that uses an FX asset that does not exist; an FX placed on a missing bone; FX pixels outside the
  frame.

### Steps

1. Engine: `kind: "fx"` assets, `fx` placements in clips, bursts and trails as FX; drawing into two layers; sheet
   and preview outputs; tests. Examples rebuilt (mech flash and charge, wisp, swordsman).
2. App: FX assets in the project and the studio, placing FX on the timeline, export of the layers.
3. Agent: the "fx" task and FX placement in clip and fix tasks.

### Progress of step 1 (engine)

Done:

- `Asset.kind` ("fx") and `Clip.fx` (`spec::FxUse`: `use`, `clip`, `bone`, `pos`, `rot`, `scale`, `t`, `seed`).
  `pos` is in the model's rest space, like shape positions; `t` is real time, like `Burst::t`.
- Drawing (`engine/src/fx.rs`): for a clip that places FX, the model and the FX assets are put together into one
  asset, with the FX assets' bones, shapes, groups and materials named `fx<i>/...`. Per frame the placed FX get
  host bone × placement × FX pose; while an FX does not play its bones are off (`Frame.off`). Its trails and bursts
  are made by `Player::effects` with the placement's transform at the time of each sample (particles leave from
  where the bone was when they were emitted). At most 16 placements per clip.
- Two passes (`render::Pass`): the body (model shapes, smears) and the FX (FX shapes, trails, particles). An FX pixel
  goes to `fx_front` when it is nearer than the body or there is no body, otherwise to `fx_back`. `baked` holds
  back, body and front together; albedo, normal and the other maps are the body's. Frames without FX draw one
  pass and keep empty layers.
- The model's materials keep their ids in the put-together asset (FX materials are numbered after them), and only
  the model's count toward the limit of 32.
- Placements that cannot be drawn (missing FX asset, not `kind: "fx"`, missing clip, missing bone, an FX asset that
  places FX) are left out and named by `fx::check`.
- Outputs: the CLI `export` writes `<name>.png` (body), `<name>_fx.png` and `<name>_fx-back.png` and names them in
  the JSON; `clip` and `export` read FX assets from `--fx-dir`. `sheet::render_fx` gives `Sheet.layers` and
  `meta.fx`. The studio preview has `fx` and `fx_back` images, and the lit view draws back, lit body, front.
- Tests: `engine/tests/fx.rs` (a muzzle-flash FX asset, `tests/fixtures/engine/fx/muzzle-flash.zpa.json`, on the
  mech's barrel) and `fx_are_layers_apart_from_the_body` in `engine/tests/engine.rs`.

Render time per frame at 64 px, release build, three runs each (before → after the two passes):

| Clip | Before (ms) | After (ms) |
|---|---|---|
| mech fire (9 bursts) | 2.76–2.88 | 2.94–3.09 |
| mech walk (2 bursts) | 2.81–3.11 | 2.89–2.90 |
| wisp cast (5 bursts, 1 trail) | 3.89–4.10 | 4.28–4.34 |
| swordsman attack (4 bursts) | 1.52–1.65 | 1.69–1.74 |
| swordsman idle (none) | 1.41–1.43 | 1.45–1.46 |
| mech fire with the muzzle flash placed (8 bursts + FX) | — | 2.80–3.07 |

Left for step 2, on purpose:

- The app passes no FX assets yet (`render_clip`, `sheet::render` use an empty library), and its stored sheet keeps
  `baked` as the composite. The bundled examples (`assets/`) still use bursts, trails and effect bones: the app
  shows them as examples and could not draw FX assets yet, so converting them now would drop their effects there.
  They are converted with step 2.
- The check for FX pixels outside the frame, and `fx::check` in the agent's `validate`.

### Progress of step 2 (app)

Done:

- FX assets in the project: "A blank FX (by hand)" in the new-asset dialog (and `from: "fx"` of MCP `docs new`)
  makes an engine asset with `kind: "fx"`: one bone at the origin, a flash cone along +z, sparks and a 0.3 s clip
  "play". It goes through the model and animation stages like a model. The project listing reads `kind` and, of an
  FX asset, its clips and their lengths from the engine asset (`Card.kind`, `Card.clips`).
- Renders read the FX assets a clip places from the project: the studio preview gets the project folder
  (`engine_render`'s `project`), sheet renders find it above the asset folder (`folder::project_root`). An FX
  asset is read as saved; a saved change to one draws the open model again.
- Placing: "Placed FX" in the animation inspector (models only). Its fields: FX asset,
  clip, start, bone, position, rotation, scale, seed. The timeline shows each placement as a bar from its start for
  the length of the FX clip. A placement the engine leaves out (missing FX asset,
  clip or bone) is marked on its card with the reason.
- Versions store `sheet.fx.png` and `sheet.fx-back.png` when the sheet has FX (image keys `<src>:fx`,
  `<src>:fxb`; version flag `fx`). `sheet.png` stays the composite the board shows.
- Export: a lit export (unshaded color or normal map, which are the body's) of a version with FX also writes
  `<name>_fx.png` and `<name>_fx-back.png`, cut with the same frames; the JSON names them (`fx`, `fxBack`), and a
  Godot export writes a SpriteFrames for each (`<name>_fx.tres`, `<name>_fx-back.tres`) with the body's animations.
  An unlit export needs no layers: its sheet is the composite.
- The studio's live-lighting view and the board's game-light preview draw the back layer, the lit body and the
  front layer.

Changed from the plan: the export's main image stays the composite instead of the body, so a game that does not
light the sprite keeps working unchanged; the body is the unshaded color sheet and normal map.

### Decided after step 2

- Models hold no effects. The studio edits particles and trails only in FX assets (`EFFECTS.<kind>.kind` in
  `src/app/studio/schema.js`); a model's animation inspector and timeline do not show them.
- Hit stops are removed from the engine: no `Clip.hitstops`, no frame shake or flash, no pose/output time
  split. A clip's length is its `duration`. The game freezes the sprite at a hit at run time. Smears stay in the
  model: they are earlier poses of the body itself.
- The bundled examples have no particles, trails, hit stops or effect shapes any more: mech's muzzle flash and
  charge glow, swordsman's and crustacean's slash arcs, wisp's rings, and the materials only they used.
- Documents already saved are not migrated by the app. They were cleaned by hand where there were any.

### FX removed

FX are left out of the app altogether (step 3 is dropped):

- Engine: no `Trail`, `Burst` or `FxUse`, no `Asset.kind`, no `fx` module, one render pass and no FX layers in
  `Layers`, `Sheet`, the preview blob or exports; the CLI has no `--fx-dir`. `project::new_fx` (`job.fx`) is gone
  with them. Saved `bursts`, `trails`, `fx` and `kind` fields are ignored.
- App: no FX assets, no "Placed FX", no particle or trail sections, no `:fx` / `:fxb` sheet images, no FX files in
  exports.
- The agent: the authoring guide has no effect blocks any more (and the app no longer cuts them out); the model
  holds no effect shapes, and replies say the game adds the effect.

## Parts

### Documents

A part asset has `kind: "part"`: materials and shapes, each on a bone **by name** (`helmet` on `head`), and
optionally its own bones under a named parent (a sword's `blade` bone under `handR`, so trails and FX can hang on
it). A part lists the bones it needs.

A model names slots and what they hold:

```jsonc
"slots": {
  "head":   { "default": "parts/helmet-iron", "options": ["parts/helmet-iron", "parts/hood", null] },
  "weapon": { "default": "parts/sword", "options": ["parts/sword", "parts/axe"] }
}
```

`null` is an empty slot. A model's own shapes are the body that every combination has.

### Sheets

A version is rendered for one combination (the defaults, or one the user picks). The sheet stage lists
combinations; "render all" draws each. Files: `versions/v<n>/<combination>/sheet*.png`, and the export names them
(`knight_sword-helmet.png`). The JSON lists the combination.

### Checks

A part that needs a bone the model lacks; a part's shapes outside the frame in some clip; two parts on one slot.

### Steps

4. Engine: part assets, slots, assembling a combination before drawing, tests.
5. App: part assets in the project, slots in the model inspector, combinations in the sheet stage and export.
6. Agent: the "part" task (author a part for a given skeleton).

## Questions left

- Does an FX asset carry its own palette ramp rules, or always take the model's palette? (Proposal: the model's
  palette when placed, its own when exported alone.)
- Ribbons need an edge on the host bone; does the edge belong to the placement (above) or to a part (a sword part
  names its edge)? With parts in place, the part is the better home.
- How many combinations is "render all" allowed to draw before it asks (render time × combinations)?
