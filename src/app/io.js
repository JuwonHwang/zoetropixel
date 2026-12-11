// Files · windows: Tauri commands (src-tauri/src/lib.rs) and native file dialogs
import { invoke } from "@tauri-apps/api/core";
import { documentDir, join } from "@tauri-apps/api/path";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open, save } from "@tauri-apps/plugin-dialog";
import { t } from "../i18n/i18n.js";

// macOS file dialogs sometimes return decomposed (NFD) text: normalize to NFC so one file never ends up under two paths
export const normPath = (p) => p.replace(/\\/g, "/").normalize("NFC");
const slash = normPath;

export const readText = (path) => invoke("read_text", { path });
export const readBytes = async (path) => new Uint8Array(await invoke("read_bytes", { path }));
export const writeText = (path, text) => invoke("write_text", { path, text });
export const writeBytes = (path, bytes) => invoke("write_bytes", { path, bytes: Array.from(bytes) });
export const exists = (path) => invoke("exists", { path });
export const ensureDir = (path) => invoke("ensure_dir", { path });
export const listSprites = async (dir) => (await invoke("list_sprites", { dir })).map((e) => ({ ...e, path: normPath(e.path) }));
// Move to Trash (restorable)
export const trashFile = (path) => invoke("trash_file", { path });

// Default project folder: Documents/ZoetroPixel
export async function homeDir() {
	const dir = slash(await join(await documentDir(), "ZoetroPixel"));
	await ensureDir(dir);
	return dir;
}

// File type names are built in the UI language when the dialog opens
const SPRITE = () => [{ name: t("Sprite project file"), extensions: ["zpx"] }];
export async function pickOpen(dir) {
	const p = await open({ title: t("Open"), defaultPath: dir, filters: SPRITE(), multiple: false, directory: false });
	return p ? slash(p) : null;
}
export async function pickSave(defaultPath, title) {
	const p = await save({ title, defaultPath, filters: SPRITE() });
	if (!p) return null;
	const s = slash(p);
	return s.endsWith(".zpx") ? s : `${s}.zpx`;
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
export async function pickImage() {
	const p = await open({ title: t("Image to extract a palette from"), filters: IMAGE(), multiple: false, directory: false });
	return p ? slash(p) : null;
}
export async function pickPaletteSave(defaultPath) {
	const p = await save({ title: t("Export palette"), defaultPath, filters: [{ name: t("GIMP palette"), extensions: ["gpl"] }, { name: t("Hex list"), extensions: ["hex"] }] });
	return p ? slash(p) : null;
}

export const win = getCurrentWindow();
