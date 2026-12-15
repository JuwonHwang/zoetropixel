// Files · windows: Tauri commands (src-tauri/src/lib.rs) and native file dialogs
import { invoke } from "@tauri-apps/api/core";
import { documentDir, join } from "@tauri-apps/api/path";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open, save } from "@tauri-apps/plugin-dialog";
import { t } from "../i18n/i18n.js";

// macOS file dialogs sometimes return decomposed (NFD) text: normalize to NFC so one file never ends up under two paths
export const normPath = (p) => p.replace(/\\/g, "/").normalize("NFC");
const slash = normPath;

// Dev builds (npm run app) use their own name, so their project folder never mixes with the installed app's; the
// headless dev app (npm run app:headless) has one of its own as well
export const APP_NAME = import.meta.env.VITE_ZPX_HEADLESS === "1" ? "ZoetroPixel Headless" : import.meta.env.DEV ? "ZoetroPixel Dev" : "ZoetroPixel";

export const readText = (path) => invoke("read_text", { path });
export const readBytes = async (path) => new Uint8Array(await invoke("read_bytes", { path }));
export const writeText = (path, text) => invoke("write_text", { path, text });
export const writeBytes = (path, bytes) => invoke("write_bytes", { path, bytes: Array.from(bytes) });
export const exists = (path) => invoke("exists", { path });
export const ensureDir = (path) => invoke("ensure_dir", { path });
// Delete unused work folders older than maxAgeDays (returns how many were deleted)
export const pruneWork = (keep, maxAgeDays) => invoke("prune_work", { keep, maxAgeDays });
// Project folders the OS asked to open (command line · Dock · second launch), taken once
export const takeOpens = () => invoke("take_opens");
export const openLogDir = () => invoke("open_log_dir");
// Move to Trash (restorable)
export const trashFile = (path) => invoke("trash_file", { path });

// The studio's own asset library and export folder: Documents/<APP_NAME>
export async function homeDir() {
	const dir = slash(await join(await documentDir(), APP_NAME));
	await ensureDir(dir);
	return dir;
}

// Engine asset document (*.zpa.json)
export async function pickAsset(dir) {
	const p = await open({ title: t("Open"), defaultPath: dir, filters: [{ name: t("Engine asset"), extensions: ["json"] }], multiple: false, directory: false });
	return p ? slash(p) : null;
}
export async function pickFolder(defaultPath, title) {
	const p = await open({ title, defaultPath: defaultPath ?? undefined, directory: true, multiple: false });
	return p ? slash(p) : null;
}

const PALETTE = () => [{ name: t("Palette"), extensions: ["gpl", "hex", "txt"] }];
const IMAGE = () => [{ name: t("Image"), extensions: ["png", "jpg", "jpeg", "webp", "gif"] }];
// Pick palette files and images in one dialog (told apart by extension)
export async function pickPaletteSource() {
	const exts = [...PALETTE(), ...IMAGE()].flatMap((f) => f.extensions);
	const p = await open({ title: t("Import palette · Extract from image"), filters: [{ name: t("Palette · Image"), extensions: exts }, ...PALETTE(), ...IMAGE()], multiple: false, directory: false });
	return p ? slash(p) : null;
}
export async function pickPaletteFile() {
	const p = await open({ title: t("Import palette"), filters: PALETTE(), multiple: false, directory: false });
	return p ? slash(p) : null;
}
// Images for the prompt (reference images) or the user's own image; returns a list of paths
export async function pickImages(title, multiple = false) {
	const p = await open({ title, filters: IMAGE(), multiple, directory: false });
	return (p == null ? [] : Array.isArray(p) ? p : [p]).map(slash);
}
export async function pickImage() {
	const p = await open({ title: t("Image to extract a palette from"), filters: IMAGE(), multiple: false, directory: false });
	return p ? slash(p) : null;
}
export async function pickPaletteSave(defaultPath) {
	const p = await save({ title: t("Export palette"), defaultPath, filters: [{ name: t("GIMP palette"), extensions: ["gpl"] }, { name: t("Hex list"), extensions: ["hex"] }] });
	return p ? slash(p) : null;
}

export const win = getCurrentWindow();
