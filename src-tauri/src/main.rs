#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
fn main() {
    // `<app> --zpx <command> ...` runs the engine's command line instead of opening the window
    // (the agent's tools render previews with the same engine as the app)
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(|a| a == "--zpx").unwrap_or(false) {
        zpx_engine::cli::run(args[2..].to_vec());
        return;
    }
    zoetropixel_lib::run()
}
