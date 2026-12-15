// Project state of an engine pipeline: one editable asset, what was asked for, the stages of a job, versions.
// No UI and no process handling here: the app (src-tauri) keeps one `Engine` per open project and the board and
// the studio read and change it through commands. Everything in this file is deterministic given its inputs.
//
// Sections: the asset is split into "model" (everything except clips) and "clip:<name>". A job stage may change
// only the sections in its scope, and a section that was edited elsewhere after the job read it is not overwritten.
use crate::diagnose::{self, Diag};
use crate::sheet::{self, ClipOut};
use crate::spec::Asset;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};

pub const SCHEMA: u32 = 1;
/// Output frame rate of a clip whose request names none.
pub const DEFAULT_FPS: u32 = 12;
pub const HEIGHT_RANGE: (u32, u32) = (8, 256);
pub const FPS_RANGE: (u32, u32) = (1, 60);
pub const SEC_RANGE: (f32, f32) = (0.05, 10.0);
pub const MAX_ANGLES: usize = 72;
/// Longest clip an asset of a project may hold, in seconds.
pub const CLIP_SEC_MAX: f32 = 30.0;
pub const MAX_CLIPS: usize = 24;
/// Frames in one sheet (all clips and directions).
pub const MAX_FRAMES: usize = 4096;


/// One requested clip. Values the request leaves out are chosen by the agent (sec, loop) or defaulted (fps).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct ClipSpec {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub desc: String,
    /// Length in seconds.
    #[serde(default)]
    pub sec: Option<f32>,
    /// Output frames per second. The engine renders at 60; the sheet keeps every (60 / fps)-th frame.
    #[serde(default)]
    pub fps: Option<u32>,
    #[serde(default, rename = "loop")]
    pub looped: Option<bool>,
}
impl ClipSpec {
    pub fn out_fps(&self) -> u32 {
        self.fps.unwrap_or(DEFAULT_FPS).clamp(FPS_RANGE.0, FPS_RANGE.1)
    }
}

/// Camera and output settings of a sheet. Changing these never needs the agent.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct RenderSettings {
    /// Side of the square sprite frame in pixels (the engine's `res`).
    pub height: u32,
    /// Directions: 0 = facing the camera, 90 = facing screen left.
    pub angles: Vec<f32>,
    /// Camera elevation: 0 = side view, 90 = straight down.
    pub elev: f32,
    #[serde(default)]
    pub palette: Vec<String>,
    /// Further engine style values layered over the asset's own style (outline, bands, light, ...).
    #[serde(default)]
    pub style: Value,
    /// Clips of the sheet, in order. Empty = one still frame per direction.
    #[serde(default)]
    pub clips: Vec<ClipSpec>,
}
impl Default for RenderSettings {
    fn default() -> Self {
        RenderSettings { height: 64, angles: (0..8).map(|i| i as f32 * 45.0).collect(), elev: 30.0, palette: vec![], style: json!({}), clips: vec![] }
    }
}
impl RenderSettings {
    /// Engine style overrides for one direction.
    pub fn style_for(&self, angle: f32) -> Value {
        let mut o = self.style.as_object().cloned().unwrap_or_default();
        o.insert("res".into(), json!(self.height));
        o.insert("angle".into(), json!(angle));
        o.insert("elev".into(), json!(self.elev));
        if !self.palette.is_empty() {
            o.insert("palette".into(), json!(self.palette));
        }
        Value::Object(o)
    }
    pub fn validate(&self) -> Result<(), String> {
        if self.height < HEIGHT_RANGE.0 || self.height > HEIGHT_RANGE.1 {
            return Err(format!("height must be {} to {} px, got {}", HEIGHT_RANGE.0, HEIGHT_RANGE.1, self.height));
        }
        if self.angles.is_empty() || self.angles.len() > MAX_ANGLES {
            return Err(format!("directions must list 1 to {MAX_ANGLES} angles, got {}", self.angles.len()));
        }
        if self.angles.iter().any(|a| !a.is_finite()) {
            return Err("a direction angle is not a number".into());
        }
        if !self.elev.is_finite() || self.elev < -90.0 || self.elev > 90.0 {
            return Err(format!("view angle must be -90 to 90 degrees, got {}", self.elev));
        }
        if !(self.style.is_object() || self.style.is_null()) {
            return Err("style must be an object".into());
        }
        for c in &self.palette {
            if !is_hex(c) {
                return Err(format!("palette color {c} is not #rrggbb"));
            }
        }
        // an upper bound of the sheet before any clip exists: 10 s at 60 fps per clip and direction
        if self.clips.iter().map(|c| (c.sec.unwrap_or(2.0) * c.out_fps() as f32).ceil() as usize).sum::<usize>() * self.angles.len() > MAX_FRAMES {
            return Err(format!("the sheet would hold more than {MAX_FRAMES} frames; use fewer directions, shorter clips or a lower fps"));
        }
        let mut dirs = BTreeSet::new();
        for a in &self.angles {
            if !dirs.insert(crate::sheet::dir_key(*a)) {
                return Err(format!("two directions round to the same angle ({}°); directions must differ by at least 1°", crate::sheet::norm_angle(*a)));
            }
        }
        if self.clips.len() > MAX_CLIPS {
            return Err(format!("at most {MAX_CLIPS} clips, got {}", self.clips.len()));
        }
        let mut seen = BTreeSet::new();
        for c in &self.clips {
            if !is_id(&c.id) {
                return Err(format!("clip id \"{}\" must be lowercase letters, digits and underscores, starting with a letter", c.id));
            }
            if !seen.insert(&c.id) {
                return Err(format!("clip {} is listed twice", c.id));
            }
            if let Some(f) = c.fps {
                if f < FPS_RANGE.0 || f > FPS_RANGE.1 {
                    return Err(format!("clip {}: fps must be {} to {}, got {f}", c.id, FPS_RANGE.0, FPS_RANGE.1));
                }
            }
            if let Some(s) = c.sec {
                if !s.is_finite() || s < SEC_RANGE.0 || s > SEC_RANGE.1 {
                    return Err(format!("clip {}: length must be {} to {} s, got {s}", c.id, SEC_RANGE.0, SEC_RANGE.1));
                }
            }
        }
        Ok(())
    }
}
pub fn is_hex(c: &str) -> bool {
    c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|x| x.is_ascii_hexdigit())
}
pub fn is_id(s: &str) -> bool {
    let mut it = s.chars();
    matches!(it.next(), Some(c) if c.is_ascii_lowercase()) && s.len() <= 32 && it.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
}

/// What the user asked for. Images are named by their key in the project file's `assets`, so the relation
/// survives moving the file.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct Request {
    #[serde(default)]
    pub prompt: String,
    #[serde(default)]
    pub refs: Vec<String>,
    #[serde(default)]
    pub concept: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Version {
    pub n: u32,
    pub at: u64,
    #[serde(default)]
    pub note: String,
    /// Key of the asset in `snapshots` this version was rendered from.
    pub snapshot: String,
    pub settings: RenderSettings,
    /// Key of the sheet image in the project file's `assets` (albedo and normal: key + ":alb", ":nm").
    pub sheet: String,
    #[serde(default)]
    pub clips: Vec<ClipOut>,
}

/// Hashes of the sections that passed a job stage. A section whose current hash differs was edited since.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct Checked {
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub clips: BTreeMap<String, String>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Pending,
    Running,
    Done,
    Failed,
    Cancelled,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Stage {
    /// "model" | "clip:<id>" | "fix" | "render"
    pub id: String,
    pub status: Status,
    /// Sections the stage may change: "model", "clip:<id>" or "*" (any).
    #[serde(default)]
    pub scope: Vec<String>,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub diags: Vec<Diag>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Job {
    pub id: u64,
    /// "build" | "clips" | "fix" | "render"
    pub kind: String,
    pub stages: Vec<Stage>,
    /// The asset as the job last read it (at start, then after each of its own commits).
    #[serde(default)]
    pub base: Option<Value>,
    #[serde(default)]
    pub cancelled: bool,
}
impl Job {
    pub fn finished(&self) -> bool {
        self.cancelled || self.stages.iter().all(|s| s.status == Status::Done) || self.stages.iter().any(|s| s.status == Status::Failed)
    }
}

/// What a job is for.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Ask {
    /// Everything the request still lacks: model, missing clips, sheet. Finished sections are reused.
    Build,
    /// A change asked in words. `scope` limits which sections may change (None = any; the actual change decides
    /// what is checked again).
    Fix {
        #[serde(default)]
        scope: Option<Vec<String>>,
    },
    /// A new sheet from the current asset and settings.
    Render,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Engine {
    #[serde(default)]
    pub schema: u32,
    /// Goes up with every change of the asset.
    #[serde(default)]
    pub rev: u64,
    /// The editable asset document (`.zpa.json` schema); None until the model stage finished once.
    #[serde(default)]
    pub asset: Option<Value>,
    #[serde(default)]
    pub checked: Checked,
    #[serde(default)]
    pub request: Request,
    #[serde(default)]
    pub settings: RenderSettings,
    /// Assets that versions were rendered from, by content hash.
    #[serde(default)]
    pub snapshots: BTreeMap<String, Value>,
    #[serde(default)]
    pub versions: Vec<Version>,
    #[serde(default)]
    pub ver_seq: u32,
    /// Findings of the last check per section.
    #[serde(default)]
    pub reports: BTreeMap<String, Vec<Diag>>,
    /// What each report was computed from (see `report_basis`): a report whose basis differs from the current one
    /// was checked before the latest change of the model, the clip or the sheet settings.
    #[serde(default)]
    pub report_basis: BTreeMap<String, String>,
    /// The job that is running, or the last one that ended (its stages show where a retry continues).
    #[serde(default)]
    pub job: Option<Job>,
    #[serde(default)]
    pub job_seq: u64,
}

// ---------- Canonical JSON and hashes ----------
fn canon(v: &Value, out: &mut String) {
    match v {
        Value::Object(m) => {
            let mut keys: Vec<&String> = m.keys().collect();
            keys.sort();
            out.push('{');
            for (i, k) in keys.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&Value::String((*k).clone()).to_string());
                out.push(':');
                canon(&m[*k], out);
            }
            out.push('}');
        }
        Value::Array(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                canon(x, out);
            }
            out.push(']');
        }
        // 1 and 1.0 are the same value in an asset document
        Value::Number(n) => match n.as_f64() {
            Some(f) if f.fract() == 0.0 && f.abs() < 1e15 => out.push_str(&format!("{}", f as i64)),
            _ => out.push_str(&n.to_string()),
        },
        other => out.push_str(&other.to_string()),
    }
}
/// FNV-1a, 64 bit, over the canonical text (keys sorted).
pub fn hash(v: &Value) -> String {
    let mut s = String::new();
    canon(v, &mut s);
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

// ---------- Sections ----------
pub fn clip_names(asset: &Value) -> Vec<String> {
    asset.get("clips").and_then(|c| c.as_object()).map(|m| m.keys().cloned().collect()).unwrap_or_default()
}
/// The part of an asset a section name stands for (Null when the asset has none).
pub fn section(asset: &Value, name: &str) -> Value {
    if name == "model" {
        let mut o = asset.as_object().cloned().unwrap_or_default();
        o.remove("clips");
        return Value::Object(o);
    }
    match name.strip_prefix("clip:") {
        Some(c) => asset.get("clips").and_then(|m| m.get(c)).cloned().unwrap_or(Value::Null),
        None => Value::Null,
    }
}
fn set_section(asset: &mut Value, name: &str, from: &Value) {
    if !asset.is_object() {
        *asset = json!({});
    }
    let o = asset.as_object_mut().unwrap();
    if name == "model" {
        let clips = o.remove("clips");
        *o = from.as_object().cloned().unwrap_or_default();
        o.remove("clips");
        if let Some(c) = clips {
            o.insert("clips".into(), c);
        }
        return;
    }
    if let Some(c) = name.strip_prefix("clip:") {
        let clips = o.entry("clips").or_insert_with(|| json!({}));
        if !clips.is_object() {
            *clips = json!({});
        }
        let m = clips.as_object_mut().unwrap();
        match section(from, name) {
            Value::Null => {
                m.remove(c);
            }
            v => {
                m.insert(c.to_string(), v);
            }
        }
    }
}
/// Names of the sections that differ between two assets (either may be absent).
pub fn changed_sections(a: Option<&Value>, b: Option<&Value>) -> Vec<String> {
    let null = Value::Null;
    let (a, b) = (a.unwrap_or(&null), b.unwrap_or(&null));
    let mut out = Vec::new();
    if hash(&section(a, "model")) != hash(&section(b, "model")) {
        out.push("model".to_string());
    }
    let names: BTreeSet<String> = clip_names(a).into_iter().chain(clip_names(b)).collect();
    for n in names {
        let s = format!("clip:{n}");
        if hash(&section(a, &s)) != hash(&section(b, &s)) {
            out.push(s);
        }
    }
    out
}
pub fn in_scope(scope: &[String], s: &str) -> bool {
    scope.iter().any(|x| x == "*" || x == s)
}
/// Particles (`bursts`) and `trails` are not made by an agent task: effects are added to a sprite separately
/// (docs/design/fx-parts.md). A task may keep or remove the ones the asset had when it began, not add or change any.
pub fn new_fx(base: Option<&Value>, candidate: &Value) -> Vec<Diag> {
    let mut out = Vec::new();
    let Some(clips) = candidate.get("clips").and_then(Value::as_object) else { return out };
    for (id, clip) in clips {
        let was = base.and_then(|b| b.get("clips")).and_then(|m| m.get(id));
        let added: Vec<&str> = ["bursts", "trails"]
            .into_iter()
            .filter(|k| {
                let before = was.and_then(|c| c.get(*k)).and_then(Value::as_array);
                clip.get(*k).and_then(Value::as_array).is_some_and(|now| now.iter().any(|x| !before.is_some_and(|b| b.contains(x))))
            })
            .collect();
        if !added.is_empty() {
            out.push(Diag::error("job.fx", &format!("clip:{id}"), format!("clip {id}: this task added or changed {}. Particles and trails are not made in a task; effects are added to the sprite separately. Take them out.", added.join(" and "))));
        }
    }
    out
}

// ---------- Clip timing ----------
/// Length of a clip in seconds.
pub fn clip_seconds(clip: &Value) -> f32 {
    clip.get("duration").and_then(|x| x.as_f64()).unwrap_or(0.0) as f32
}
pub fn clip_loops(clip: &Value) -> bool {
    clip.get("loop").and_then(|x| x.as_bool()).unwrap_or(true)
}
/// Whether a clip already has the length and loop setting a request names (within one engine frame).
pub fn timing_matches(clip: &Value, spec: &ClipSpec) -> bool {
    spec.sec.map(|s| (clip_seconds(clip) - s).abs() <= 0.5 / 60.0 + 1e-4).unwrap_or(true) && spec.looped.map(|l| l == clip_loops(clip)).unwrap_or(true)
}
/// Stretches or shortens a clip to `sec` seconds by scaling its times. Sets the loop flag when given. Returns false when nothing changed.
pub fn retime_clip(clip: &mut Value, sec: Option<f32>, looped: Option<bool>) -> Result<bool, String> {
    let mut changed = false;
    if let Some(l) = looped {
        if clip_loops(clip) != l {
            clip["loop"] = json!(l);
            changed = true;
        }
    }
    let Some(sec) = sec else { return Ok(changed) };
    let now = clip_seconds(clip);
    if (now - sec).abs() <= 0.5 / 60.0 + 1e-4 {
        return Ok(changed);
    }
    let dur = clip.get("duration").and_then(|x| x.as_f64()).unwrap_or(0.0);
    let want = sec as f64;
    if dur <= 0.0 || want < 0.02 {
        return Err(format!("the clip cannot be {sec} s long: a clip runs at least 0.02 s"));
    }
    let k = want / dur;
    let r = |x: f64| (x * k * 10000.0).round() / 10000.0;
    let scale = |o: &mut Value, keys: &[&str]| {
        for key in keys {
            if let Some(x) = o.get(*key).and_then(|x| x.as_f64()) {
                o[*key] = json!(r(x));
            }
        }
    };
    scale(clip, &["duration"]);
    for (list, keys) in [("keys", &["t"][..]), ("smears", &["from", "to", "span"][..]), ("trails", &["from", "to"][..]), ("bursts", &["t", "span"][..])] {
        if let Some(a) = clip.get_mut(list).and_then(|x| x.as_array_mut()) {
            for o in a {
                scale(o, keys);
            }
        }
    }
    Ok(true)
}

// ---------- Validation of an asset document ----------
/// Structural errors of an asset document: what the engine would refuse or draw wrongly.
pub fn structure(asset: &Value) -> Result<Asset, Vec<Diag>> {
    let fail = |m: String| vec![Diag::error("asset.invalid", "model", m)];
    let text = serde_json::to_string(asset).map_err(|e| fail(e.to_string()))?;
    let a = crate::load_asset(&text).map_err(|e| fail(format!("the document does not follow the asset schema: {e}")))?;
    let mut out = Vec::new();
    let mut bones = BTreeSet::new();
    for b in &a.bones {
        if !bones.insert(b.name.as_str()) {
            out.push(Diag::error("asset.bone", "model", format!("bone {} is defined twice", b.name)));
        }
    }
    if a.bones.is_empty() {
        out.push(Diag::error("asset.bone", "model", "the asset has no bones".into()));
    }
    if a.shapes.is_empty() {
        out.push(Diag::error("asset.shape", "model", "the asset has no shapes".into()));
    }
    if a.materials.len() > 32 {
        out.push(Diag::error("asset.material", "model", format!("{} materials; the engine stores at most 32", a.materials.len())));
    }
    if !(a.view.size > 0.0) || !a.view.size.is_finite() {
        out.push(Diag::error("asset.view", "model", "view.size must be a positive number".into()));
    }
    for (i, s) in a.shapes.iter().enumerate() {
        let n = if s.name.is_empty() { format!("#{i}") } else { s.name.clone() };
        if !bones.contains(s.bone.as_str()) {
            out.push(Diag::error("asset.shape", "model", format!("shape {n}: bone {} does not exist", s.bone)));
        }
        if !a.materials.contains_key(&s.material) {
            out.push(Diag::error("asset.shape", "model", format!("shape {n}: material {} does not exist", s.material)));
        }
        if let Some(r) = &s.region {
            if !a.materials.contains_key(&r.material) {
                out.push(Diag::error("asset.shape", "model", format!("shape {n}: region material {} does not exist", r.material)));
            }
        }
    }
    for (name, m) in &a.materials {
        if !is_hex(&m.color) {
            out.push(Diag::error("asset.material", "model", format!("material {name}: color {} is not #rrggbb", m.color)));
        }
    }
    for (name, c) in &a.clips {
        let sec = format!("clip:{name}");
        if !(c.duration > 0.0) || !c.duration.is_finite() {
            out.push(Diag::error("clip.duration", &sec, format!("clip {name}: duration must be a positive number")));
        } else if asset.get("clips").and_then(|m| m.get(name)).map(clip_seconds).unwrap_or(0.0) > CLIP_SEC_MAX {
            // every frame of a clip is kept in memory while it is drawn
            out.push(Diag::error("clip.length", &sec, format!("clip {name}: a clip runs at most {CLIP_SEC_MAX} s")));
        }
        for k in &c.keys {
            if !k.t.is_finite() || k.t < -1e-4 || k.t > c.duration + 1e-3 {
                out.push(Diag::error("clip.key", &sec, format!("clip {name}: key at {} s is outside 0 to {} s", k.t, c.duration)));
            }
            for g in k.ik.keys() {
                if !a.ik.iter().any(|x| &x.name == g) {
                    out.push(Diag::error("clip.ik", &sec, format!("clip {name}: IK chain {g} does not exist")));
                }
            }
        }
        for (what, mats) in [("trail", c.trails.iter().map(|t| &t.material).collect::<Vec<_>>()), ("burst", c.bursts.iter().map(|b| &b.material).collect())] {
            for m in mats {
                if !a.materials.contains_key(m) {
                    out.push(Diag::error("clip.material", &sec, format!("clip {name}: {what} material {m} does not exist")));
                }
            }
        }
    }
    if out.is_empty() {
        // the engine's own checks: bone order, clip and IK references
        let st = crate::spec::Style::layered(&a, &json!({}));
        if let Err(e) = crate::render::Ctx::new(&a, &st) {
            out.push(Diag::error("asset.invalid", "model", e));
        }
        if let Err(e) = crate::anim::Rig::new(&a, 64.0) {
            out.push(Diag::error("asset.bone", "model", e));
        } else {
            for (name, c) in &a.clips {
                if let Err(e) = crate::anim::Player::new(&a, c, 64.0) {
                    out.push(Diag::error("clip.invalid", &format!("clip:{name}"), format!("clip {name}: {e}")));
                }
            }
        }
    }
    if out.is_empty() {
        Ok(a)
    } else {
        Err(out)
    }
}

/// Errors of an asset against the request: clips that are missing, clips whose timing differs from what was asked.
pub fn against_request(asset: &Value, clips: &[ClipSpec], required: &[String]) -> Vec<Diag> {
    let mut out = Vec::new();
    for c in clips {
        if !required.contains(&c.id) {
            continue;
        }
        let sec = format!("clip:{}", c.id);
        let Some(clip) = asset.get("clips").and_then(|m| m.get(&c.id)) else {
            out.push(Diag::error("clip.missing", &sec, format!("clip {} is missing from the asset", c.id)));
            continue;
        };
        if let Some(s) = c.sec {
            let now = clip_seconds(clip);
            if (now - s).abs() > 0.5 / 60.0 + 1e-4 {
                out.push(Diag::error("clip.length", &sec, format!("clip {}: it runs {now:.3} s but {s} s was asked for", c.id)));
            }
        }
        if let Some(l) = c.looped {
            if clip_loops(clip) != l {
                out.push(Diag::error("clip.loop", &sec, format!("clip {}: \"loop\" must be {l}", c.id)));
            }
        }
    }
    out
}

/// Result of handing a stage's asset in.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Submit {
    pub ok: bool,
    pub errors: Vec<Diag>,
    pub warnings: Vec<Diag>,
    /// Sections taken into the project.
    pub changed: Vec<String>,
    /// Sections the stage changed that were edited elsewhere meanwhile; they were left as they are.
    pub stale: Vec<String>,
    pub rev: u64,
}

impl Engine {
    pub fn new() -> Engine {
        Engine { schema: SCHEMA, ..Default::default() }
    }
    pub fn running(&self) -> Option<&Job> {
        self.job.as_ref().filter(|j| !j.finished())
    }
    fn stage_mut(&mut self, job: u64, stage: &str) -> Result<&mut Stage, String> {
        let j = self.job.as_mut().filter(|j| j.id == job).ok_or("this job is no longer the current one")?;
        if j.cancelled {
            return Err("the job was cancelled".into());
        }
        j.stages.iter_mut().find(|s| s.id == stage).ok_or(format!("the job has no stage {stage}"))
    }
    pub fn has_clip(&self, id: &str) -> bool {
        self.asset.as_ref().and_then(|a| a.get("clips")).and_then(|c| c.get(id)).is_some()
    }
    /// "checked" (passed a stage and unchanged since), "edited" (changed since, or never checked) or "missing".
    pub fn section_state(&self, name: &str) -> &'static str {
        let Some(a) = &self.asset else { return "missing" };
        let s = section(a, name);
        if s.is_null() {
            return "missing";
        }
        let want = if name == "model" { self.checked.model.as_ref() } else { name.strip_prefix("clip:").and_then(|c| self.checked.clips.get(c)) };
        if want == Some(&hash(&s)) {
            "checked"
        } else {
            "edited"
        }
    }
    /// What the findings of a section depend on: the model, the clip (for a clip) and the sheet settings that the
    /// checks draw with (size, view angle, directions, style, and the clip's own timing). None without an asset.
    fn report_basis(&self, name: &str) -> Option<String> {
        let a = self.asset.as_ref()?;
        let st = &self.settings;
        let view = json!({ "height": st.height, "angles": st.angles, "elev": st.elev, "style": st.style });
        let (clip, spec) = match name.strip_prefix("clip:") {
            Some(c) => (section(a, name), st.clips.iter().find(|x| x.id == c).and_then(|x| serde_json::to_value(x).ok()).map(|mut v| {
                // the name and description shown in the app do not change a check
                if let Some(o) = v.as_object_mut() {
                    o.remove("name");
                    o.remove("desc");
                }
                v
            })),
            None => (Value::Null, None),
        };
        Some(hash(&json!({ "model": section(a, "model"), "clip": clip, "spec": spec, "view": view })))
    }
    /// The report of a section was computed from the current model, clip and settings. Reports from before the basis
    /// was recorded count as current while their section is unchanged.
    pub fn report_current(&self, name: &str) -> bool {
        match self.report_basis.get(name) {
            Some(b) => self.report_basis(name).as_ref() == Some(b),
            None => self.section_state(name) == "checked",
        }
    }
    fn mark_checked(&mut self, name: &str) {
        let Some(a) = &self.asset else { return };
        let s = section(a, name);
        if name == "model" {
            self.checked.model = (!s.is_null()).then(|| hash(&s));
        } else if let Some(c) = name.strip_prefix("clip:") {
            if s.is_null() {
                self.checked.clips.remove(c);
            } else {
                self.checked.clips.insert(c.to_string(), hash(&s));
            }
        }
    }

    // ----- Settings -----
    /// Replaces the request and the sheet settings after validating them.
    pub fn configure(&mut self, request: Request, settings: RenderSettings) -> Result<(), String> {
        settings.validate()?;
        self.request = request;
        self.settings = settings;
        Ok(())
    }
    /// Brings the clips that exist to the requested length and loop setting. Deterministic; no agent involved.
    /// Returns the clips that changed.
    pub fn apply_timing(&mut self) -> Result<Vec<String>, String> {
        let specs = self.settings.clips.clone();
        // on a copy: when one clip cannot take its length, no clip is changed
        let Some(mut asset) = self.asset.clone() else { return Ok(vec![]) };
        let mut changed = Vec::new();
        let mut keep = Vec::new();
        for c in &specs {
            let Some(clip) = asset.get_mut("clips").and_then(|m| m.get_mut(&c.id)) else { continue };
            let was = self.checked.clips.get(&c.id) == Some(&hash(clip));
            if retime_clip(clip, c.sec, c.looped).map_err(|e| format!("clip {}: {e}", c.id))? {
                changed.push(format!("clip:{}", c.id));
                // retiming keeps the poses, so a clip that had passed its check still counts as checked
                if was {
                    keep.push(format!("clip:{}", c.id));
                }
            }
        }
        if !changed.is_empty() {
            self.asset = Some(asset);
            self.rev += 1;
            for name in &keep {
                self.mark_checked(name);
            }
        }
        Ok(changed)
    }

    // ----- Jobs -----
    /// Stages a job needs, given what the project already holds. Fails on input that cannot produce a result.
    pub fn plan(&self, ask: &Ask) -> Result<Vec<Stage>, String> {
        self.settings.validate()?;
        let st = |id: String, scope: Vec<String>| Stage { id, status: Status::Pending, scope, error: None, diags: vec![] };
        let mut out = Vec::new();
        match ask {
            Ask::Build => {
                if self.asset.is_none() {
                    if self.request.concept.is_none() {
                        return Err("no image is chosen: pick a candidate or add your own image first".into());
                    }
                    out.push(st("model".into(), vec!["*".into()]));
                }
                for c in &self.settings.clips {
                    if !self.has_clip(&c.id) {
                        out.push(st(format!("clip:{}", c.id), vec![format!("clip:{}", c.id)]));
                    }
                }
                out.push(st("render".into(), vec![]));
            }
            Ask::Fix { scope } => {
                if self.asset.is_none() {
                    return Err("there is no model to change yet".into());
                }
                let scope = scope.clone().filter(|s| !s.is_empty()).unwrap_or_else(|| vec!["*".into()]);
                for s in &scope {
                    if s != "*" && s != "model" && !s.strip_prefix("clip:").map(is_id).unwrap_or(false) {
                        return Err(format!("unknown section {s}"));
                    }
                }
                out.push(st("fix".into(), scope));
                out.push(st("render".into(), vec![]));
            }
            Ask::Render => {
                if self.asset.is_none() {
                    return Err("there is no model to render yet".into());
                }
                let miss: Vec<&str> = self.settings.clips.iter().filter(|c| !self.has_clip(&c.id)).map(|c| c.id.as_str()).collect();
                if !miss.is_empty() {
                    return Err(format!("the asset has no clip named {}", miss.join(", ")));
                }
                out.push(st("render".into(), vec![]));
            }
        }
        Ok(out)
    }
    /// Starts a job. One job at a time per project.
    pub fn start(&mut self, ask: &Ask) -> Result<Job, String> {
        if self.running().is_some() {
            return Err("a job is already running on this project".into());
        }
        let stages = self.plan(ask)?;
        self.apply_timing()?;
        self.job_seq += 1;
        let kind = match ask {
            Ask::Build => "build",
            Ask::Fix { .. } => "fix",
            Ask::Render => "render",
        };
        let job = Job { id: self.job_seq, kind: kind.into(), stages, base: self.asset.clone(), cancelled: false };
        self.job = Some(job.clone());
        Ok(job)
    }
    /// The asset the agent starts a stage from (the project's current one), and marks the stage running.
    pub fn begin(&mut self, job: u64, stage: &str) -> Result<Option<Value>, String> {
        let head = self.asset.clone();
        let st = self.stage_mut(job, stage)?;
        st.status = Status::Running;
        st.error = None;
        // the stage's own work is measured from here: edits made before it began are not its changes
        if let Some(j) = self.job.as_mut() {
            j.base = head.clone();
        }
        Ok(head)
    }
    /// Hands in the asset a stage produced. Nothing is taken unless the whole document is valid, stays inside the
    /// stage's scope and holds what the stage was for. `angles_checked`: findings are computed for the sheet settings.
    pub fn submit(&mut self, job: u64, stage: &str, candidate: &Value) -> Submit {
        let mut r = Submit { rev: self.rev, ..Default::default() };
        let (scope, base) = match self.stage_mut(job, stage) {
            Ok(s) if s.status == Status::Running => (s.scope.clone(), self.job.as_ref().and_then(|j| j.base.clone())),
            Ok(_) => {
                r.errors.push(Diag::error("job.stage", "", format!("stage {stage} is not running")));
                return r;
            }
            Err(e) => {
                r.errors.push(Diag::error("job.stage", "", e));
                return r;
            }
        };
        if let Err(e) = structure(candidate) {
            r.errors = e;
            return r;
        }
        let changed = changed_sections(base.as_ref(), Some(candidate));
        let outside: Vec<&String> = changed.iter().filter(|s| !in_scope(&scope, s)).collect();
        if !outside.is_empty() {
            r.errors.push(Diag::error("job.scope", "", format!("this task may change only {}; it also changed {}. Put those parts back as they were.", scope.join(", "), outside.iter().map(|s| s.as_str()).collect::<Vec<_>>().join(", "))));
            return r;
        }
        r.errors = new_fx(base.as_ref(), candidate);
        if !r.errors.is_empty() {
            return r;
        }
        // what the stage is for
        let required: Vec<String> = match stage.strip_prefix("clip:") {
            Some(c) => vec![c.to_string()],
            // after the model or a fix, every clip that already exists must still satisfy the request
            None => self.settings.clips.iter().filter(|c| candidate.get("clips").and_then(|m| m.get(&c.id)).is_some()).map(|c| c.id.clone()).collect(),
        };
        r.errors = against_request(candidate, &self.settings.clips, &required);
        if stage == "fix" && changed.is_empty() {
            r.errors.push(Diag::error("job.nochange", "", "the asset was not changed".into()));
        }
        if !r.errors.is_empty() {
            return r;
        }
        // A section edited elsewhere since the stage began is never overwritten, and a clip made for a rig that
        // has changed meanwhile is not taken either: the whole result is refused and the stage can run again.
        let mut merged = self.asset.clone().unwrap_or(Value::Null);
        if let Some(head) = &self.asset {
            let moved = changed_sections(base.as_ref(), Some(head));
            r.stale = changed.iter().filter(|s| moved.contains(s)).cloned().collect();
            if r.stale.is_empty() && moved.iter().any(|s| s == "model") && !changed.is_empty() {
                r.stale.push("model".into());
            }
        }
        if !r.stale.is_empty() {
            r.errors.push(Diag::error("job.stale", "", format!("{} was edited after this task started; the newer edit was kept and the task's result was not applied", r.stale.join(", "))));
            return r;
        }
        for s in &changed {
            if merged.is_null() {
                merged = candidate.clone();
            } else {
                set_section(&mut merged, s, candidate);
            }
        }
        let asset = match structure(&merged) {
            Ok(a) => a,
            Err(mut e) => {
                for d in &mut e {
                    d.message = format!("after merging with edits made meanwhile: {}", d.message);
                }
                r.errors = e;
                return r;
            }
        };
        // findings of the sections that changed (a model change puts every clip in question again)
        let model_changed = changed.iter().any(|s| s == "model") && !r.stale.iter().any(|s| s == "model");
        let clips: Vec<String> = if model_changed { asset.clips.keys().cloned().collect() } else { changed.iter().filter(|s| !r.stale.contains(s)).filter_map(|s| s.strip_prefix("clip:").map(String::from)).filter(|c| asset.clips.contains_key(c)).collect() };
        let found = diagnose::run(&asset, &self.settings, model_changed || self.checked.model.is_none(), &clips);
        r.errors = found.iter().filter(|d| d.is_error()).cloned().collect();
        if !r.errors.is_empty() {
            return r;
        }
        r.warnings = found;
        // commit
        self.asset = Some(merged);
        self.rev += 1;
        r.rev = self.rev;
        r.changed = changed.iter().filter(|s| !r.stale.contains(s)).cloned().collect();
        if model_changed || self.checked.model.is_none() {
            self.mark_checked("model");
            self.reports.insert("model".into(), r.warnings.iter().filter(|d| d.section == "model").cloned().collect());
            if let Some(b) = self.report_basis("model") {
                self.report_basis.insert("model".into(), b);
            }
        }
        for c in &clips {
            let name = format!("clip:{c}");
            self.mark_checked(&name);
            self.reports.insert(name.clone(), r.warnings.iter().filter(|d| d.section == name).cloned().collect());
            if let Some(b) = self.report_basis(&name) {
                self.report_basis.insert(name, b);
            }
        }
        let live: BTreeSet<String> = self.asset.as_ref().map(clip_names).unwrap_or_default().into_iter().collect();
        self.checked.clips.retain(|k, _| live.contains(k));
        self.reports.retain(|k, _| k == "model" || k.strip_prefix("clip:").map(|c| live.contains(c)).unwrap_or(false));
        let reports = &self.reports;
        self.report_basis.retain(|k, _| reports.contains_key(k));
        let head = self.asset.clone();
        let warnings = r.warnings.clone();
        if let Some(j) = self.job.as_mut() {
            j.base = head;
            if let Some(s) = j.stages.iter_mut().find(|s| s.id == stage) {
                s.status = Status::Done;
                s.diags = warnings;
            }
        }
        r.ok = true;
        r
    }
    pub fn fail(&mut self, job: u64, stage: &str, error: &str, diags: Vec<Diag>) {
        if let Ok(s) = self.stage_mut(job, stage) {
            s.status = Status::Failed;
            s.error = Some(error.to_string());
            s.diags = diags;
        }
    }
    /// Cancels the running job. Sections and versions committed so far stay.
    pub fn cancel(&mut self) -> bool {
        match self.job.as_mut().filter(|j| !j.finished()) {
            Some(j) => {
                j.cancelled = true;
                for s in &mut j.stages {
                    if s.status == Status::Running || s.status == Status::Pending {
                        s.status = Status::Cancelled;
                    }
                }
                true
            }
            None => false,
        }
    }

    // ----- Studio edits -----
    /// An edit from the studio (or any editor that shows the asset). `base_rev` is the revision the editor started
    /// from: when the project moved on meanwhile, the editor's changed sections are laid over the current asset.
    /// Returns the asset now in effect.
    pub fn edit(&mut self, asset: &Value, base: Option<&Value>) -> Result<Value, String> {
        structure(asset).map_err(|e| e.iter().map(|d| d.message.clone()).collect::<Vec<_>>().join("; "))?;
        let merged = match (&self.asset, base) {
            (Some(head), Some(base)) if hash(head) != hash(base) => {
                let mut m = head.clone();
                for s in changed_sections(Some(base), Some(asset)) {
                    set_section(&mut m, &s, asset);
                }
                structure(&m).map_err(|e| format!("the edit does not fit the asset as it is now: {}", e.iter().map(|d| d.message.clone()).collect::<Vec<_>>().join("; ")))?;
                m
            }
            _ => asset.clone(),
        };
        if self.asset.as_ref().map(hash) != Some(hash(&merged)) {
            self.asset = Some(merged.clone());
            self.rev += 1;
        }
        Ok(merged)
    }

    // ----- Versions -----
    /// Checks that a sheet can be rendered and returns the typed asset and the settings to render with.
    pub fn render_input(&self) -> Result<(Asset, Value, RenderSettings, u64), String> {
        self.settings.validate()?;
        let v = self.asset.clone().ok_or("there is no model to render yet")?;
        let a = structure(&v).map_err(|e| e.iter().map(|d| d.message.clone()).collect::<Vec<_>>().join("; "))?;
        let miss = against_request(&v, &self.settings.clips, &self.settings.clips.iter().map(|c| c.id.clone()).collect::<Vec<_>>());
        if !miss.is_empty() {
            return Err(miss.iter().map(|d| d.message.clone()).collect::<Vec<_>>().join("; "));
        }
        Ok((a, v, self.settings.clone(), self.rev))
    }
    /// Records a rendered sheet as a new version. `rev` is the revision the sheet was rendered from: a sheet of an
    /// older asset is refused, so a render that ends late never becomes the newest version of a newer asset.
    pub fn add_version(&mut self, rev: u64, asset: &Value, settings: &RenderSettings, clips: Vec<ClipOut>, note: &str, at: u64, key_prefix: &str) -> Result<Version, String> {
        if rev != self.rev || settings != &self.settings {
            return Err("the asset or the sheet settings changed while the sheet was being rendered; render again".into());
        }
        let snap = hash(asset);
        self.snapshots.entry(snap.clone()).or_insert_with(|| asset.clone());
        self.ver_seq = self.ver_seq.max(self.versions.iter().map(|v| v.n).max().unwrap_or(0)) + 1;
        let v = Version { n: self.ver_seq, at, note: note.to_string(), snapshot: snap, settings: settings.clone(), sheet: format!("{key_prefix}:v{}", self.ver_seq), clips };
        self.versions.push(v.clone());
        // the sheet is the last stage of a job
        if let Some(st) = self.job.as_mut().filter(|j| !j.finished()).and_then(|j| j.stages.iter_mut().find(|s| s.id == "render")) {
            st.status = Status::Done;
        }
        Ok(v)
    }
    /// Brings back the asset and the settings a version was rendered from. The version list is not changed.
    pub fn restore(&mut self, n: u32) -> Result<(), String> {
        if self.running().is_some() {
            return Err("a job is running".into());
        }
        let v = self.versions.iter().find(|v| v.n == n).ok_or(format!("there is no version v{n}"))?.clone();
        let a = self.snapshots.get(&v.snapshot).ok_or(format!("the asset of version v{n} is not in the project file"))?.clone();
        if self.asset.as_ref().map(hash) != Some(hash(&a)) {
            self.asset = Some(a);
            self.rev += 1;
        }
        self.settings = v.settings;
        Ok(())
    }
    pub fn drop_version(&mut self, n: u32) {
        self.versions.retain(|v| v.n != n);
        let used: BTreeSet<&String> = self.versions.iter().map(|v| &v.snapshot).collect();
        let keep: Vec<String> = self.snapshots.keys().filter(|k| used.contains(k)).cloned().collect();
        self.snapshots.retain(|k, _| keep.contains(k));
    }
    /// What a version's sheet was rendered from.
    pub fn version_input(&self, n: u32) -> Result<(Asset, RenderSettings, Version), String> {
        let v = self.versions.iter().find(|v| v.n == n).ok_or(format!("there is no version v{n}"))?.clone();
        let a = self.snapshots.get(&v.snapshot).ok_or(format!("the asset of version v{n} is not in the project file"))?;
        let asset = structure(a).map_err(|e| e.iter().map(|d| d.message.clone()).collect::<Vec<_>>().join("; "))?;
        Ok((asset, v.settings.clone(), v))
    }

    /// What the board and the studio show: everything except the asset documents themselves.
    pub fn summary(&self) -> Value {
        let clips: Vec<Value> = self
            .asset
            .as_ref()
            .and_then(|a| a.get("clips"))
            .and_then(|c| c.as_object())
            .map(|m| m.iter().map(|(n, c)| json!({ "id": n, "sec": clip_seconds(c), "loop": clip_loops(c), "desc": c.get("desc").cloned().unwrap_or(Value::Null), "state": self.section_state(&format!("clip:{n}")), "report": self.reports.get(&format!("clip:{n}")).cloned().unwrap_or_default(), "reported": self.reports.contains_key(&format!("clip:{n}")), "current": self.report_current(&format!("clip:{n}")) })).collect())
            .unwrap_or_default();
        let last = self.versions.last();
        // what differs from the newest version decides what a new version would need
        let asset_changed = match (last, &self.asset) {
            (Some(v), Some(a)) => v.snapshot != hash(a),
            (None, Some(_)) => true,
            _ => false,
        };
        let settings_changed = last.map(|v| v.settings != self.settings).unwrap_or(false);
        json!({
            "schema": self.schema, "rev": self.rev, "has_asset": self.asset.is_some(),
            "head": self.asset.as_ref().map(hash),
            "name": self.asset.as_ref().and_then(|a| a.get("name")).cloned().unwrap_or(Value::Null),
            "model": { "state": self.section_state("model"), "report": self.reports.get("model").cloned().unwrap_or_default(), "reported": self.reports.contains_key("model"), "current": self.report_current("model") },
            "clips": clips, "request": self.request, "settings": self.settings,
            "versions": self.versions.iter().map(|v| json!({ "n": v.n, "at": v.at, "note": v.note, "sheet": v.sheet, "snapshot": v.snapshot, "settings": v.settings, "clips": v.clips })).collect::<Vec<_>>(),
            "pending": { "asset": asset_changed, "settings": settings_changed },
            "job": self.job.as_ref().map(|j| json!({ "id": j.id, "kind": j.kind, "cancelled": j.cancelled, "running": !j.finished(), "stages": j.stages })),
            "limits": { "height": [HEIGHT_RANGE.0, HEIGHT_RANGE.1], "fps": [FPS_RANGE.0, FPS_RANGE.1], "sec": [SEC_RANGE.0, SEC_RANGE.1], "engine_fps": crate::anim::FPS, "default_fps": DEFAULT_FPS, "frame": "square" },
        })
    }
}

/// The work contract handed to the agent for one stage (written as job.json in the work folder).
pub fn contract(e: &Engine, stage: &Stage, files: &Value, feedback: Option<&str>, marks: &[String]) -> Value {
    let s = &e.settings;
    let task = match stage.id.as_str() {
        "model" => "model".to_string(),
        "fix" => "fix".to_string(),
        other => other.to_string(),
    };
    let wanted: Vec<Value> = s.clips.iter().map(|c| json!({ "id": c.id, "name": c.name, "desc": c.desc, "sec": c.sec, "fps": c.out_fps(), "loop": c.looped, "exists": e.has_clip(&c.id), "state": e.section_state(&format!("clip:{}", c.id)) })).collect();
    let mut o = Map::new();
    o.insert("task".into(), json!(task));
    o.insert("prompt".into(), json!(e.request.prompt));
    o.insert("files".into(), files.clone());
    o.insert("settings".into(), json!({ "height": s.height, "frame": [s.height, s.height], "angles": s.angles, "elev": s.elev, "palette": s.palette, "engine_fps": crate::anim::FPS }));
    o.insert("clips".into(), json!(wanted));
    o.insert("scope".into(), json!({ "may_change": stage.scope, "note": "\"*\" = any part. Parts outside the scope must stay byte-for-byte as they are; the app refuses the result otherwise." }));
    if let Some(c) = stage.id.strip_prefix("clip:") {
        o.insert("clip".into(), json!(s.clips.iter().find(|x| x.id == c).map(|c| json!({ "id": c.id, "name": c.name, "desc": c.desc, "sec": c.sec, "fps": c.out_fps(), "loop": c.looped }))));
    }
    if let Some(f) = feedback {
        o.insert("feedback".into(), json!(f));
    }
    if !marks.is_empty() {
        o.insert("marks".into(), json!(marks));
    }
    o.insert("model_state".into(), json!(e.section_state("model")));
    Value::Object(o)
}

/// Settings of a contract file, for the command line tools the agent runs.
pub fn settings_of_contract(job: &Value) -> RenderSettings {
    let s = &job["settings"];
    let clips: Vec<ClipSpec> = job["clips"].as_array().map(|a| a.iter().filter_map(|c| serde_json::from_value(c.clone()).ok()).collect()).unwrap_or_default();
    RenderSettings {
        height: s["height"].as_u64().unwrap_or(64) as u32,
        angles: s["angles"].as_array().map(|a| a.iter().filter_map(|x| x.as_f64().map(|v| v as f32)).collect()).filter(|a: &Vec<f32>| !a.is_empty()).unwrap_or_else(|| RenderSettings::default().angles),
        elev: s["elev"].as_f64().unwrap_or(30.0) as f32,
        palette: s["palette"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default(),
        style: json!({}),
        clips,
    }
}

/// The check the agent runs on its own file: the same code as `Engine::submit`, without a project.
/// `required`: clips the task must deliver.
pub fn check_file(asset: &Value, settings: &RenderSettings, required: &[String]) -> Vec<Diag> {
    let a = match structure(asset) {
        Ok(a) => a,
        Err(e) => return e,
    };
    let mut need: Vec<String> = required.to_vec();
    need.extend(settings.clips.iter().filter(|c| a.clips.contains_key(&c.id) && !required.contains(&c.id)).map(|c| c.id.clone()));
    let mut out = against_request(asset, &settings.clips, &need);
    let clips: Vec<String> = a.clips.keys().cloned().collect();
    out.extend(diagnose::run(&a, settings, true, &clips));
    out
}

pub use sheet::render as render_sheet;
