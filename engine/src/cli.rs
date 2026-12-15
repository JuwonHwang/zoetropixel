// Command line of the engine (the `zpx` binary and the app binary with `--zpx` both run this).
//   still  <asset.json> --out file.png [--res 64] [--style '{"angle":30}'] [--scale 4] [--bg #rrggbb] [--channel normal]
//   sizes  <asset.json> --out file.png [--angles 0,90]   rest pose at 16, 32, 64, 128, 256 on one image
//   clip   <asset.json> <clip> --out dir [--res 64] [--style json] [--gif scale] [--step n]
//   export <asset.json> --out dir [--res 64] [--style json] [--frames]      every clip, all channels, meta, GIFs
//   relight <asset.json> --out file.png [--clip name] [--res 64]            baked versus runtime lighting setups
//   bench  <asset.json>... [--res 16,32,64,128,256] [--json file]           timing distributions
// Project tools (the agent's checks; --job names the work contract job.json with the sheet settings and clips):
//   validate   <asset.json> --job job.json [--need clip,clip]      findings as text; exit code 1 when there are errors
//   turnaround <asset.json> --job job.json --out file.png          rest pose in every requested direction, plus a side view
//   strip      <asset.json> <clip> --job job.json --out file.png   rows = directions, columns = output frames
use std::path::{Path, PathBuf};
use crate::*;

fn arg(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1).cloned())
}
fn style_of(asset: &spec::Asset, args: &[String]) -> spec::Style {
    let mut over: serde_json::Value = arg(args, "--style").map(|s| serde_json::from_str(&s).expect("--style must be JSON")).unwrap_or(serde_json::json!({}));
    if let Some(r) = arg(args, "--res") {
        over["res"] = serde_json::json!(r.parse::<u32>().expect("--res"));
    }
    spec::Style::layered(asset, &over)
}
/// Nearest-neighbor upscale onto a background, for viewing.
fn upscale(l: &[u8], w: usize, h: usize, s: usize, bg: [u8; 3]) -> Vec<u8> {
    let mut o = vec![255u8; w * s * h * s * 4];
    for y in 0..h * s {
        for x in 0..w * s {
            let p = &l[((y / s) * w + x / s) * 4..][..4];
            let c = if p[3] > 0 { [p[0], p[1], p[2]] } else { bg };
            o[(y * w * s + x) * 4..][..3].copy_from_slice(&c);
        }
    }
    o
}
fn blit(dst: &mut [u8], dw: usize, src: &[u8], sw: usize, sh: usize, x0: usize, y0: usize) {
    for y in 0..sh {
        let d = ((y0 + y) * dw + x0) * 4;
        dst[d..d + sw * 4].copy_from_slice(&src[y * sw * 4..(y + 1) * sw * 4]);
    }
}

/// Runs one command; `args` excludes the program name.
pub fn run(args: Vec<String>) {
    if args.len() < 2 {
        eprintln!("usage: zpx still|sizes|clip|export|bench <asset.json> ...");
        std::process::exit(2);
    }
    if args[0] == "bench" {
        return bench(&args);
    }
    if args[0] == "soak" {
        return soak(&args);
    }
    let asset = load_asset(&std::fs::read_to_string(&args[1]).expect("cannot read the asset file")).unwrap_or_else(|e| {
        eprintln!("{e}");
        std::process::exit(1)
    });
    let out = PathBuf::from(arg(&args, "--out").unwrap_or("out".into()));
    // FX assets the clips place: `use` is a path from --fx-dir (default: the asset file's folder), with or
    // without the .zpa.json ending
    let fx_dir = arg(&args, "--fx-dir").map(PathBuf::from).unwrap_or_else(|| Path::new(&args[1]).parent().map(Path::to_path_buf).unwrap_or_default());
    let (lib, fx_errors) = crate::fx::load_lib(&asset, |u| ["", ".zpa.json", ".json"].iter().find_map(|e| std::fs::read_to_string(fx_dir.join(format!("{u}{e}"))).ok()));
    for e in fx_errors.iter().chain(&crate::fx::check(&asset, &lib)) {
        eprintln!("warning: {e}");
    }
    let bg = color::parse_hex(&arg(&args, "--bg").unwrap_or("#3a3f4b".into()));
    let fail = |e: String| -> ! {
        eprintln!("{e}");
        std::process::exit(1)
    };
    match args[0].as_str() {
        "still" => {
            let st = style_of(&asset, &args);
            let l = render_still(&asset, &st).unwrap_or_else(|e| fail(e));
            let s: usize = arg(&args, "--scale").map(|s| s.parse().unwrap()).unwrap_or(1);
            let ch = arg(&args, "--channel").unwrap_or("baked".into());
            let src = match ch.as_str() {
                "albedo" => &l.albedo,
                "normal" => &l.normal,
                "normal_geo" => &l.normal_geo,
                "emission" => &l.emission,
                "material" => &l.material,
                _ => &l.baked,
            };
            let img = if s > 1 { upscale(src, l.w, l.h, s, bg) } else { src.clone() };
            export::write_png(&out, l.w * s, l.h * s, &img, png::ColorType::Rgba, png::BitDepth::Eight, true).unwrap_or_else(|e| fail(e));
        }
        "sizes" => {
            // each size shown at the scale that makes it 256 px tall, plus angle variants on a second row
            let sizes = [16usize, 32, 64, 128, 256];
            let angles: Vec<f32> = arg(&args, "--angles").map(|a| a.split(',').map(|x| x.parse().unwrap()).collect()).unwrap_or(vec![f32::NAN]);
            let (w, h) = (sizes.len() * 264 + 8, angles.len() * 264 + 8);
            let mut img: Vec<u8> = (0..w * h).flat_map(|_| [bg[0], bg[1], bg[2], 255]).collect();
            for (ai, a) in angles.iter().enumerate() {
                for (i, r) in sizes.iter().enumerate() {
                    let mut st = style_of(&asset, &args);
                    st.res = *r as u32;
                    if !a.is_nan() {
                        st.angle = *a;
                    }
                    let l = render_still(&asset, &st).unwrap_or_else(|e| fail(e));
                    let up = upscale(&l.baked, l.w, l.h, 256 / r, bg);
                    blit(&mut img, w, &up, 256, 256, 8 + i * 264, 8 + ai * 264);
                }
            }
            export::write_png(&out, w, h, &img, png::ColorType::Rgba, png::BitDepth::Eight, true).unwrap_or_else(|e| fail(e));
        }
        "clip" => {
            let st = style_of(&asset, &args);
            let name = &args[2];
            let t0 = std::time::Instant::now();
            let c = crate::render_clip_fx(&asset, name, &st, &lib).unwrap_or_else(|e| fail(e));
            let ms = t0.elapsed().as_secs_f64() * 1000.0;
            let res = st.res as usize;
            std::fs::create_dir_all(&out).ok();
            // contact strip of every `step`-th frame for visual checks
            let step: usize = arg(&args, "--step").map(|s| s.parse().unwrap()).unwrap_or(((c.frames.len() + 11) / 12).max(1));
            let picks: Vec<usize> = (0..c.frames.len()).step_by(step).collect();
            let s = (256 / res).max(1).min(arg(&args, "--scale").map(|s| s.parse().unwrap()).unwrap_or(4));
            let cols = picks.len().min(8);
            let rows = picks.len().div_ceil(cols);
            let cell = res * s + 4;
            let mut img: Vec<u8> = (0..cols * cell * rows * cell).flat_map(|_| [bg[0], bg[1], bg[2], 255]).collect();
            for (k, &fi) in picks.iter().enumerate() {
                let up = upscale(&c.frames[fi].baked, res, res, s, bg);
                blit(&mut img, cols * cell, &up, res * s, res * s, (k % cols) * cell + 2, (k / cols) * cell + 2);
            }
            export::write_png(&out.join(format!("{name}_strip.png")), cols * cell, rows * cell, &img, png::ColorType::Rgba, png::BitDepth::Eight, true).unwrap_or_else(|e| fail(e));
            if let Some(gs) = arg(&args, "--gif") {
                let fr: Vec<&[u8]> = c.frames.iter().map(|l| l.baked.as_slice()).collect();
                export::write_gif(&out.join(format!("{name}.gif")), &fr, res, res, gs.parse().unwrap(), Some(bg)).unwrap_or_else(|e| fail(e));
            }
            println!("{name}: {} frames at {res}px in {ms:.1} ms ({:.2} ms/frame)", c.frames.len(), ms / c.frames.len() as f64);
        }
        "export" => {
            let st = style_of(&asset, &args);
            let base = arg(&args, "--name").unwrap_or(asset.name.clone());
            let gif_scale: usize = arg(&args, "--gif").map(|s| s.parse().unwrap()).unwrap_or((192 / st.res as usize).max(1));
            let t0 = std::time::Instant::now();
            let meta = preview::export_all(&asset, &lib, &st, &out, &base, None, args.iter().any(|a| a == "--frames"), gif_scale, Some(bg)).unwrap_or_else(|e| fail(e));
            println!("{base}: {} clips, {} frames at {}px → {} in {:.0} ms", meta["clips"].as_array().unwrap().len(), meta["frames"].as_array().unwrap().len(), st.res, out.display(), t0.elapsed().as_secs_f64() * 1000.0);
        }
        "relight" => {
            // one frame under: baked, neutral runtime light, warm low light from the right, cool light from the left,
            // two colored point lights, dim ambient with one point light
            use relight::{relight, Env, Light};
            let st = style_of(&asset, &args);
            let res = st.res as usize;
            let ctx = render::Ctx::new(&asset, &st).unwrap_or_else(|e| fail(e));
            let l = match arg(&args, "--clip") {
                Some(c) => {
                    let out = render_clip(&asset, &c, &st).unwrap_or_else(|e| fail(e));
                    let i: usize = arg(&args, "--frame").map(|s| s.parse().unwrap()).unwrap_or(0);
                    out.frames[i.min(out.frames.len() - 1)].clone()
                }
                None => render_still(&asset, &st).unwrap_or_else(|e| fail(e)),
            };
            let r = res as f32;
            let dir = |d: [f32; 3], c: [f32; 3], i: f32| Light { kind: 0, pos: [0.0; 3], dir: d, color: c, intensity: i, radius: 0.0, cone: 0.0 };
            let point = |p: [f32; 3], c: [f32; 3], i: f32, rad: f32| Light { kind: 1, pos: p, dir: [0.0; 3], color: c, intensity: i, radius: rad, cone: 0.0 };
            let setups: Vec<(Vec<Light>, Env)> = vec![
                (vec![dir(st.light, [1.0, 1.0, 1.0], 1.0)], Env::default()),
                (vec![dir([0.8, 0.15, 0.5], [1.0, 0.72, 0.42], 1.0)], Env { ambient: [0.62, 0.6, 0.85], ..Env::default() }),
                (vec![dir([-0.7, 0.5, 0.35], [0.55, 0.75, 1.0], 1.0)], Env { ambient: [0.5, 0.55, 0.8], ambient_level: 0.8, ..Env::default() }),
                (vec![point([r * 0.12, r * 0.35, r * 0.25], [1.0, 0.35, 0.2], 1.3, r * 1.1), point([r * 0.9, r * 0.6, r * 0.3], [0.25, 0.6, 1.0], 1.3, r * 1.1)], Env { ambient: [0.45, 0.4, 0.6], ambient_level: 0.6, tint: 0.5, ..Env::default() }),
                (vec![point([r * 0.5, r * 0.95, r * 0.35], [1.0, 0.8, 0.4], 1.2, r * 0.9)], Env { ambient: [0.3, 0.32, 0.5], ambient_level: 0.4, tint: 0.55, ..Env::default() }),
            ];
            let s = (256 / res).max(1);
            let cell = res * s + 8;
            let n = setups.len() + 1;
            let mut img: Vec<u8> = (0..n * cell * cell).flat_map(|_| [bg[0], bg[1], bg[2], 255]).collect();
            blit(&mut img, n * cell, &upscale(&l.baked, res, res, s, bg), res * s, res * s, 4, 4);
            for (k, (lights, env)) in setups.iter().enumerate() {
                let lit = relight(&l, &ctx.mats, lights, env);
                blit(&mut img, n * cell, &upscale(&lit, res, res, s, bg), res * s, res * s, (k + 1) * cell + 4, 4);
            }
            export::write_png(&out, n * cell, cell, &img, png::ColorType::Rgba, png::BitDepth::Eight, true).unwrap_or_else(|e| fail(e));
        }
        // Temporal figures of every clip under the given style variants. A flip is a pixel whose color goes
        // A, B, A over three consecutive frames; a change is any pixel that differs from the frame before.
        "flicker" => {
            let variants = [("stable + snap", serde_json::json!({})), ("stable off", serde_json::json!({ "stable": false })), ("snap off", serde_json::json!({ "snap": false })), ("both off", serde_json::json!({ "stable": false, "snap": false }))];
            let mut rows = Vec::new();
            for name in asset.clips.keys() {
                for (label, v) in &variants {
                    let mut st = style_of(&asset, &args);
                    st = spec::Style::layered(&asset, &{
                        let mut o = serde_json::to_value(&st).unwrap();
                        for (k, x) in v.as_object().unwrap() {
                            o[k] = x.clone();
                        }
                        o
                    });
                    let c = render_clip(&asset, name, &st).unwrap_or_else(|e| fail(e));
                    let f = &c.frames;
                    let n = st.res as usize * st.res as usize;
                    let px = |l: &render::Layers, i: usize| [l.baked[i * 4], l.baked[i * 4 + 1], l.baked[i * 4 + 2], l.baked[i * 4 + 3]];
                    let (mut flips, mut changes, mut solid) = (0usize, 0usize, 0usize);
                    let mut per_frame = Vec::new();
                    for k in 1..f.len() {
                        let before = flips;
                        for i in 0..n {
                            let (a, b) = (px(&f[k - 1], i), px(&f[k], i));
                            solid += (b[3] != 0) as usize;
                            changes += (a != b) as usize;
                            if k + 1 < f.len() && a != b && px(&f[k + 1], i) == a {
                                flips += 1;
                            }
                        }
                        per_frame.push(flips - before);
                    }
                    if args.iter().any(|a| a == "--frames") {
                        println!("  flips by frame: {}", per_frame.iter().enumerate().filter(|(_, v)| **v > 0).map(|(k, v)| format!("{}:{}", k + 1, v)).collect::<Vec<_>>().join(" "));
                    }
                    let per = |x: usize| x as f64 / (f.len().max(2) - 1) as f64;
                    println!("{:<10} {:<14} frames {:>3}  flips/frame {:>7.2}  changes/frame {:>8.2}  solid px/frame {:>7.1}", name, label, f.len(), per(flips), per(changes), per(solid));
                    rows.push(serde_json::json!({ "clip": name, "variant": label, "frames": f.len(), "flips_per_frame": per(flips), "changes_per_frame": per(changes), "solid_px": per(solid) }));
                }
            }
            if let Some(p) = arg(&args, "--json") {
                std::fs::write(p, serde_json::to_string_pretty(&rows).unwrap()).unwrap();
            }
        }
        "validate" | "turnaround" | "strip" => project_tool(&args, &out, bg),
        _ => {
            let _ = Path::new("");
            eprintln!("unknown command {}", args[0]);
            std::process::exit(2);
        }
    }
}

fn stats(v: &mut Vec<f64>) -> serde_json::Value {
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let n = v.len().max(1);
    let q = |p: f64| v[((n as f64 - 1.0) * p).round() as usize];
    let mean = v.iter().sum::<f64>() / n as f64;
    let over = v.iter().filter(|x| **x > 1000.0 / 60.0).count();
    serde_json::json!({ "n": n, "mean": mean, "p50": q(0.5), "p95": q(0.95), "p99": q(0.99), "max": v[n - 1], "min": v[0], "over_16_67ms": over })
}
fn peak_rss_mb() -> f64 {
    // `ps` reports the resident set of this process in KiB
    let out = std::process::Command::new("ps").args(["-o", "rss=", "-p", &std::process::id().to_string()]).output();
    out.ok().and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse::<f64>().ok()).map(|k| k / 1024.0).unwrap_or(0.0)
}

/// Long run: renders every clip of the given assets over and over for `--seconds` (default 60) at `--res`
/// (default 64) and reports frame time and resident memory per 10 s window.
fn soak(args: &[String]) {
    use std::time::Instant;
    let files: Vec<&String> = args[1..].iter().take_while(|a| !a.starts_with("--")).collect();
    let res: u32 = arg(args, "--res").map(|s| s.parse().unwrap()).unwrap_or(64);
    let secs: f64 = arg(args, "--seconds").map(|s| s.parse().unwrap()).unwrap_or(60.0);
    let assets: Vec<spec::Asset> = files.iter().map(|f| load_asset(&std::fs::read_to_string(f).expect("cannot read the asset file")).expect("asset")).collect();
    let mut jobs = Vec::new();
    for a in &assets {
        let st = spec::Style::layered(a, &serde_json::json!({ "res": res }));
        for c in a.clips.values() {
            jobs.push((render::Ctx::new(a, &st).unwrap(), a, anim::Player::new(a, c, res as f32).unwrap().bake()));
        }
    }
    let t0 = Instant::now();
    let (mut window, mut wstart, mut total, mut rows) = (Vec::new(), 0.0f64, 0usize, Vec::new());
    'outer: loop {
        for (ctx, a, frames) in &jobs {
            let mut stb = render::Stable::default();
            for f in frames {
                let t = Instant::now();
                std::hint::black_box(render::render(ctx, a, f, Some(&mut stb)));
                window.push(t.elapsed().as_secs_f64() * 1000.0);
                total += 1;
                let now = t0.elapsed().as_secs_f64();
                if now - wstart >= 10.0 || now >= secs {
                    let n = window.len();
                    let s = stats(&mut window);
                    let rss = peak_rss_mb();
                    println!("{:>5.0}-{:>4.0} s  frames {:>6}  mean {:>6.2}  p95 {:>6.2}  p99 {:>6.2}  max {:>7.2} ms  resident {:>6.1} MiB", wstart, now, n, s["mean"].as_f64().unwrap(), s["p95"].as_f64().unwrap(), s["p99"].as_f64().unwrap(), s["max"].as_f64().unwrap(), rss);
                    rows.push(serde_json::json!({ "from_s": wstart, "to_s": now, "frames": n, "render_ms": s, "resident_mb": rss }));
                    window.clear();
                    wstart = now;
                    if now >= secs {
                        break 'outer;
                    }
                }
            }
        }
    }
    println!("{total} frames in {:.1} s at {res}px", t0.elapsed().as_secs_f64());
    if let Some(p) = arg(args, "--json") {
        std::fs::write(p, serde_json::to_string_pretty(&rows).unwrap()).ok();
    }
}

/// Timing of the authoring renderer and of the CPU reference of the runtime lighting, per sprite height.
fn bench(args: &[String]) {
    use std::time::Instant;
    let files: Vec<&String> = args[1..].iter().take_while(|a| !a.starts_with("--")).collect();
    let sizes: Vec<u32> = arg(args, "--res").unwrap_or("16,32,64,128,256".into()).split(',').map(|x| x.parse().unwrap()).collect();
    let reps: usize = arg(args, "--reps").map(|s| s.parse().unwrap()).unwrap_or(3);
    let assets: Vec<spec::Asset> = files.iter().map(|f| load_asset(&std::fs::read_to_string(f).expect("cannot read the asset file")).expect("asset")).collect();
    let mut report = Vec::new();
    for a in &assets {
        for &res in &sizes {
            let st = spec::Style::layered(a, &serde_json::json!({ "res": res }));
            let ctx = render::Ctx::new(a, &st).expect("ctx");
            let prims = ctx.compile(a, &anim::rest_frame(a, res as f32).unwrap()).0.prims.len();
            for (cname, clip) in &a.clips {
                let player = anim::Player::new(a, clip, res as f32).expect("clip");
                let t = Instant::now();
                let frames = player.bake();
                let bake_ms = t.elapsed().as_secs_f64() * 1000.0;
                let mut times = Vec::new();
                let mut filled = 0usize;
                let mut last = None;
                for _ in 0..reps {
                    let mut stb = render::Stable::default();
                    for f in &frames {
                        let t = Instant::now();
                        let l = render::render(&ctx, a, f, Some(&mut stb));
                        times.push(t.elapsed().as_secs_f64() * 1000.0);
                        filled = l.index.iter().filter(|x| **x != 255).count();
                        last = Some(l);
                    }
                }
                // runtime lighting on the CPU reference: 1, 4 and 8 lights
                let l = last.unwrap();
                let mut rl = serde_json::Map::new();
                for nl in [1usize, 4, 8] {
                    let lights: Vec<relight::Light> = (0..nl).map(|i| relight::Light { kind: 1, pos: [res as f32 * (0.1 + 0.1 * i as f32), res as f32 * 0.3, res as f32 * 0.3], dir: [0.0; 3], color: [1.0, 0.8, 0.6], intensity: 1.0, radius: res as f32 * 1.5, cone: 0.0 }).collect();
                    let mut tv = Vec::new();
                    for _ in 0..30 {
                        let t = Instant::now();
                        std::hint::black_box(relight::relight(&l, &ctx.mats, &lights, &relight::Env::default()));
                        tv.push(t.elapsed().as_secs_f64() * 1000.0);
                    }
                    rl.insert(format!("lights_{nl}"), stats(&mut tv));
                }
                let s = stats(&mut times);
                println!("{:<12} {:<10} {:>4}px  frames {:>4}  prims {:>3}  filled {:>6}  bake {:>6.2} ms  render mean {:>6.2}  p50 {:>6.2}  p95 {:>6.2}  p99 {:>6.2}  max {:>6.2} ms  over16.67 {}", a.name, cname, res, frames.len(), prims, filled, bake_ms, s["mean"].as_f64().unwrap(), s["p50"].as_f64().unwrap(), s["p95"].as_f64().unwrap(), s["p99"].as_f64().unwrap(), s["max"].as_f64().unwrap(), s["over_16_67ms"]);
                report.push(serde_json::json!({ "asset": a.name, "clip": cname, "res": res, "frames": frames.len(), "prims": prims, "filled_px": filled, "anim_bake_ms": bake_ms, "render_ms": s, "relight_cpu_ms": rl }));
            }
        }
    }
    // several objects per tick: one frame of every asset's first clip rendered back to back
    if assets.len() > 1 {
        for &res in &sizes {
            let sets: Vec<(render::Ctx, &spec::Asset, Vec<anim::Frame>)> = assets
                .iter()
                .filter(|a| !a.clips.is_empty())
                .map(|a| {
                    let st = spec::Style::layered(a, &serde_json::json!({ "res": res }));
                    let frames = anim::Player::new(a, a.clips.values().next().unwrap(), res as f32).unwrap().bake();
                    (render::Ctx::new(a, &st).unwrap(), a, frames)
                })
                .collect();
            let mut times = Vec::new();
            for tick in 0..120 {
                let t = Instant::now();
                for (ctx, a, frames) in &sets {
                    std::hint::black_box(render::render(ctx, a, &frames[tick % frames.len()], None));
                }
                times.push(t.elapsed().as_secs_f64() * 1000.0);
            }
            let s = stats(&mut times);
            println!("all {} objects per tick at {res}px: mean {:.2}  p95 {:.2}  max {:.2} ms", sets.len(), s["mean"].as_f64().unwrap(), s["p95"].as_f64().unwrap(), s["max"].as_f64().unwrap());
            report.push(serde_json::json!({ "multi_objects": sets.len(), "res": res, "tick_ms": s }));
        }
    }
    let rss = peak_rss_mb();
    println!("resident memory at the end: {rss:.1} MiB; threads: {}", rayon::current_num_threads());
    report.push(serde_json::json!({ "resident_mb": rss, "threads": rayon::current_num_threads() }));
    if let Some(p) = arg(args, "--json") {
        std::fs::write(p, serde_json::to_string_pretty(&report).unwrap()).ok();
    }
}

/// Tools the agent runs on its work file with the project's sheet settings (see the header).
fn project_tool(args: &[String], out: &Path, bg: [u8; 3]) {
    let die = |e: String| -> ! {
        eprintln!("{e}");
        std::process::exit(1)
    };
    let doc: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&args[1]).unwrap_or_else(|e| die(format!("{}: {e}", args[1])))).unwrap_or_else(|e| die(format!("{}: not JSON: {e}", args[1])));
    let job: serde_json::Value = match arg(args, "--job") {
        Some(p) => serde_json::from_str(&std::fs::read_to_string(&p).unwrap_or_else(|e| die(format!("{p}: {e}")))).unwrap_or_else(|e| die(format!("{p}: not JSON: {e}"))),
        None => serde_json::json!({}),
    };
    let s = project::settings_of_contract(&job);
    if args[0] == "validate" {
        let mut need: Vec<String> = arg(args, "--need").map(|n| n.split(',').filter(|x| !x.is_empty()).map(String::from).collect()).unwrap_or_default();
        if let Some(c) = job["task"].as_str().and_then(|t| t.strip_prefix("clip:")) {
            need.push(c.to_string());
        }
        let mut found = project::check_file(&doc, &s, &need);
        // in a task (a job with a task), what the task began with is --base (nothing for a new model)
        let base_doc = arg(args, "--base").and_then(|p| std::fs::read_to_string(p).ok()).and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok());
        if job.get("task").is_some() {
            let fx = project::new_fx(base_doc.as_ref(), &doc);
            found.splice(0..0, fx);
        }
        // --base: the asset as it was when the task began. What changed since must be inside the task's scope
        if let Some(base) = base_doc {
            let scope: Vec<String> = job["scope"]["may_change"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_else(|| vec!["*".into()]);
            let changed = project::changed_sections(Some(&base), Some(&doc));
            let outside: Vec<&str> = changed.iter().filter(|c| !project::in_scope(&scope, c)).map(|c| c.as_str()).collect();
            if !outside.is_empty() {
                found.insert(0, diagnose::Diag::error("job.scope", "", format!("this task may change only {}; it also changed {}. Put those parts back as they were.", scope.join(", "), outside.join(", "))));
            }
            if job["task"] == "fix" && changed.is_empty() {
                found.insert(0, diagnose::Diag::error("job.nochange", "", "the asset was not changed".into()));
            }
        }
        let errors = found.iter().filter(|d| d.is_error()).count();
        for d in &found {
            println!("{}: [{}] {}", d.level, d.code, d.message);
        }
        if let Ok(a) = project::structure(&doc) {
            println!("asset {}: {} bones, {} shapes, {} materials; clips: {}", a.name, a.bones.len(), a.shapes.len(), a.materials.len(), if a.clips.is_empty() { "none".to_string() } else { doc["clips"].as_object().map(|m| m.iter().map(|(n, c)| format!("{n} ({:.2} s, {})", project::clip_seconds(c), if project::clip_loops(c) { "loop" } else { "once" })).collect::<Vec<_>>().join(", ")).unwrap_or_default() });
        }
        println!("{}", if found.is_empty() { "No findings".to_string() } else { format!("{errors} error(s), {} warning(s)", found.len() - errors) });
        std::process::exit(if errors > 0 { 1 } else { 0 });
    }
    let asset = project::structure(&doc).unwrap_or_else(|e| die(e.iter().map(|d| d.message.clone()).collect::<Vec<_>>().join("\n")));
    let res = s.height as usize;
    let zoom = (192 / res).clamp(1, 8);
    let cell = res * zoom + 4;
    let board = |rows: &[Vec<render::Layers>]| -> (usize, usize, Vec<u8>) {
        let cols = rows.iter().map(|r| r.len()).max().unwrap_or(1);
        let (w, h) = (cols * cell, rows.len() * cell);
        let mut img: Vec<u8> = (0..w * h).flat_map(|_| [bg[0], bg[1], bg[2], 255]).collect();
        for (y, r) in rows.iter().enumerate() {
            for (x, l) in r.iter().enumerate() {
                // the frame is drawn on a lighter field so its edge (where the sprite is cut) can be seen
                let up = upscale(&l.baked, res, res, zoom, [bg[0].saturating_add(26), bg[1].saturating_add(26), bg[2].saturating_add(26)]);
                blit(&mut img, w, &up, res * zoom, res * zoom, x * cell + 2, y * cell + 2);
            }
        }
        (w, h, img)
    };
    let save = |(w, h, img): (usize, usize, Vec<u8>)| export::write_png(out, w, h, &img, png::ColorType::Rgba, png::BitDepth::Eight, true).unwrap_or_else(|e| die(e));
    if args[0] == "turnaround" {
        let mut row: Vec<render::Layers> = s.angles.iter().map(|&a| render_still(&asset, &spec::Style::layered(&asset, &s.style_for(a))).unwrap_or_else(|e| die(e))).collect();
        row.push(render_still(&asset, &spec::Style::layered(&asset, &s.side_style())).unwrap_or_else(|e| die(e)));
        let per = row.len().min(9);
        let rows: Vec<Vec<render::Layers>> = row.chunks(per).map(|c| c.to_vec()).collect();
        save(board(&rows));
        println!("{}: rest pose at {res} px, zoomed {zoom}x, view angle {}°. In order: directions {} (0 = facing the camera, 90 = facing screen left), then a side view at view angle 0° (ground check). The lighter square is the frame; anything outside it is cut off.", out.display(), s.elev, s.angles.iter().map(|a| format!("{a}°")).collect::<Vec<_>>().join(", "));
    } else {
        let name = args.get(2).filter(|n| !n.starts_with("--")).unwrap_or_else(|| die("usage: strip <asset.json> <clip> --job job.json --out file.png".into()));
        let fps = s.clips.iter().find(|c| &c.id == name).map(|c| c.out_fps()).unwrap_or(project::DEFAULT_FPS);
        let mut rows: Vec<Vec<render::Layers>> = s.angles.iter().map(|&a| sheet::clip_frames(&asset, name, &spec::Style::layered(&asset, &s.style_for(a)), fps).unwrap_or_else(|e| die(e))).collect();
        rows.push(sheet::clip_frames(&asset, name, &spec::Style::layered(&asset, &s.side_style()), fps).unwrap_or_else(|e| die(e)));
        let n = rows[0].len();
        save(board(&rows));
        println!("{}: clip {name}, {n} frames at {fps} fps ({:.2} s per pass, {}), {res} px, zoomed {zoom}x. Rows: directions {}, then a side view at view angle 0° (ground check). Columns: frames in order.", out.display(), n as f32 / fps as f32, if asset.clips[name].looped { "loop" } else { "plays once" }, s.angles.iter().map(|a| format!("{a}°")).collect::<Vec<_>>().join(", "));
    }
}
