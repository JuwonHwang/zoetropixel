# ZoetroPixel

Describe a character, and a coding agent turns it into a voxel model, then into pixel-art sprite sheets for every direction and animation. You review the result and fix it by talking, in a desktop app.

ZoetroPixel (zpx for short) is named after the zoetrope, the 19th-century toy that animates frames by spinning them. zpx works the same way: it builds one body and spins it to draw every direction, frame by frame.

## Why a voxel model in the middle

Image generators draw each direction and frame separately, so an 8-direction sheet drifts: proportions, colors, and details change from view to view. zpx draws one concept image, has the agent build a **voxel model as code** (`model.mjs`: parts, pivots, poses), and renders every direction and frame from that same model with an orthographic camera. Every sprite comes from the same body.

Because the model is code, feedback such as "make the arms longer" or "add a spin attack" edits the model instead of redrawing pictures. You can re-render at another height, frame count, FPS, camera angle, or renderer without touching the model.

## How it works

1. **Setup.** Describe what you want. The agent asks for a palette, a camera angle (side view, quarter view, top-down, or any angle from -90° to 90°), and a sprite height in pixels.
2. **Candidates.** The agent writes four image prompts, the image engine draws them in parallel, and the agent recommends one. Pick one, or say what to change.
3. **Voxel model.** The agent writes a layer list, then `model.mjs`, and checks its own previews. In the 3D view you can orbit the model, choose which directions to export, change the height, and mark voxels you want fixed.
4. **Animation.** Pick animations (idle, walk, run, attack, hit, down, or new ones you describe). The agent adds poses with `k.anim`, and the app renders a direction × animation sheet as a new version.
5. **Export.** Export to a game folder.

## Features

- **Camera presets.** Side view (2 directions, optionally turned 15° or 30° toward the viewer), quarter view (30°, 8 directions), top-down (90°, 4 directions), or a custom angle with any directions.
- **Pixel-art renderers.** Multisampling, thin-part preservation, shading bands, crevice darkening, outlines, part-boundary lines, and more. Three shading modes: none (flat palette colors), baked (pick a light direction on a 5×5 grid), or live (flat colors plus a normal map, so your engine lights the sprite).
- **Palettes.** Built-in palettes, your own library, editing in place, import from `.gpl`/`.hex` or from an image (median cut), and export to `.gpl`/`.hex`. You can also describe a palette in words ("dark forest, 12 colors"), and the agent makes it. The chosen palette is copied into the project file.
- **Marks.** Click a candidate image, a voxel, or a sprite frame to point at "here" in your feedback.
- **Versions.** Every render is a version that you can compare with the previous one or roll back to.
- **Export formats.** PNG sheet + JSON (frame rects, durations, tags), `.pix` (a plain-text pixel format), and GIF (4× preview). Albedo and normal maps are exported for live lighting. Frames are tagged `<animation>_<direction>`.
- **MCP server.** External agents can drive the app from the user's seat. They use the same chat and panel actions as you do.
- **Languages.** English and Korean UI (Settings menu). The in-app agent replies in the language you write in.

## Install

First install an agent CLI and log in (see [Requirements](#requirements)). Then download the installer for your system from the [Releases](https://github.com/JuwonHwang/zoetropixel/releases) page. The builds are not signed by a registered developer, so your system warns the first time you open them.

### Windows

1. Download `ZoetroPixel_<version>_x64-setup.exe` and run it. If SmartScreen says it protected your PC, choose **More info → Run anyway**.
2. It installs for the current user only (no admin rights needed) into `%LOCALAPPDATA%\ZoetroPixel`, adds a Start menu shortcut, and opens `.zpx` files on double-click.
3. Start **ZoetroPixel** from the Start menu.

To update, run the newer installer over the old one. To uninstall, use **Settings → Apps → Installed apps → ZoetroPixel**.

### macOS (11 or later)

1. Download `ZoetroPixel_<version>_aarch64.dmg` (Apple silicon) or `_x64.dmg` (Intel), open it, and drag **ZoetroPixel** to **Applications**.
2. Open it from Applications. macOS refuses the first time because the developer is not verified. Go to **System Settings → Privacy & Security**, scroll to the message about ZoetroPixel, and choose **Open Anyway**. Alternatively, run `xattr -dr com.apple.quarantine /Applications/ZoetroPixel.app` in Terminal once.
3. Allow access to the Documents folder when asked: projects are saved there.

The app finds `claude` and `codex` through your login shell's `PATH` (as Terminal does), so CLIs installed with Homebrew, npm, or the Claude installer work when the app is opened from Finder or the Dock.

To update, replace the app in Applications. To uninstall, move it to the Trash.

### What stays on your computer

Updating or uninstalling never touches your projects in `Documents/ZoetroPixel`. The app also keeps:

| | Windows | macOS |
|---|---|---|
| Work folders, crash-recovery copies, window position | `%APPDATA%\io.github.juwonhwang.zoetropixel` | `~/Library/Application Support/io.github.juwonhwang.zoetropixel` |
| Logs (**Help → Open log folder**) | `%LOCALAPPDATA%\io.github.juwonhwang.zoetropixel\logs` | `~/Library/Logs/io.github.juwonhwang.zoetropixel` |

Work folders that no project uses are deleted after 30 days. If the app ends without quitting (a crash or power loss), unsaved files are offered for recovery on the next start; they are copied every 30 seconds while they have unsaved changes. Only one copy of the app runs at a time: opening a `.zpx` file while it is running opens it in the existing window.

## Requirements

- An agent CLI, installed and logged in:
  - [Claude Code](https://docs.claude.com/en/docs/claude-code) (`claude`), or
  - [Codex CLI](https://github.com/openai/codex) (`codex`)
- Image engine: Codex, using its image generation tool. A local (Stable Diffusion) engine is planned but not implemented yet.
- Windows 10/11 (WebView2 is built in; the installer adds it if it is missing) or macOS 11 or later.

zpx runs the agent CLI you already use, with your own login. It doesn't need an API key of its own.

## Development

Build tools: Node.js LTS and Rust (rustup). On Windows, also Visual Studio Build Tools (C++). On macOS, Xcode Command Line Tools (`xcode-select --install`). See the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```bash
npm install
npm run app      # dev window (Vite dev server + Tauri), runs as "ZoetroPixel Dev"
npm run bundle   # installer for the current OS (see below)
npm test         # exporter, palette, and voxel tests
```

`npm run bundle` builds for the system it runs on, into `src-tauri/target/release/bundle/`: `nsis/*.exe` on Windows, `dmg/*.dmg` and `macos/ZoetroPixel.app` on macOS. A Mac builds for its own chip; for the other one, `rustup target add x86_64-apple-darwin` (or `aarch64-apple-darwin`) and run `npm run bundle -- --target <that target>`. The macOS app is ad-hoc signed (`signingIdentity: "-"` in `src-tauri/tauri.macos.conf.json`), which Apple silicon needs to run it at all.

The dev window and the installed app keep separate data (folders above, settings, recent files, palettes), so you can run both at once without one touching the other's files:

| | Installed app | Dev window (`npm run app`) |
|---|---|---|
| App identifier | `io.github.juwonhwang.zoetropixel` | `io.github.juwonhwang.zoetropixel.dev` |
| Default project folder | `Documents/ZoetroPixel` | `Documents/ZoetroPixel Dev` |

The dev identity comes from `src-tauri/tauri.dev.conf.json`, which `npm run app` passes to `tauri dev`. Both serve MCP from port 7319 upward, so whichever starts second takes the next free port; check the **MCP** button for the actual URL.

Project files carry a format version (`FORMAT_VERSION` in `src/app/files.js`). When the saved shape changes, bump it and add a step to `migrate()`; the app refuses files from a newer version instead of dropping what it doesn't understand.

## Choosing the agent and image engine

The status bar sets the app-wide defaults. To override them for one file, expand the row under a tool panel in the chat. You can't switch while a job is running.

Each project file gets its own work folder in the app data directory, under `work/<id>/`. It contains:

- `AGENT.md`: instructions for the agent
- `tools/studio.mjs`: `check` and `preview [animation]`
- `tools/voxel.js`: model API and renderer
- `job.json`: brief, palette, camera, height, directions, animations, and user feedback
- `prompts.json`, `cands/`, `concept.png`, `pick.json`, `layers.md`, `model.mjs`

The instructions and tools are rewritten each time the agent starts, and the candidate and reference images are restored from the project file if they are missing. On startup the app deletes work folders that no open, recent, or project-folder file uses and that have not been touched for 30 days. The agent session is stored in the project, so later steps continue the same conversation.

## Connecting an external agent (MCP)

On startup the app serves MCP (Streamable HTTP) at `http://127.0.0.1:7319/mcp`, or the next free port up to 7328. It accepts local connections only and rejects requests from web pages on other origins. The **MCP** button in the status bar copies the URL, the Claude Code command, and the Codex config.

```bash
claude mcp add --transport http zoetropixel http://127.0.0.1:7319/mcp
```

```toml
[mcp_servers.zoetropixel]
url = "http://127.0.0.1:7319/mcp"
```

Tools: `look`, `act`, `say`, `mark`, `see`, `wait`, `docs`, `stop`, `window`. `window` returns a screenshot of the app window (macOS only for now) with the size and position of the main layout regions. An action that isn't possible in the current step is rejected with the reason.

## Project files (`.zpx`)

A `.zpx` file is a single JSON document with these fields:

- `format: "zoetropixel"`, `version`, `savedAt`
- `doc`: brief, palette, camera, height, directions, animations, candidates, concept, model source, versions, and chat
- `assets`: the images the document uses, stored as PNG data URLs with sheet metadata

The default folder is `Documents/ZoetroPixel`. Saving writes a temporary file next to the target and then swaps it in.

## Credits

The built-in palettes are by their authors:

- PICO-8: Lexaloffle Games
- Sweetie 16: GrafxKid
- DawnBringer 16: DawnBringer

## License

[MIT](LICENSE)
