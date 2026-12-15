// Asset document: the editable source data of a model (bones, shapes, materials, clips).
// All positions are in rest model space: y up (ground at 0), z+ front, x+ screen right seen from the front.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

fn one() -> f32 {
    1.0
}
fn t() -> bool {
    true
}
fn body() -> String {
    "body".into()
}
fn lod_all() -> [f32; 2] {
    [0.0, 1e9]
}
fn z3() -> [f32; 3] {
    [0.0; 3]
}
fn o3() -> [f32; 3] {
    [1.0; 3]
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Asset {
    #[serde(default)]
    pub name: String,
    /// "fx": an effect (muzzle flash, dust, slash) that model clips place on their bones (Clip::fx); empty: a model.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub kind: String,
    /// Set by fx::assemble: shapes from this index on belong to placed FX assets. Not part of the document.
    #[serde(skip)]
    pub fx_from: Option<usize>,
    #[serde(default)]
    pub desc: String,
    /// Frame: world units spanned by the square sprite frame, and the model-space point at the pivot.
    pub view: ViewBox,
    pub bones: Vec<Bone>,
    pub materials: BTreeMap<String, Material>,
    #[serde(default)]
    pub groups: BTreeMap<String, Group>,
    pub shapes: Vec<Shape>,
    #[serde(default)]
    pub springs: Vec<Spring>,
    #[serde(default)]
    pub ik: Vec<IkChain>,
    #[serde(default)]
    pub clips: BTreeMap<String, Clip>,
    /// Style defaults of this asset (render settings layer on top).
    #[serde(default)]
    pub style: serde_json::Value,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct ViewBox {
    /// World units spanned by the frame side.
    pub size: f32,
    /// Pivot position inside the frame as a fraction: [0.5, 0.9] = centered, near the bottom. This is where the
    /// origin lies seen from the side (view angle 0); see `at` for other view angles.
    #[serde(default = "pivot_default")]
    pub pivot: [f32; 2],
}
fn pivot_default() -> [f32; 2] {
    [0.5, 0.9]
}
impl ViewBox {
    /// Where the origin lies in the frame at view angle `elev`. The camera tilts about the point on the vertical
    /// axis through the origin that is at the middle of the frame seen from the side, so that point stays at the
    /// middle of the frame at every view angle: seen from straight above the origin is at the middle. The camera
    /// turns about the vertical axis through the origin, so the direction does not move the origin. With the
    /// oblique projection heights are not foreshortened and the origin stays at the pivot.
    pub fn at(&self, elev: f32, oblique: bool) -> [f32; 2] {
        if oblique {
            return self.pivot;
        }
        [self.pivot[0], 0.5 + (self.pivot[1] - 0.5) * elev.to_radians().cos()]
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Bone {
    pub name: String,
    #[serde(default)]
    pub parent: Option<String>,
    /// Joint position (rest).
    pub pos: [f32; 3],
    /// End of the bone (rest); used by IK and springs. Defaults to pos + [0, -1, 0].
    #[serde(default)]
    pub tip: Option<[f32; 3]>,
    /// Scale of this bone's subtree by sprite height: [[res, scale], ...], interpolated (feature exaggeration).
    #[serde(default)]
    pub lod_scale: Vec<[f32; 2]>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Group {
    /// Smooth-union radius between shapes of this group.
    #[serde(default)]
    pub blend: f32,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Material {
    /// matte | cloth | skin | metal | chitin | wood | stone | liquid | energy | flat
    #[serde(default)]
    pub kind: String,
    pub color: String,
    /// Explicit ramp from dark to light; replaces the generated one.
    #[serde(default)]
    pub ramp: Option<Vec<String>>,
    /// Index of the base color in an explicit ramp.
    #[serde(default)]
    pub base: Option<usize>,
    #[serde(default)]
    pub emission: f32,
    #[serde(default)]
    pub gloss: Option<f32>,
    #[serde(default)]
    pub outline: Option<String>,
    #[serde(default)]
    pub dither: bool,
    /// Blend of the shading normal toward the shape's proxy (center-out) normal, 0..1.
    #[serde(default)]
    pub round: Option<f32>,
    /// Hue (degrees) the shadows of this material move toward; default comes from the style.
    #[serde(default)]
    pub shadow_hue: Option<f32>,
    #[serde(default)]
    pub light_hue: Option<f32>,
    #[serde(default)]
    pub contrast: Option<f32>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Prim {
    Sphere { r: f32 },
    Ellipsoid { r: [f32; 3] },
    Box { size: [f32; 3], #[serde(default)] round: f32 },
    /// Tapered capsule from a to b (shape-local coordinates).
    Capsule { a: [f32; 3], b: [f32; 3], ra: f32, #[serde(default)] rb: Option<f32> },
    /// Capped cone along local y, centered: radius r1 at -h/2, r2 at +h/2.
    Cone { h: f32, r1: f32, r2: f32, #[serde(default)] round: f32 },
    /// Torus around local y.
    Torus { r: f32, tube: f32 },
    /// Quadratic Bezier tube with radius ra at a and rb at c.
    Bezier { a: [f32; 3], b: [f32; 3], c: [f32; 3], ra: f32, #[serde(default)] rb: Option<f32> },
    /// 2D profile [[radius, y], ...] turned about local y. `smooth` subdivides it as a spline.
    Lathe { profile: Vec<[f32; 2]>, #[serde(default)] round: f32, #[serde(default)] smooth: u32 },
    /// 2D outline [[x, y], ...] extruded to ±depth along local z. `bevel` thins it toward the outline (blades).
    Extrude { points: Vec<[f32; 2]>, depth: f32, #[serde(default)] round: f32, #[serde(default)] bevel: f32, #[serde(default)] smooth: u32 },
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Default)]
#[serde(rename_all = "snake_case")]
pub enum Op {
    #[default]
    Add,
    Sub,
    Int,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Repeat {
    /// n copies turned about an axis ("x" | "y" | "z") through `center`, over `angle` degrees in total.
    Radial { n: u32, #[serde(default)] axis: String, #[serde(default = "z3")] center: [f32; 3], #[serde(default)] angle: Option<f32> },
    /// n copies, each moved by `step` and scaled by `scale` relative to the previous one.
    Linear { n: u32, step: [f32; 3], #[serde(default = "one")] scale: f32 },
}

/// Surface structure: displacement of the surface in shape-local coordinates.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Pattern {
    /// scales | plates | fur | noise | ridges
    #[serde(rename = "type")]
    pub kind: String,
    pub size: f32,
    pub amp: f32,
    /// Direction the pattern runs along (shape-local), default y.
    #[serde(default)]
    pub axis: Option<[f32; 3]>,
}

/// Color region: where the mask holds, the shape shows `material` instead of its own.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Region {
    pub material: String,
    /// stripes | spots | above | below | noise | front
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default = "one")]
    pub size: f32,
    #[serde(default)]
    pub offset: f32,
    #[serde(default)]
    pub axis: Option<[f32; 3]>,
    #[serde(default)]
    pub threshold: Option<f32>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Shape {
    #[serde(default)]
    pub name: String,
    pub bone: String,
    #[serde(default = "body")]
    pub group: String,
    /// Outline unit; inner lines are drawn between different parts. Defaults to the group.
    #[serde(default)]
    pub part: Option<String>,
    pub material: String,
    pub prim: Prim,
    #[serde(default = "z3")]
    pub pos: [f32; 3],
    #[serde(default = "z3")]
    pub rot: [f32; 3],
    #[serde(default = "one")]
    pub scale: f32,
    #[serde(default)]
    pub op: Op,
    #[serde(default)]
    pub blend: Option<f32>,
    /// Also place the shape reflected across x = 0, on the bone whose name swaps the L/R suffix.
    #[serde(default)]
    pub mirror: bool,
    #[serde(default)]
    pub repeat: Option<Repeat>,
    /// Sprite heights [min, max] at which the shape exists.
    #[serde(default = "lod_all")]
    pub lod: [f32; 2],
    /// Thickness floor in pixels: the surface is inflated so the shape is at least this thick.
    #[serde(default)]
    pub min_px: f32,
    /// Higher priority wins a pixel with fewer samples.
    #[serde(default)]
    pub priority: i32,
    /// Landmark: the shape claims a block of exactly [w, h] pixels at its projected center when visible,
    /// at sprite heights up to `landmark_max` (above that it is drawn as geometry).
    #[serde(default)]
    pub landmark: Option<[u32; 2]>,
    #[serde(default)]
    pub landmark_max: Option<f32>,
    #[serde(default)]
    pub pattern: Option<Pattern>,
    #[serde(default)]
    pub region: Option<Region>,
    /// Bend of local space about z along y (degrees per unit), applied before the primitive.
    #[serde(default)]
    pub bend: f32,
    #[serde(default)]
    pub twist: f32,
    /// Constant offset of the surface (units).
    #[serde(default)]
    pub inflate: f32,
    /// Shape casts and receives shadows.
    #[serde(default = "t")]
    pub shadow: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Spring {
    pub bone: String,
    #[serde(default = "spring_k")]
    pub stiffness: f32,
    #[serde(default = "spring_d")]
    pub damping: f32,
    #[serde(default)]
    pub gravity: f32,
    /// Largest deviation from the animated direction (degrees).
    #[serde(default = "spring_lim")]
    pub limit: f32,
}
fn spring_k() -> f32 {
    120.0
}
fn spring_d() -> f32 {
    10.0
}
fn spring_lim() -> f32 {
    60.0
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct IkChain {
    pub name: String,
    pub upper: String,
    pub lower: String,
    /// Bend direction hint in model space (knee forward = [0, 0, 1]).
    #[serde(default)]
    pub pole: Option<[f32; 3]>,
    /// Bone at the end of the chain (foot, hand) that keeps the orientation its keys give it while IK moves the chain.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct BonePose {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rot: Option<[f32; 3]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pos: Option<[f32; 3]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale: Option<[f32; 3]>,
    /// Volume-preserving stretch along the bone's y: y scales by s, x and z by 1/sqrt(s).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stretch: Option<f32>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct IkKey {
    pub pos: [f32; 3],
    #[serde(default = "one")]
    pub w: f32,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Key {
    /// Pose time in seconds.
    pub t: f32,
    /// Easing from the previous key of each channel into this key:
    /// linear | hold | in | out | inout | in3 | out3 | inout3 | back | backin | elastic | bounce | smooth
    #[serde(default)]
    pub ease: String,
    #[serde(default)]
    pub pose: BTreeMap<String, BonePose>,
    #[serde(default)]
    pub ik: BTreeMap<String, IkKey>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Osc {
    pub bone: String,
    /// rot.x | rot.y | rot.z | pos.x | pos.y | pos.z | stretch
    pub ch: String,
    pub amp: f32,
    /// Cycles per clip duration (whole numbers keep a loop closed).
    #[serde(default = "one")]
    pub freq: f32,
    #[serde(default)]
    pub phase: f32,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Smear {
    pub bone: String,
    pub from: f32,
    pub to: f32,
    /// How far back in pose time the swept shape reaches (seconds).
    #[serde(default = "smear_span")]
    pub span: f32,
    #[serde(default = "smear_n")]
    pub samples: u32,
}
fn smear_span() -> f32 {
    0.04
}
fn smear_n() -> u32 {
    4
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Trail {
    pub bone: String,
    /// Segment that sweeps the ribbon (rest space), e.g. blade base and tip.
    pub a: [f32; 3],
    pub b: [f32; 3],
    pub from: f32,
    pub to: f32,
    #[serde(default = "trail_life")]
    pub life: f32,
    pub material: String,
    #[serde(default = "trail_w")]
    pub width: f32,
}
fn trail_life() -> f32 {
    0.10
}
fn trail_w() -> f32 {
    0.06
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Burst {
    pub t: f32,
    #[serde(default)]
    pub bone: Option<String>,
    #[serde(default = "z3")]
    pub pos: [f32; 3],
    pub n: u32,
    #[serde(default = "z3")]
    pub dir: [f32; 3],
    #[serde(default = "one")]
    pub speed: f32,
    /// 0 = all along dir, 1 = any direction.
    #[serde(default = "one")]
    pub spread: f32,
    #[serde(default)]
    pub gravity: f32,
    #[serde(default = "burst_life")]
    pub life: f32,
    /// Particle size in units at birth.
    #[serde(default = "burst_size")]
    pub size: f32,
    pub material: String,
    #[serde(default)]
    pub seed: u32,
    /// Particles keep being emitted for this long after t (0 = one burst).
    #[serde(default)]
    pub span: f32,
    #[serde(default)]
    pub drag: f32,
    /// Height (model y) at which particles land and stay until their life ends.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub floor: Option<f32>,
}
fn burst_life() -> f32 {
    0.4
}
fn burst_size() -> f32 {
    0.08
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Clip {
    #[serde(default)]
    pub desc: String,
    /// Length in seconds.
    pub duration: f32,
    #[serde(default = "t", rename = "loop")]
    pub looped: bool,
    pub keys: Vec<Key>,
    #[serde(default)]
    pub osc: Vec<Osc>,
    /// Pose is sampled every `on` output frames (2 = on twos); springs, trails and particles still run every frame.
    #[serde(default)]
    pub on: u32,
    #[serde(default)]
    pub smears: Vec<Smear>,
    #[serde(default)]
    pub trails: Vec<Trail>,
    #[serde(default)]
    pub bursts: Vec<Burst>,
    /// FX assets placed on the model during the clip (drawn into the FX layers, see render::Pass).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fx: Vec<FxUse>,
}

/// An FX asset placed in a clip: from time `t` (seconds of the clip, like Burst::t) the FX asset's clip plays once,
/// at `pos` / `rot` / `scale` in the space of `bone` (none: model space). Its shapes follow the bone; its particles
/// leave from where the bone is when they are emitted and then move on their own.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct FxUse {
    /// The FX asset: its path in the project (the engine is given the FX documents by that name).
    #[serde(rename = "use")]
    pub asset: String,
    /// Clip of the FX asset; none = its first clip.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clip: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bone: Option<String>,
    #[serde(default = "z3")]
    pub pos: [f32; 3],
    /// Degrees about x, y, z (the same order as Shape::rot).
    #[serde(default = "z3")]
    pub rot: [f32; 3],
    #[serde(default = "one")]
    pub scale: f32,
    pub t: f32,
    /// Added to the seeds of the FX asset's particles, so two uses of one FX differ.
    #[serde(default)]
    pub seed: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct Style {
    /// Sprite frame side in pixels.
    pub res: u32,
    /// Direction the model faces: 0 = toward the camera, 90 = screen left.
    pub angle: f32,
    /// Camera elevation: 0 = side view, 90 = straight down.
    pub elev: f32,
    /// ortho | oblique (oblique keeps heights unforeshortened and shears depth upward)
    pub projection: String,
    /// Key light direction in screen space (x right, y up, z toward the viewer).
    pub light: [f32; 3],
    pub shadow_hue: f32,
    pub light_hue: f32,
    /// Scales the hue shift of generated ramps.
    pub hue_shift: f32,
    /// Largest number of ramp entries a material may use; 0 = chosen from the sprite height.
    pub bands: u32,
    /// outer | inner | none
    pub outline: String,
    /// ramp (colored, from the owner's ramp) | selout (lighter on lit edges) | dark
    pub outline_color: String,
    pub outline_dark: String,
    /// auto | on | off
    pub inner_lines: String,
    /// Fixed palette the ramps snap to (empty = free).
    pub palette: Vec<String>,
    /// 0 = no dithering.
    pub dither: f32,
    /// Sub-samples per pixel side; 0 = chosen from the sprite height.
    pub ss: u32,
    pub clean: bool,
    /// Temporal stabilization of band boundaries across frames.
    pub stable: bool,
    pub snap: bool,
    pub ao: f32,
    pub shadows: bool,
    pub rim: f32,
    /// Shading-normal filter radius in pixels.
    pub normal_px: f32,
    pub saturation: f32,
    pub contrast: f32,
    /// The origin is at view.pivot at every view angle (the studio's model view, which places the figure itself);
    /// otherwise it is at `ViewBox::at`.
    pub pivot_fixed: bool,
}
impl Default for Style {
    fn default() -> Self {
        Style {
            res: 64,
            angle: 0.0,
            elev: 15.0,
            projection: "ortho".into(),
            light: [-0.55, 0.6, 0.58],
            shadow_hue: 265.0,
            light_hue: 75.0,
            hue_shift: 1.0,
            bands: 0,
            outline: "outer".into(),
            outline_color: "selout".into(),
            outline_dark: "#1a1423".into(),
            inner_lines: "auto".into(),
            palette: vec![],
            dither: 0.0,
            ss: 0,
            clean: true,
            stable: true,
            snap: true,
            ao: 1.0,
            shadows: true,
            rim: 1.0,
            normal_px: 0.9,
            saturation: 1.0,
            contrast: 1.0,
            pivot_fixed: false,
        }
    }
}
impl Style {
    /// Asset style defaults with the given overrides layered on top.
    pub fn layered(asset: &Asset, over: &serde_json::Value) -> Style {
        let mut v = serde_json::to_value(Style::default()).unwrap();
        for src in [&asset.style, over] {
            if let (Some(o), Some(s)) = (v.as_object_mut(), src.as_object()) {
                for (k, x) in s {
                    o.insert(k.clone(), x.clone());
                }
            }
        }
        serde_json::from_value(v).unwrap_or_default()
    }
}

/// What the studio's field tables take from the engine (src/app/studio/engine-fields.json is generated from it):
/// the material kinds, and by section the values the engine uses for document fields that are left out. Fields
/// with no default (required ones) and fields whose absence means "automatic" (None) are not listed.
pub fn studio_fields() -> serde_json::Value {
    use serde_json::{json, Map, Value};
    // a section's defaults: the struct read from its required fields only and written back, without those fields
    fn of<T: serde::de::DeserializeOwned + Serialize>(min: Value) -> Value {
        let full = serde_json::to_value(serde_json::from_value::<T>(min.clone()).expect("minimal section")).expect("section JSON");
        let req = min.as_object().cloned().unwrap_or_default();
        Value::Object(full.as_object().cloned().unwrap_or_default().into_iter().filter(|(k, v)| !v.is_null() && !req.contains_key(k)).collect::<Map<_, _>>())
    }
    let v3 = json!([0, 0, 0]);
    let prims = json!({
        "sphere": { "type": "sphere", "r": 1 }, "ellipsoid": { "type": "ellipsoid", "r": v3 }, "box": { "type": "box", "size": v3 },
        "capsule": { "type": "capsule", "a": v3, "b": v3, "ra": 1 }, "cone": { "type": "cone", "h": 1, "r1": 1, "r2": 1 },
        "torus": { "type": "torus", "r": 1, "tube": 1 }, "bezier": { "type": "bezier", "a": v3, "b": v3, "c": v3, "ra": 1 },
        "lathe": { "type": "lathe", "profile": [] }, "extrude": { "type": "extrude", "points": [], "depth": 1 },
    });
    let prim = prims.as_object().unwrap().iter().map(|(k, m)| (k.clone(), of::<Prim>(m.clone()))).filter(|(_, v)| v.as_object().is_some_and(|o| !o.is_empty())).collect::<Map<_, _>>();
    let mut shape = of::<Shape>(json!({ "bone": "b", "material": "m", "prim": { "type": "sphere", "r": 1 } }));
    // "name" is the shape's label, not a setting
    shape.as_object_mut().unwrap().remove("name");
    // empty values that the renderer reads as something: an empty kind is the first kind, an empty radial axis is y
    // (render.rs), pose every 0 is every frame (anim.rs)
    let mut radial = of::<Repeat>(json!({ "type": "radial", "n": 1 }));
    radial["axis"] = json!("y");
    let mut material = of::<Material>(json!({ "color": "#000000" }));
    material["kind"] = json!(crate::render::KINDS[0]);
    let mut clip = of::<Clip>(json!({ "duration": 1, "keys": [] }));
    clip["on"] = json!(1);
    // f32 values written as the decimals they were given in (0.4, not 0.4000000059604645), whole ones without a fraction
    fn tidy(v: Value) -> Value {
        match v {
            Value::Number(n) if n.is_f64() => {
                let x: f64 = (n.as_f64().unwrap() as f32).to_string().parse().unwrap();
                if x.fract() == 0.0 && x.abs() < 1e15 { json!(x as i64) } else { json!(x) }
            }
            Value::Array(a) => Value::Array(a.into_iter().map(tidy).collect()),
            Value::Object(o) => Value::Object(o.into_iter().map(|(k, v)| (k, tidy(v))).collect()),
            v => v,
        }
    }
    let defaults = tidy(json!({
        "shape": shape,
        "prim": prim,
        "repeat": { "radial": radial, "linear": of::<Repeat>(json!({ "type": "linear", "n": 1, "step": v3 })) },
        "region": of::<Region>(json!({ "material": "m", "type": "t" })),
        "material": material,
        "group": of::<Group>(json!({})),
        "spring": of::<Spring>(json!({ "bone": "b" })),
        "clip": clip,
        "osc": of::<Osc>(json!({ "bone": "b", "ch": "c", "amp": 1 })),
        "smears": of::<Smear>(json!({ "bone": "b", "from": 0, "to": 0 })),
        "trails": of::<Trail>(json!({ "bone": "b", "a": v3, "b": v3, "from": 0, "to": 0, "material": "m" })),
        "bursts": of::<Burst>(json!({ "t": 0, "n": 1, "material": "m" })),
        "fx": of::<FxUse>(json!({ "use": "u", "t": 0 })),
        "ikkey": of::<IkKey>(json!({ "pos": v3 })),
    }));
    json!({ "kinds": crate::render::KINDS, "defaults": defaults })
}
