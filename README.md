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

## Requirements

- An agent CLI, installed and logged in:
  - [Claude Code](https://docs.claude.com/en/docs/claude-code) (`claude`), or
  - [Codex CLI](https://github.com/openai/codex) (`codex`)
- Image engine: Codex, using its image generation tool. A local (Stable Diffusion) engine is planned but not implemented yet.
- Build tools: Node.js LTS and Rust (rustup). On Windows, also Visual Studio Build Tools (C++) and WebView2. On macOS and Linux, see the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

zpx runs the agent CLI you already use, with your own login. It doesn't need an API key of its own.

## Development

```bash
npm install
npm run app      # dev window (Vite dev server + Tauri)
npm run bundle   # installer (src-tauri/target/release/bundle/)
npm test         # exporter, palette, and voxel tests
```

The bundle target is the Windows installer (NSIS). The code has macOS and Linux paths (a macOS window config, process-tree shutdown), but builds on those platforms have not been tested yet.

## Choosing the agent and image engine

The status bar sets the app-wide defaults. To override them for one file, expand the row under a tool panel in the chat. You can't switch while a job is running.

Each project file gets its own work folder in the app data directory, under `work/<id>/`. It contains:

- `AGENT.md`: instructions for the agent
- `tools/studio.mjs`: `check` and `preview [animation]`
- `tools/voxel.js`: model API and renderer
- `job.json`: brief, palette, camera, height, directions, animations, and user feedback
- `prompts.json`, `cands/`, `concept.png`, `pick.json`, `layers.md`, `model.mjs`

The instructions and tools are rewritten each time the agent starts. The agent session is stored in the project, so later steps continue the same conversation.

## Connecting an external agent (MCP)

On startup the app serves MCP (Streamable HTTP) at `http://127.0.0.1:7319/mcp`, or the next free port up to 7328. It accepts local connections only and rejects requests from web pages on other origins. The **MCP** button in the status bar copies the URL, the Claude Code command, and the Codex config.

```bash
claude mcp add --transport http zoetropixel http://127.0.0.1:7319/mcp
```

```toml
[mcp_servers.zoetropixel]
url = "http://127.0.0.1:7319/mcp"
```

Tools: `look`, `act`, `say`, `mark`, `see`, `wait`, `docs`, `stop`. An action that isn't possible in the current step is rejected with the reason.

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
