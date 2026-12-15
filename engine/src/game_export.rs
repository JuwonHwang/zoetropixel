// Game files from a version sheet: the frames of the chosen motions and directions, written as .pix text, a PNG
// sheet with JSON, an animated GIF, or a Godot 4 SpriteFrames resource. The sheet comes as the stored PNG and its
// meta (w, h, frames, cols, tags, ms, engine), the layout sheet.rs writes.
use crate::export::png_bytes;
use crate::sheet::pack_cols;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;

/// Errors the app shows in its own words: "export.colors <limit> <pix|gif>", "export.no_frames", "export.no_maps".
pub const NO_FRAMES: &str = "export.no_frames";
pub const NO_MAPS: &str = "export.no_maps";
pub const NO_FX: &str = "export.no_fx";

#[derive(Deserialize, Clone, Debug)]
pub struct Tag {
    pub name: String,
    pub from: usize,
    pub to: usize,
    #[serde(default)]
    pub angle: Option<f64>,
    #[serde(default)]
    pub clip: Option<String>,
    #[serde(default, rename = "loop")]
    pub looped: Option<bool>,
}
/// The meta of a stored sheet. Sheets saved before rows wrapped have no cols: one row.
#[derive(Deserialize, Clone, Debug)]
pub struct Meta {
    pub w: usize,
    pub h: usize,
    pub frames: usize,
    #[serde(default)]
    pub cols: Option<usize>,
    pub tags: Vec<Tag>,
    #[serde(default)]
    pub ms: Vec<f64>,
    #[serde(default)]
    pub engine: Option<Value>,
}
/// A sheet's pixels in its stored layout (frames left to right, wrapping into rows).
pub struct Sheet {
    pub meta: Meta,
    pub rgba: Vec<u8>,
}
impl Sheet {
    fn cols(&self) -> usize {
        self.meta.cols.unwrap_or(self.meta.frames).max(1)
    }
    fn px(&self, frame: usize, x: usize, y: usize) -> [u8; 4] {
        let c = self.cols();
        let (fx, fy) = ((frame % c) * self.meta.w, (frame / c) * self.meta.h);
        let o = ((fy + y) * c * self.meta.w + fx + x) * 4;
        self.rgba.get(o..o + 4).map(|p| [p[0], p[1], p[2], p[3]]).unwrap_or([0; 4])
    }
}
/// A direction to export: the key it has in the sheet's tags and the name it gets in the game files (a sheet drawn
/// at 75° has key a75 and may be exported as w). A plain string is both.
#[derive(Deserialize, Clone, Debug)]
#[serde(untagged)]
pub enum Dir {
    Same(String),
    Named { key: String, name: String },
}
impl Dir {
    fn key(&self) -> &str {
        match self {
            Dir::Same(k) | Dir::Named { key: k, .. } => k,
        }
    }
    fn name(&self) -> &str {
        match self {
            Dir::Same(k) | Dir::Named { name: k, .. } => k,
        }
    }
}

/// What a tag says about its motion, carried into the game files: the clip, the direction (export name and angle)
/// and whether it loops. Sheets drawn before directions were recorded have no angle and carry nothing.
#[derive(Clone, Debug, PartialEq)]
pub struct About {
    pub clip: Option<String>,
    pub dir: String,
    pub angle: f64,
    pub looped: bool,
}
#[derive(Clone, Debug, PartialEq)]
pub struct SelTag {
    pub name: String,
    pub from: usize,
    pub to: usize,
    pub about: Option<About>,
}
#[derive(Clone, Debug, PartialEq)]
pub struct Frame {
    pub src: usize,
    pub ms: f64,
}
#[derive(Clone, Debug, Default)]
pub struct Selection {
    pub frames: Vec<Frame>,
    pub tags: Vec<SelTag>,
}

fn about(t: &Tag, clip: Option<&str>, dir: &str) -> Option<About> {
    t.angle.map(|angle| About { clip: clip.map(str::to_string), dir: dir.to_string(), angle, looped: clip.is_some() && t.looped.unwrap_or(true) })
}
/// The frames of the chosen motions × directions, in that order, numbered from 0. No motions means a still: one
/// frame per direction (the first frame of its tag), the tag named after the direction.
pub fn pick(meta: &Meta, anims: &[String], dirs: &[Dir]) -> Selection {
    let ms = |i: usize| meta.ms.get(i).copied().unwrap_or(100.0);
    let mut s = Selection::default();
    if anims.is_empty() {
        for d in dirs {
            let Some(t) = meta.tags.iter().find(|t| t.name.ends_with(&format!("_{}", d.key()))) else { continue };
            let at = s.frames.len();
            s.tags.push(SelTag { name: d.name().to_string(), from: at, to: at, about: about(t, None, d.name()) });
            s.frames.push(Frame { src: t.from, ms: ms(t.from) });
        }
        return s;
    }
    for a in anims {
        for d in dirs {
            let Some(t) = meta.tags.iter().find(|t| t.name == format!("{a}_{}", d.key())) else { continue };
            let from = s.frames.len();
            s.frames.extend((t.from..=t.to).map(|i| Frame { src: i, ms: ms(i) }));
            s.tags.push(SelTag { name: format!("{a}_{}", d.name()), from, to: s.frames.len() - 1, about: about(t, Some(a), d.name()) });
        }
    }
    s
}

// A number as JSON and in text: whole numbers without a fraction (12, not 12.0)
fn num(x: f64) -> Value {
    if x.fract() == 0.0 && x.abs() < 1e15 {
        json!(x as i64)
    } else {
        json!(x)
    }
}
fn round(x: f64, places: i32) -> f64 {
    let p = 10f64.powi(places);
    (x * p).round() / p
}
fn text(x: f64) -> String {
    num(x).to_string()
}

// ---------- .pix ----------
/// .pix color keys: one ASCII character other than '#', '.' or space.
const KEYS: &str = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!$%&*+-/:;<=>?@^_~|,'\"`()[]{}\\";
pub fn to_pix(sheet: &Sheet, sel: &Selection) -> Result<String, String> {
    let keys: Vec<char> = KEYS.chars().collect();
    let mut key_of: HashMap<String, char> = HashMap::new();
    let mut palette: Vec<String> = Vec::new();
    let (w, h) = (sheet.meta.w, sheet.meta.h);
    let mut rows = Vec::new();
    for f in &sel.frames {
        let mut lines = Vec::with_capacity(h);
        for y in 0..h {
            let mut line = String::with_capacity(w);
            for x in 0..w {
                let [r, g, b, a] = sheet.px(f.src, x, y);
                if a == 0 {
                    line.push('.');
                    continue;
                }
                let c = if a == 255 { format!("#{r:02x}{g:02x}{b:02x}") } else { format!("#{r:02x}{g:02x}{b:02x}{a:02x}") };
                let k = match key_of.get(&c) {
                    Some(k) => *k,
                    None => {
                        if palette.len() >= keys.len() {
                            return Err(format!("export.colors {} pix", keys.len()));
                        }
                        let k = keys[palette.len()];
                        key_of.insert(c.clone(), k);
                        palette.push(c);
                        k
                    }
                };
                line.push(k);
            }
            lines.push(line);
        }
        rows.push(lines);
    }
    let mut out = vec![format!("size {w} {h}"), "palette".into(), ". transparent".into()];
    out.extend(palette.iter().map(|c| format!("{} {c}", key_of[c])));
    out.extend(sel.tags.iter().map(|t| format!("tag {} {} {}", t.name, t.from + 1, t.to + 1)));
    for (f, lines) in sel.frames.iter().zip(rows) {
        out.push(format!("frame ms={}", text(f.ms)));
        out.extend(lines);
    }
    Ok(out.join("\n") + "\n")
}

// ---------- PNG sheet ----------
/// Where frame i of n goes in an exported sheet at `scale`: left to right, wrapping so no side passes SHEET_MAX.
fn layout(sheet: &Sheet, n: usize, scale: usize) -> (usize, usize, usize) {
    let (w, h) = (sheet.meta.w * scale, sheet.meta.h * scale);
    (w, h, pack_cols(w, n))
}
fn frame_pos(sheet: &Sheet, n: usize, scale: usize, i: usize) -> (usize, usize) {
    let (w, h, cols) = layout(sheet, n, scale);
    ((i % cols) * w, (i / cols) * h)
}
/// The chosen frames as RGBA at `scale`: (width, height, pixels).
pub fn strip(sheet: &Sheet, sel: &Selection, scale: usize) -> (usize, usize, Vec<u8>) {
    let n = sel.frames.len();
    let (w, h, cols) = layout(sheet, n, scale);
    let (sw, sh) = (cols * w, n.div_ceil(cols) * h);
    let mut out = vec![0u8; sw * sh * 4];
    for (i, f) in sel.frames.iter().enumerate() {
        let (ox, oy) = frame_pos(sheet, n, scale, i);
        for y in 0..h {
            for x in 0..w {
                let o = ((oy + y) * sw + ox + x) * 4;
                out[o..o + 4].copy_from_slice(&sheet.px(f.src, x / scale, y / scale));
            }
        }
    }
    (sw, sh, out)
}
pub fn strip_png(sheet: &Sheet, sel: &Selection) -> Vec<u8> {
    let (w, h, rgba) = strip(sheet, sel, 1);
    png_bytes(w, h, &rgba)
}

/// Where the model's origin (the point between the feet) lies in every frame, in pixels from the frame's top-left,
/// and the model units one frame side spans. Sheets the engine drew carry both.
/// Numbers are written with the decimals they were computed to (sheets store f32 values: 27.09, not 27.0900001).
fn origin(sheet: &Sheet) -> (Option<Value>, Option<Value>) {
    fn tidy(v: &Value) -> Value {
        match v {
            Value::Number(n) => n.as_f64().map(|x| num((x as f32).to_string().parse().unwrap_or(x))).unwrap_or(v.clone()),
            Value::Array(a) => Value::Array(a.iter().map(tidy).collect()),
            _ => v.clone(),
        }
    }
    let e = sheet.meta.engine.as_ref();
    let pivot = e.and_then(|e| e.get("pivot")).filter(|v| !v.is_null()).map(tidy);
    let span = pivot.as_ref().and(e.and_then(|e| e.get("span")).filter(|v| !v.is_null()).map(tidy));
    (pivot, span)
}
// The JSON's entries, with their keys in this order
#[derive(Serialize)]
struct FrameOut {
    x: usize,
    y: usize,
    ms: Value,
}
#[derive(Serialize)]
struct TagOut<'a> {
    name: &'a str,
    from: usize,
    to: usize,
}
#[derive(Serialize)]
struct DirOut<'a> {
    key: &'a str,
    angle: Value,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AnimOut<'a> {
    name: &'a str,
    clip: Option<&'a str>,
    direction: &'a str,
    angle: Value,
    from: usize,
    to: usize,
    frames: usize,
    fps: Value,
    duration_ms: Value,
    #[serde(rename = "loop")]
    looped: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct JsonOut<'a> {
    image: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    albedo: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    normal: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    normal_space: Option<&'a str>,
    /// Trails and particles in front of and behind the body (drawn back, body, front), same frames
    #[serde(skip_serializing_if = "Option::is_none")]
    fx: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    fx_back: Option<&'a str>,
    frame_width: usize,
    frame_height: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pivot: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    span: Option<Value>,
    frames: Vec<FrameOut>,
    tags: Vec<TagOut<'a>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    directions: Option<Vec<DirOut<'a>>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    animations: Option<Vec<AnimOut<'a>>>,
}
/// The JSON beside a PNG sheet: frame places and lengths, tags, and per motion its direction, frame range, frame
/// count, frames per second, length of one pass and whether it repeats. Angles: 0 = facing the camera, 90 = facing
/// screen left. `albedo` and `normal` name the unshaded color sheet and the normal map when they are written too.
pub fn sheet_json(sheet: &Sheet, sel: &Selection, image: &str, albedo: Option<&str>, normal: Option<&str>) -> String {
    sheet_json_fx(sheet, sel, image, albedo, normal, None)
}
/// The same, naming the FX layer sheets (front, back) when they are written too.
pub fn sheet_json_fx(sheet: &Sheet, sel: &Selection, image: &str, albedo: Option<&str>, normal: Option<&str>, fx: Option<(&str, &str)>) -> String {
    let n = sel.frames.len();
    let (pivot, span) = origin(sheet);
    let known: Vec<(&SelTag, &About)> = sel.tags.iter().filter_map(|t| t.about.as_ref().map(|a| (t, a))).collect();
    let (directions, animations) = if known.is_empty() {
        (None, None)
    } else {
        let mut dirs: Vec<DirOut> = Vec::new();
        for (_, a) in &known {
            if !dirs.iter().any(|d| d.key == a.dir) {
                dirs.push(DirOut { key: &a.dir, angle: num(a.angle) });
            }
        }
        let anims = known
            .iter()
            .map(|(t, a)| {
                let frames = t.to - t.from + 1;
                let ms: f64 = sel.frames[t.from..=t.to].iter().map(|f| f.ms).sum();
                let still = a.clip.is_none();
                AnimOut {
                    name: &t.name,
                    clip: a.clip.as_deref(),
                    direction: &a.dir,
                    angle: num(a.angle),
                    from: t.from,
                    to: t.to,
                    frames,
                    fps: if still { json!(0) } else { num(round(frames as f64 * 1000.0 / ms, 3)) },
                    duration_ms: if still { json!(0) } else { num(ms.round()) },
                    looped: a.looped,
                }
            })
            .collect();
        (Some(dirs), Some(anims))
    };
    let out = JsonOut {
        image,
        albedo,
        normal,
        normal_space: normal.map(|_| "x right · y up · z out of screen (OpenGL · Godot convention)"),
        fx: fx.map(|f| f.0),
        fx_back: fx.map(|f| f.1),
        frame_width: sheet.meta.w,
        frame_height: sheet.meta.h,
        pivot,
        span,
        frames: sel
            .frames
            .iter()
            .enumerate()
            .map(|(i, f)| {
                let (x, y) = frame_pos(sheet, n, 1, i);
                FrameOut { x, y, ms: num(f.ms) }
            })
            .collect(),
        tags: sel.tags.iter().map(|t| TagOut { name: &t.name, from: t.from, to: t.to }).collect(),
        directions,
        animations,
    };
    let mut buf = Vec::new();
    let mut ser = serde_json::Serializer::with_formatter(&mut buf, serde_json::ser::PrettyFormatter::with_indent(b"\t"));
    out.serialize(&mut ser).expect("JSON of plain values");
    String::from_utf8(buf).expect("UTF-8 JSON") + "\n"
}

// ---------- GIF ----------
/// An animated GIF at `scale`, for viewing. Pixel art has few colors: the exact colors are used, index 0 is
/// transparent (alpha under 128), and each frame keeps its own length.
pub fn to_gif(sheet: &Sheet, sel: &Selection, scale: usize) -> Result<Vec<u8>, String> {
    let (w, h) = (sheet.meta.w * scale, sheet.meta.h * scale);
    let mut palette: Vec<[u8; 3]> = vec![[0, 0, 0]];
    let mut index: HashMap<[u8; 3], u8> = HashMap::new();
    let mut frames = Vec::with_capacity(sel.frames.len());
    for f in &sel.frames {
        let mut idx = vec![0u8; w * h];
        for y in 0..h {
            for x in 0..w {
                let [r, g, b, a] = sheet.px(f.src, x / scale, y / scale);
                if a < 128 {
                    continue;
                }
                let c = [r, g, b];
                idx[y * w + x] = match index.get(&c) {
                    Some(k) => *k,
                    None => {
                        if palette.len() >= 256 {
                            return Err("export.colors 255 gif".into());
                        }
                        palette.push(c);
                        let k = (palette.len() - 1) as u8;
                        index.insert(c, k);
                        k
                    }
                };
            }
        }
        frames.push(idx);
    }
    // a GIF palette has a power-of-two size
    let size = palette.len().next_power_of_two().max(2);
    let mut flat: Vec<u8> = palette.iter().flatten().copied().collect();
    flat.resize(size * 3, 0);
    let mut out = Vec::new();
    {
        let mut enc = gif::Encoder::new(&mut out, w as u16, h as u16, &flat).map_err(|e| e.to_string())?;
        enc.set_repeat(gif::Repeat::Infinite).map_err(|e| e.to_string())?;
        for (idx, f) in frames.iter().zip(&sel.frames) {
            let mut fr = gif::Frame::default();
            fr.width = w as u16;
            fr.height = h as u16;
            fr.buffer = std::borrow::Cow::Borrowed(idx);
            // GIF delays are in 1/100 s
            fr.delay = (f.ms / 10.0).round().clamp(0.0, u16::MAX as f64) as u16;
            fr.dispose = gif::DisposalMethod::Background;
            fr.transparent = Some(0);
            enc.write_frame(&fr).map_err(|e| e.to_string())?;
        }
    }
    Ok(out)
}

// ---------- Godot ----------
/// Godot 4 SpriteFrames (.tres): one animation per motion × direction tag, frames cut from the exported sheet as
/// AtlasTextures. The sheet is wrapped in a CanvasTexture with nearest filtering (texture_filter = 1), with the normal
/// map when there is one. Image paths are file names next to the .tres (Godot 4 loads them as relative paths).
/// The origin goes in as resource metadata: with AnimatedSprite2D.centered, offset = frame size / 2 - pivot.
pub fn to_sprite_frames(sheet: &Sheet, sel: &Selection, image: &str, normal: Option<&str>) -> String {
    let n = sel.frames.len();
    let (w, h) = (sheet.meta.w, sheet.meta.h);
    let mut ext = vec![format!("[ext_resource type=\"Texture2D\" path=\"{image}\" id=\"1\"]")];
    if let Some(nm) = normal {
        ext.push(format!("[ext_resource type=\"Texture2D\" path=\"{nm}\" id=\"2\"]"));
    }
    let mut subs = vec![format!(
        "[sub_resource type=\"CanvasTexture\" id=\"sheet\"]\ndiffuse_texture = ExtResource(\"1\"){}\ntexture_filter = 1",
        if normal.is_some() { "\nnormal_texture = ExtResource(\"2\")" } else { "" }
    )];
    for i in 0..n {
        let (x, y) = frame_pos(sheet, n, 1, i);
        subs.push(format!("[sub_resource type=\"AtlasTexture\" id=\"f{i}\"]\natlas = SubResource(\"sheet\")\nregion = Rect2({x}, {y}, {w}, {h})"));
    }
    // when frame lengths differ within a tag, the first frame sets the speed and the others are multiples of it
    let anims: Vec<String> = sel
        .tags
        .iter()
        .map(|t| {
            let base = if sel.frames[t.from].ms > 0.0 { sel.frames[t.from].ms } else { 100.0 };
            let frames: Vec<String> = (t.from..=t.to).map(|i| format!("{{\n\"duration\": {},\n\"texture\": SubResource(\"f{i}\")\n}}", text(round(sel.frames[i].ms / base, 4)))).collect();
            let looped = t.about.as_ref().map(|a| a.looped).unwrap_or(true);
            format!("{{\n\"frames\": [{}],\n\"loop\": {looped},\n\"name\": &\"{}\",\n\"speed\": {}\n}}", frames.join(", "), t.name, text(round(1000.0 / base, 4)))
        })
        .collect();
    let meta = match origin(sheet).0 {
        Some(Value::Array(p)) if p.len() == 2 => format!("\nmetadata/pivot = Vector2({}, {})", p[0], p[1]),
        _ => String::new(),
    };
    format!(
        "[gd_resource type=\"SpriteFrames\" load_steps={} format=3]\n\n{}\n\n{}\n\n[resource]\nanimations = [{}]{meta}\n",
        ext.len() + subs.len() + 1,
        ext.join("\n"),
        subs.join("\n\n"),
        anims.join(", ")
    )
}

// ---------- One export ----------
/// What to write. `main` is the sheet file (.pix, .png or .gif); `data` the JSON beside a PNG sheet or the .tres of a
/// Godot export; `albedo` and `normal` the unshaded color sheet and the normal map, cut with the same frames.
#[derive(Deserialize, Debug)]
pub struct Request {
    pub meta: Meta,
    #[serde(default)]
    pub anims: Vec<String>,
    pub dirs: Vec<Dir>,
    /// pix, png, gif or godot
    pub kind: String,
    pub main: String,
    #[serde(default)]
    pub data: Option<String>,
    #[serde(default)]
    pub albedo: Option<String>,
    #[serde(default)]
    pub normal: Option<String>,
    /// The FX layer sheets (front, back), cut with the same frames; for a lit export, whose unshaded color and normal
    /// map are the body's. A Godot export gets a SpriteFrames resource for each, with the same animations.
    #[serde(default)]
    pub fx: Option<String>,
    #[serde(default)]
    pub fx_back: Option<String>,
}
fn file_name(p: &str) -> &str {
    p.rsplit(['/', '\\']).next().unwrap_or(p)
}
/// The files of one export as (path, bytes). `baked` is the version's sheet; `albedo` and `normal` its unshaded color
/// sheet and normal map, decoded, when the request writes them.
pub fn export(req: &Request, baked: Vec<u8>, albedo: Option<Vec<u8>>, normal: Option<Vec<u8>>) -> Result<Vec<(String, Vec<u8>)>, String> {
    export_fx(req, baked, albedo, normal, None)
}
/// The same, with the version's FX layer sheets (front, back) decoded, when the request writes them.
pub fn export_fx(req: &Request, baked: Vec<u8>, albedo: Option<Vec<u8>>, normal: Option<Vec<u8>>, fx: Option<(Vec<u8>, Vec<u8>)>) -> Result<Vec<(String, Vec<u8>)>, String> {
    let sheet = |rgba: Vec<u8>| Sheet { meta: req.meta.clone(), rgba };
    let main = sheet(baked);
    let sel = pick(&req.meta, &req.anims, &req.dirs);
    if sel.frames.is_empty() {
        return Err(NO_FRAMES.into());
    }
    let mut out = Vec::new();
    for (path, rgba) in [(&req.albedo, albedo), (&req.normal, normal)] {
        if let Some(p) = path {
            let rgba = rgba.ok_or(NO_MAPS)?;
            out.push((p.clone(), strip_png(&sheet(rgba), &sel)));
        }
    }
    let (fx_front, fx_back) = match fx {
        Some((a, b)) => (Some(a), Some(b)),
        None => (None, None),
    };
    for (path, rgba) in [(&req.fx, fx_front), (&req.fx_back, fx_back)] {
        if let Some(p) = path {
            let rgba = rgba.ok_or(NO_FX)?;
            out.push((p.clone(), strip_png(&sheet(rgba), &sel)));
        }
    }
    let fx_names = req.fx.as_deref().zip(req.fx_back.as_deref()).map(|(a, b)| (file_name(a), file_name(b)));
    let data = |ext: &str| req.data.clone().unwrap_or_else(|| format!("{}.{ext}", req.main.rsplit_once('.').map(|x| x.0).unwrap_or(&req.main)));
    match req.kind.as_str() {
        "godot" => {
            out.push((req.main.clone(), strip_png(&main, &sel)));
            // lit with a normal map, the base is the unshaded color instead of the baked shading
            let image = match (&req.albedo, &req.normal) {
                (Some(a), Some(_)) => file_name(a),
                _ => file_name(&req.main),
            };
            out.push((data("tres"), to_sprite_frames(&main, &sel, image, req.normal.as_deref().map(file_name)).into_bytes()));
            // the FX layers: one SpriteFrames each, played beside the body's (back below it, front above it)
            for p in [&req.fx, &req.fx_back].into_iter().flatten() {
                let stem = p.rsplit_once('.').map(|x| x.0).unwrap_or(p);
                out.push((format!("{stem}.tres"), to_sprite_frames(&main, &sel, file_name(p), None).into_bytes()));
            }
        }
        "pix" => out.push((req.main.clone(), to_pix(&main, &sel)?.into_bytes())),
        "png" => {
            out.push((req.main.clone(), strip_png(&main, &sel)));
            out.push((data("json"), sheet_json_fx(&main, &sel, file_name(&req.main), req.albedo.as_deref().map(file_name), req.normal.as_deref().map(file_name), fx_names).into_bytes()));
        }
        // GIF is for viewing, so 4x
        "gif" => out.push((req.main.clone(), to_gif(&main, &sel, 4)?)),
        k => return Err(format!("unknown export kind {k:?}")),
    }
    Ok(out)
}

/// A PNG decoded to 8-bit RGBA: (width, height, pixels).
pub fn decode_png(bytes: &[u8]) -> Result<(usize, usize, Vec<u8>), String> {
    let mut dec = png::Decoder::new(bytes);
    dec.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut rd = dec.read_info().map_err(|e| format!("sheet image: {e}"))?;
    let mut buf = vec![0; rd.output_buffer_size()];
    let info = rd.next_frame(&mut buf).map_err(|e| format!("sheet image: {e}"))?;
    let (w, h) = (info.width as usize, info.height as usize);
    let px = &buf[..info.buffer_size()];
    let rgba = match info.color_type {
        png::ColorType::Rgba => px.to_vec(),
        png::ColorType::Rgb => px.chunks_exact(3).flat_map(|p| [p[0], p[1], p[2], 255]).collect(),
        png::ColorType::GrayscaleAlpha => px.chunks_exact(2).flat_map(|p| [p[0], p[0], p[0], p[1]]).collect(),
        png::ColorType::Grayscale => px.iter().flat_map(|&g| [g, g, g, 255]).collect(),
        png::ColorType::Indexed => return Err("sheet image: indexed colors were not expanded".into()),
    };
    Ok((w, h, rgba))
}
