// zpx: command line for the engine.
//   zpx still  <asset.json> --out file.png [--res 64] [--style '{"angle":30}'] [--scale 4] [--bg #rrggbb]
//   zpx sizes  <asset.json> --out file.png          rest pose at 16, 32, 64, 128, 256 on one image
//   zpx clip   <asset.json> <clip> --out dir [--res 64] [--style json] [--gif scale]
//   zpx export <asset.json> --out dir [--res 64] [--style json]      every clip, all channels, meta
use std::path::{Path, PathBuf};
use zpx_engine::*;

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

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.len() < 2 {
        eprintln!("usage: zpx still|sizes|clip|export|bench <asset.json> ...");
        std::process::exit(2);
    }
    let asset = load_asset(&std::fs::read_to_string(&args[1]).expect("cannot read the asset file")).unwrap_or_else(|e| {
        eprintln!("{e}");
        std::process::exit(1)
    });
    let out = PathBuf::from(arg(&args, "--out").unwrap_or("out".into()));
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
            let angles: Vec<f32> = arg(&args, "--angles").map(|a| a.split(',').map(|x| x.parse().unwrap()).collect()).unwrap_or(vec![0.0]);
            let (w, h) = (sizes.len() * 264 + 8, angles.len() * 264 + 8);
            let mut img: Vec<u8> = (0..w * h).flat_map(|_| [bg[0], bg[1], bg[2], 255]).collect();
            for (ai, a) in angles.iter().enumerate() {
                for (i, r) in sizes.iter().enumerate() {
                    let mut st = style_of(&asset, &args);
                    st.res = *r as u32;
                    st.angle = *a;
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
            let c = render_clip(&asset, name, &st).unwrap_or_else(|e| fail(e));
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
            let res = st.res as usize;
            let ctx = render::Ctx::new(&asset, &st).unwrap_or_else(|e| fail(e));
            let mut frames = Vec::new();
            let mut metas = Vec::new();
            let base = arg(&args, "--name").unwrap_or(asset.name.clone());
            let gif_scale: usize = arg(&args, "--gif").map(|s| s.parse().unwrap()).unwrap_or((192 / res).max(1));
            for name in asset.clips.keys() {
                let c = render_clip(&asset, name, &st).unwrap_or_else(|e| fail(e));
                let fr: Vec<&[u8]> = c.frames.iter().map(|l| l.baked.as_slice()).collect();
                std::fs::create_dir_all(&out).ok();
                export::write_gif(&out.join(format!("{base}_{name}.gif")), &fr, res, res, gif_scale, Some(bg)).unwrap_or_else(|e| fail(e));
                if args.iter().any(|a| a == "--frames") {
                    for (i, l) in c.frames.iter().enumerate() {
                        export::write_png(&out.join("frames").join(format!("{base}_{name}_{i:03}.png")), res, res, &l.baked, png::ColorType::Rgba, png::BitDepth::Eight, true).unwrap_or_else(|e| fail(e));
                    }
                }
                metas.push(export::ClipMeta { name: name.clone(), from: frames.len(), count: c.frames.len(), looped: asset.clips[name].looped, durations_ms: vec![1000.0 / 60.0; c.frames.len()] });
                frames.extend(c.frames);
            }
            export::write_set(&out, &base, &asset, &ctx, &frames, &metas).unwrap_or_else(|e| fail(e));
            std::fs::write(out.join(format!("{base}.asset.json")), serde_json::to_string_pretty(&asset).unwrap()).ok();
            println!("{base}: {} clips, {} frames at {res}px → {}", metas.len(), frames.len(), out.display());
        }
        _ => {
            let _ = Path::new("");
            eprintln!("unknown command {}", args[0]);
            std::process::exit(2);
        }
    }
}
