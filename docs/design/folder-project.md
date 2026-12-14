# Folder projects and one shell

A project is a folder inside a game project. The app opens the folder, creates assets inside it, keeps them in
step with project-wide settings and exports them to the game. Board and studio become one window.
Mock: [folder-project-mock/index.html](folder-project-mock/index.html).

There is no import of `.zpx` files and no migration of older formats: the app was never released.

## Files

```
<project>/
  zpx.project.json           { format: "zoetropixel-project", version, name, defaults, export }
  <any folders>/
    <asset>/                 an asset is a folder that holds pipeline.json
      pipeline.json          { format: "zoetropixel-asset", version, doc, images, engine }
      <asset>.zpa.json       the engine asset (absent before the model stage)
      refs/<key>.png         reference images, candidates, own images
      versions/v<n>/
        asset.zpa.json       the asset the version was rendered from
        sheet.png  sheet.albedo.png  sheet.normal.png
```

- `doc`: the board's per-asset state (request, settings, plan, thread, versions …), what `.zpx` held as `doc`.
- `images`: image key → `{ file, meta }`. The keys stay what the app uses in memory; the files are plain PNGs.
- `engine`: `zpx_engine::project::Engine` without `asset` and `snapshots`, which live in their own files.
- Every change is written to disk shortly after it is made (no Save, no Save as, no crash-recovery copies).

## Phases

1. **Storage.** (done) Open a folder as a project, list its assets, open an asset as a tab, write assets to their folders
   automatically. `.zpx`, its migration, recovery copies, Save as and file associations go.
   The board and the studio look as they do now.
2. **One shell.** (done) Left: asset tree of the project. Center: project overview (asset grid) or the open asset
   with stage tabs (request → model → animation → sheet); model and animation stages are the studio's views. The node
   board and the board/studio mode switch go. The studio's own asset library goes too: a new asset starts from a
   request, a blank model or an example model (`assets/*.zpa.json`), inside the project.
3. **Project defaults.** `zpx.project.json` defaults (palette, height, view angle, directions, fps, style, export
   target) inherited by every asset, overridable per asset. Batch render and export.
4. **Agent in every stage.** One request bar; the studio's selection and marks become the scope of a fix
   (`Ask::Fix { scope }`). One set of design tokens at studio density (13 px text, 24 px controls).
