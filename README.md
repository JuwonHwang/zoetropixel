<div align="center">

# 🎞️ ZoetroPixel

### Describe a character. Get a sprite sheet for every direction and animation.

**A coding agent builds a real 3D model from your words, then a pixel-art engine spins it into sprite sheets with no drift between frames.**

[![Release](https://img.shields.io/github/v/release/JuwonHwang/zoetropixel?style=for-the-badge&color=6c5ce7)](https://github.com/JuwonHwang/zoetropixel/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-00b894?style=for-the-badge)](LICENSE)
![Platforms](https://img.shields.io/badge/Windows%20%C2%B7%20macOS-0984e3?style=for-the-badge)
![Rust](https://img.shields.io/badge/engine-Rust-dea584?style=for-the-badge&logo=rust&logoColor=white)
![Tauri](https://img.shields.io/badge/Tauri%202-24c8db?style=for-the-badge&logo=tauri&logoColor=white)
![MCP](https://img.shields.io/badge/MCP-server-black?style=for-the-badge)

<table>
<tr><td align="center"><img src="docs/engine/gallery/gif/swordsman_attack.gif" width="128" alt="swordsman · attack"><br><sub><b>swordsman · attack</b></sub></td><td align="center"><img src="docs/engine/gallery/gif/wyvern_flap.gif" width="128" alt="wyvern · flap"><br><sub><b>wyvern · flap</b></sub></td><td align="center"><img src="docs/engine/gallery/gif/mech_fire.gif" width="128" alt="mech · fire"><br><sub><b>mech · fire</b></sub></td><td align="center"><img src="docs/engine/gallery/gif/slime_jump.gif" width="128" alt="slime · jump"><br><sub><b>slime · jump</b></sub></td></tr>
<tr><td align="center"><img src="docs/engine/gallery/gif/beast_gallop.gif" width="128" alt="beast · gallop"><br><sub><b>beast · gallop</b></sub></td><td align="center"><img src="docs/engine/gallery/gif/crustacean_attack.gif" width="128" alt="crustacean · attack"><br><sub><b>crustacean · attack</b></sub></td><td align="center"><img src="docs/engine/gallery/gif/wisp_cast.gif" width="128" alt="wisp · cast"><br><sub><b>wisp · cast</b></sub></td><td align="center"><img src="docs/engine/gallery/gif/thornbloom_whip.gif" width="128" alt="thornbloom · whip"><br><sub><b>thornbloom · whip</b></sub></td></tr>
</table>

<sub>Every frame above was rendered by the zpx engine straight from a `.zpa.json` model, with no hand edits or AI touch-ups.</sub>

[**⬇️ Download**](https://github.com/JuwonHwang/zoetropixel/releases) · [**Quick start**](#-quick-start) · [**How it works**](#-how-it-works) · [**Engine**](#-the-engine) · [**MCP**](#-connecting-an-external-agent-mcp)

</div>

---

## ✨ Why ZoetroPixel

Image generators draw each direction and frame separately, so an 8-direction sheet **drifts**: proportions, colors and details change from view to view.

ZoetroPixel (**zpx** for short) works differently. It's named after the **zoetrope**, the 19th-century toy that animates frames by spinning them, and it does the same thing: it builds **one body** and spins it to draw every direction, frame by frame.

| 🧠 &nbsp;Your agent does the modeling | 🧊 &nbsp;One 3D body, every sprite | 🗣️ &nbsp;Fix it by talking |
|---|---|---|
| Claude Code or Codex writes the model as a document (`asset.zpa.json`) with bones, shapes, materials and keyframed clips, and checks its own previews. | An orthographic camera renders every direction and frame from the same model, so no frame drifts from the others. | "Make the arms longer" or "add a spin attack" edits the model, not the pictures. Re-render at any height, frame count, FPS or camera angle. |

<div align="center">
<img src="docs/engine/gallery/app_studio_animation.png" width="860" alt="ZoetroPixel engine studio, animation stage">
<br><sub>The engine studio: channels, a 60 fps timeline, and the asset's clips, all editable by hand or by the agent.</sub>
</div>

## 🚀 Quick start

1. **Install an agent CLI** you already use and log in: [Claude Code](https://docs.claude.com/en/docs/claude-code) or [Codex CLI](https://github.com/openai/codex). No extra API key is needed.
2. **[Download ZoetroPixel](https://github.com/JuwonHwang/zoetropixel/releases)** for Windows or macOS (see [Install](#-install) for the first-launch warning).
3. **File → Open project folder** (a folder in your game's repo), then **File → New asset…**
4. Type *"a wandering samurai with a straw hat and a curved blade"*, press **Make a plan**, pick a candidate, and press **Start**.
5. Review the model, add animations, and **Export** PNG + JSON, Godot 4 `SpriteFrames`, `.pix` or GIF to your game.

## 🔄 How it works

```mermaid
flowchart LR
    A["💬 Prompt<br/>+ reference images"] --> B["📋 Plan<br/>palette · angle · height<br/>directions · motions"]
    B --> C["🎨 4 candidates<br/>(or your own image)"]
    C --> D["🧊 3D model<br/>asset.zpa.json"]
    D --> E["🏃 Animation clips"]
    E --> F["🖼️ Sprite sheet<br/>direction × animation"]
    F --> G["📦 Export"]
    F -. "“make the arms longer”" .-> D
```

### The steps

A project is a folder inside your game's repository (File → Open project folder). Every asset is a folder in it, and the app writes each change to that folder by itself: there is no Save and no project file to keep track of.

The window has one layout. On the left, the project's assets as a tree. The first tab is the project overview: a card per asset with its current sheet. Each open asset is a tab with four stages: **Request** (prompt, references, candidate images), **Model** and **Animation** (the engine studio on the asset's model), and **Sheet** (the rendered versions). The request bar under the stage sends words to the agent about what the stage shows; the right panel holds the stage's settings and the history.

A new asset (File → New asset…) gets a name and a folder in the project, and starts from a request to the agent, a blank model built by hand in the studio, or one of the example models.

1. **Prompt.** Type what you want in the request stage's prompt. You can add reference images to it: drop them on the prompt, paste them, or press its + button.
2. **Plan.** "Make a plan" sends the prompt and the reference images to the agent, which fills in the palette, view angle, sprite height, directions and motions. Each value shows where it came from: ✦ the plan, ✎ changed by you. A planned value that you change stays fixed when you plan again.
3. **Candidates.** The agent writes four image prompts, the image engine draws them in parallel, and the agent recommends one. Instead of drawing candidates, you can use your own image: press "My image", drop an image on the request stage, or paste it. Pick a candidate and press "Start" (⌘↵). From there the 3D model, the motion poses and the first sprite sheet are made in one job. If you skipped the plan, the job makes one first. Stopping after the 3D model keeps the model.
4. **3D model.** The agent writes the asset (`asset.zpa.json`) and checks its own previews; the app checks the result and refuses a broken one. The model stage is the engine studio on that asset, where you can change it by hand; each change goes back to the asset and is written to its folder.
5. **Animation.** Pick animations (idle, walk, run, attack, hit, down, or new ones you describe) and the directions to export. The agent adds one clip per animation, and the engine renders a direction × animation sheet as a new version. Clips stay in place: the game moves the sprite.
6. **Export.** Export to a game folder.

While a job runs, the stage tabs follow it (Alt+1–4 on Windows, ⌥1–4 on macOS, switch stages, also inside the studio).

## 🧬 Character modeling

After choosing a concept, **Generate model views (one extra image)** asks the image engine for a front, side, back and detail sheet. This option is off by default. The sheet is saved alongside the references and reused for edits to that design. The original concept takes precedence when the views disagree. In MCP, pass `makeGuide: true` with the candidate number to `cands.choose`.

The [authoring guide](docs/engine/authoring.md#faces-and-body-profiles) shows how to build a bending torso, shape elliptical profiles and draw face details at sprite scale. The studio's small-size rules edit individual mask pixels. Model findings flag hidden or overlapping frontal masks, single-dot eyes on a wider face and abrupt torso gaps. Animation findings flag isolated mask dropouts. These are review prompts. Check all directions at the intended size.

## 🛠️ Features

- 📐 **View angle and directions.** The view presets set only the angle: side view (0°), quarter view (30°), top-down (90°), or a custom angle from -90° to 90°. Directions are a separate setting in the 2D animation stage, so any view can export 1, 2, 4, 8, 16 or any other number of directions. New files start with 8. With the side view, the "left/right pair" buttons set the two side directions, turned 0°, 15° or 30° toward the viewer.
- 🌗 **Sheet channels.** Every version has the shaded sheet, the unshaded color (albedo) and the normal map, so a game engine can light the sprite itself.
- 🎨 **Palettes.** Built-in palettes, your own library, editing in place, import from `.gpl`/`.hex` or from an image (median cut), and export to `.gpl`/`.hex`. You can also describe a palette in words ("dark forest, 12 colors"), and the agent makes it. The chosen palette is copied into the project file.
- 📍 **Marks.** Click a candidate image or a sprite frame to point at "here" in your feedback.
- 🕰️ **Versions.** Every render is a version that you can compare with the previous one or roll back to.
- 📦 **Export formats.** PNG sheet + JSON (frame rects, durations, tags), `.pix` (a plain-text pixel format), GIF (4× preview), and **Godot 4** (PNG + `SpriteFrames` `.tres`, snake_case names). Albedo and normal maps are exported for live lighting. Frames are tagged `<animation>_<direction>`.
- 🔌 **MCP server.** External agents can drive the app from the user's seat. They use the same chat and panel actions as you do.
- 🌐 **Languages.** English and Korean UI (Settings menu). The in-app agent replies in the language you write in.

## ⚙️ The engine

The model and animation stages are the engine studio, built on `engine/`, a modeling, animation and rendering engine
written in Rust for this app (crate `zpx_engine`, no general-purpose 3D engine underneath). An asset is a
document (`*.zpa.json`) of bones, implicit-surface shapes, materials and animation clips. The engine renders it
directly at the sprite's pixel size (16 to 256 px) and writes every channel from the same 3D source: baked,
albedo, normal, geometric normal, depth, AO, emission, material, motion, packed data and the ramp lookup.

- **Studio**: model / material / animation parameters, 60 fps timeline, camera direction,
  elevation and projection, size, outline, palette, tones, light, a view per channel, and a live-light view that
  relights the sprite in WebGL from the 2D textures only. The example models in `assets/` are what a new asset can start from.
- **Command line**: `engine/target/release/zpx still|sizes|clip|export|relight|flicker|bench <asset.zpa.json>`
  (`cargo build --release` in `engine/`). The app binary runs the same commands with `--zpx` as its first argument.
- **Authoring**: assets are written with `src/engine/kit.mjs` (`assets/src/*.mjs` → `node assets/build.mjs`).
  Guide: [docs/engine/authoring.md](docs/engine/authoring.md).
- **In a game**: [docs/engine/runtime.md](docs/engine/runtime.md) describes the exported files, the reference
  shader (`runtime/relight.frag`) and the test scene (`runtime/index.html`).
- **Measurements and limits**: [docs/engine/report.md](docs/engine/report.md).

<div align="center">
<img src="docs/engine/gallery/wyvern_sizes.png" width="820" alt="The same wyvern rendered at five sprite sizes">
<br><sub>One model, rendered natively at five sprite sizes. Nothing is downscaled.</sub>
<br><br>
<img src="docs/engine/gallery/swordsman_relight.png" width="820" alt="Swordsman relit under different lights">
<br><sub>Normal and albedo channels let your game relight the sprite at runtime.</sub>
<br><br>
<img src="docs/engine/gallery/runtime_lit_dusk.png" width="820" alt="Runtime relighting demo scene">
<br><sub>The reference WebGL2 runtime: dusk sun, pointer light and emitters on 2D textures only.</sub>
</div>

## 📥 Install

First install an agent CLI and log in (see [Requirements](#-requirements)). Then download the installer for your system from the [Releases](https://github.com/JuwonHwang/zoetropixel/releases) page. The builds are not signed by a registered developer, so your system warns the first time you open them.

### Windows

1. Download `ZoetroPixel_<version>_x64-setup.exe` and run it. If SmartScreen says it protected your PC, choose **More info → Run anyway**.
2. It installs for the current user only (no admin rights needed) into `%LOCALAPPDATA%\ZoetroPixel` and adds a Start menu shortcut.
3. Start **ZoetroPixel** from the Start menu.

To update, run the newer installer over the old one. To uninstall, use **Settings → Apps → Installed apps → ZoetroPixel**.

### macOS (11 or later)

1. Download `ZoetroPixel_<version>_aarch64.dmg` (Apple silicon) or `_x64.dmg` (Intel), open it, and drag **ZoetroPixel** to **Applications**.
2. Open it from Applications. macOS refuses the first time because the developer is not verified. Go to **System Settings → Privacy & Security**, scroll to the message about ZoetroPixel, and choose **Open Anyway**. Alternatively, run `xattr -dr com.apple.quarantine /Applications/ZoetroPixel.app` in Terminal once.
3. Allow access to your project folders when asked.

The app finds `claude` and `codex` through your login shell's `PATH` (as Terminal does), so CLIs installed with Homebrew, npm, or the Claude installer work when the app is opened from Finder or the Dock.

To update, replace the app in Applications. To uninstall, move it to the Trash.

<details>
<summary><b>What stays on your computer</b></summary>

Updating or uninstalling never touches your project folders. The app also keeps:

| | Windows | macOS |
|---|---|---|
| Work folders, window position | `%APPDATA%\io.github.juwonhwang.zoetropixel` | `~/Library/Application Support/io.github.juwonhwang.zoetropixel` |
| Logs (**Help → Open log folder**) | `%LOCALAPPDATA%\io.github.juwonhwang.zoetropixel\logs` | `~/Library/Logs/io.github.juwonhwang.zoetropixel` |

Work folders of assets that are not open and not in the open or a recent project folder are deleted after 30 days untouched; opening the asset makes its folder again. Only one copy of the app runs at a time: starting it again with a folder (`zoetropixel <folder>`) opens that folder in the existing window.

</details>

## 📋 Requirements

- An agent CLI, installed and logged in:
  - [Claude Code](https://docs.claude.com/en/docs/claude-code) (`claude`), or
  - [Codex CLI](https://github.com/openai/codex) (`codex`)
- Image engine: Codex, using its image generation tool. A local (Stable Diffusion) engine is planned but not implemented yet.
- Windows 10/11 (WebView2 is built in; the installer adds it if it is missing) or macOS 11 or later.

zpx runs the agent CLI you already use, with your own login. It doesn't need an API key of its own.

## 🔌 Connecting an external agent (MCP)

On startup the app serves MCP (Streamable HTTP) at `http://127.0.0.1:7319/mcp`, or the next free port up to 7328. It accepts local connections only and rejects requests from web pages on other origins. The **MCP** button in the status bar copies the URL, the Claude Code command, and the Codex config.

```bash
claude mcp add --transport http zoetropixel http://127.0.0.1:7319/mcp
```

```toml
[mcp_servers.zoetropixel]
url = "http://127.0.0.1:7319/mcp"
```

Tools: `look`, `act`, `say`, `mark`, `see`, `wait`, `docs`, `stop`, `window`, `dialog`, `engine`. `window` returns a screenshot of the app window (macOS and Windows) with the size and position of the main layout regions; it can first switch the stage (`stage`: image · model · motion · sheet), select what requests go to (`node`), or switch the right tab. The `act` actions `plan`, `refs.add` and `image.add` make a plan, add reference images, and add the user's own image as a candidate. `dialog` reads the open dialog and presses one of its buttons. `docs` opens a project folder (`op: "project"`), lists and opens its assets, shows the overview, and starts new ones (from a request, a blank model or an example). `engine` reads and drives the studio of the open asset's model and animation stages. The `act` action `sprite.redraw` draws a new version from the current model without the agent; `sprite.make` runs the agent when animations are missing. An action that isn't possible in the current step is rejected with the reason.

## 🤖 Choosing the agent and image engine

The status bar sets the app-wide defaults. To override them for one file, expand the row under a tool panel in the chat. You can't switch while a job is running.

Each project file gets its own work folder in the app data directory, under `work/<id>/`. It contains:

- `AGENT.md`: instructions for the agent (`src/agent/AGENT_ENGINE.md`)
- `docs/authoring.md`: how an asset is written
- `tools/kit.mjs`, `tools/asset.mjs`: helpers that build, load and save the asset
- `tools/zpx.mjs`: checks and preview images, drawn by the engine of this app
- `job.json`: brief, palette, camera, height, directions, animations, and user feedback
- `plan.json`, `refs/` (reference images), `own/` (your own images)
- `prompts.json`, `cands/`, `concept.png`, `pick.json`, `asset.zpa.json`

The instructions and tools are rewritten each time the agent starts, and the candidate and reference images are restored from the project file if they are missing. On startup the app deletes work folders that no open asset and no asset of the open or a recent project folder uses, and that have not been touched for 30 days. The agent session is stored in the project, so later steps continue the same conversation.

## 📁 Project folders

```
<project>/
  zpx.project.json           { format: "zoetropixel-project", version, name, defaults, export }
  <any folders>/<asset>/     an asset is a folder that holds pipeline.json
    pipeline.json            { format: "zoetropixel-asset", version, doc, images, engine }
    <asset>.zpa.json         the engine asset (absent before the model stage)
    refs/                    reference images, candidates, your own images
    versions/v<n>/           asset.zpa.json the version was rendered from, sheet.png, sheet.albedo.png, sheet.normal.png
```

- `doc`: the request, settings, plan, chat and version list of the asset.
- `images`: image key → `{ file, meta }` (sheet metadata: frame size, tags, frame times).
- `engine`: the engine pipeline (request, sheet settings, checks, versions) without the asset and its snapshots, which have their own files.

Files are written next to their target and swapped in. Version folders that no version uses any more are removed. The layout is implemented in `engine/src/folder.rs`.

## 🧑‍💻 Development

Build tools: Node.js LTS and Rust (rustup). On Windows, also Visual Studio Build Tools (C++). On macOS, Xcode Command Line Tools (`xcode-select --install`). See the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```bash
npm install
npm run app      # dev window (Vite dev server + Tauri), runs as "ZoetroPixel Dev"
npm run app:headless  # the dev app without a visible window, for an agent driving it over MCP (port 7339)
npm run bundle   # installer for the current OS (see below)
npm test         # exporter, palette, timing, and renderer tests
```

`npm run bundle` builds for the system it runs on, into `src-tauri/target/release/bundle/`: `nsis/*.exe` on Windows, `dmg/*.dmg` and `macos/ZoetroPixel.app` on macOS. A Mac builds for its own chip; for the other one, `rustup target add x86_64-apple-darwin` (or `aarch64-apple-darwin`) and run `npm run bundle -- --target <that target>`. The macOS app is ad-hoc signed (`signingIdentity: "-"` in `src-tauri/tauri.macos.conf.json`), which Apple silicon needs to run it at all.

<details>
<summary><b>Dev, headless and installed builds side by side</b></summary>

The dev window and the installed app keep separate data (folders above, settings, recent files, palettes), so you can run both at once without one touching the other's files:

| | Installed app | Dev window (`npm run app`) | Headless (`npm run app:headless`) |
|---|---|---|---|
| App identifier | `io.github.juwonhwang.zoetropixel` | `io.github.juwonhwang.zoetropixel.dev` | `io.github.juwonhwang.zoetropixel.headless` |
| Studio asset library | `Documents/ZoetroPixel` | `Documents/ZoetroPixel Dev` | `Documents/ZoetroPixel Headless` |
| MCP | 7319 upward | 7319 upward | 7339 only |

The dev identity comes from `src-tauri/tauri.dev.conf.json`, which `npm run app` passes to `tauri dev`. The installed app and the dev window serve MCP from port 7319 upward, so whichever starts second takes the next free port; check the **MCP** button for the actual URL.

The headless app (`scripts/app-headless.mjs`) is for an agent that checks the app over MCP while you keep working: it
has its own data, Vite port (5193), MCP port (7339, or `ZPX_MCP_PORT`) and Rust build
folder (`src-tauri/target-headless`, so the two builds do not replace each other's binary; the first build takes a few
minutes). It has no Dock icon and never takes focus. On macOS its window is on screen but fully transparent, lets
clicks through and floats above other windows on every Space, because the webview stops drawing in a hidden window
and in one that other windows cover; MCP `window` still captures what it shows. Stop it before `npm run app`: Vite allows one dev server per project. On other systems the window is only hidden, so animation does not run there.

Project and asset files carry a format version (`VERSION` in `engine/src/folder.rs`). The app has not been released, so a changed shape bumps the version and older files are refused, not converted.

</details>

## 🙏 Credits

The built-in palettes are by their authors:

- PICO-8: Lexaloffle Games
- Sweetie 16: GrafxKid
- DawnBringer 16: DawnBringer

## 📄 License

[MIT](LICENSE)

---

<div align="center"><sub>Built with Rust, Tauri and a lot of spinning. 🎞️</sub></div>
