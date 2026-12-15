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
        sheet.fx.png  sheet.fx-back.png   when the sheet has trails, particles or placed FX
```

An asset whose engine asset has `kind: "fx"` is an FX asset: model clips place it by its folder's path from the
project folder (`clips.<name>.fx[].use`). Renders read the FX assets from their folders as saved.

- `doc`: the board's per-asset state (request, settings, plan, thread, versions …), what `.zpx` held as `doc`.
- `images`: image key → `{ file, meta }`. The keys stay what the app uses in memory; the files are plain PNGs.
- `engine`: `zpx_engine::project::Engine` without `asset` and `snapshots`, which live in their own files.
- Changes are written to disk only when the user saves (Save, or Save in the question asked when a tab with unsaved
  changes closes or the app quits). Creating a named asset writes its folder at once. No Save as.
- Backups of unsaved changes (`src/app/backup.js`, `backup_*` in `src-tauri/src/project.rs`). While a tab has unsaved
  changes, a full copy of the asset (the asset folder format, images included) is kept in
  `<app data>/backups/<backup id>/`, outside the project folder so it stays out of git and folder sync.
  - Written 2 s after the last change, at most 10 s after the first of a run of changes, and at once for each
    candidate image an agent job brings in. One copy at a time per asset.
  - Each copy is written to a new folder `g<n>/`; `current.json` (`{ gen, meta }`) is replaced to make it the backup,
    so a crash while writing leaves the previous copy. Images the previous copy holds are hard-linked, not sent again.
    `meta`: project folder, asset folder (`rel`, null for an asset never saved), name, time, and a fingerprint of the
    saved folder when the changes began (`asset_fingerprint`).
  - Dropped when the asset is saved with no change left, when its tab closes (saved or not), and when it goes to
    Trash. A copy that finishes after its backup was dropped drops itself.
  - Opening an asset that has a backup asks: Restore (the backup opens as unsaved changes and stays the tab's backup),
    Open saved (the backup stays for later), or Discard backup. When the saved folder changed after the backup, the
    question says that saving the restored asset replaces it. Assets that have a backup are marked in the asset tree;
    a backup of an asset never saved is listed there by name and restored as a new tab.
  - Moving an asset or folder updates the backups of what moved.
  - Not covered yet: a studio edit that is not valid yet (the copy has the last asset the engine accepted), a disk
    budget for backups, backups of projects that are never opened again, restoring as a copy on a conflict.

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
