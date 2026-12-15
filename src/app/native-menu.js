// macOS: put the app menu in the system menu bar instead of the window. Built from the same MENUS() as the in-window menu
import { Menu, Submenu, MenuItem, PredefinedMenuItem } from "@tauri-apps/api/menu";
import { t } from "../i18n/i18n.js";

export const IS_MAC = /Mac/.test(navigator.platform);

// In-window shortcut labels → system menu accelerators. Single-key ones (1 · G · C · ?) are skipped: the menu would grab them and block typing in inputs
function accel(key) {
	if (!key || !/⌘|Ctrl\+/.test(key)) return undefined;
	const shift = key.includes("⇧");
	const k = key.replace(/⇧|⌘|Ctrl\+/g, "");
	const name = { "+": "Equal", "−": "Minus", "-": "Minus" }[k] ?? k.toUpperCase();
	return `CmdOrCtrl+${shift ? "Shift+" : ""}${name}`;
}

let blocked = () => false;
let getMenus = () => [];
// Re-read the menu on click so it acts on the current file and state (it isn't rebuilt when its shape is unchanged, so build-time actions can be stale)
function press(mi, ii) {
	if (blocked()) return;
	const it = getMenus()[mi]?.items[ii];
	if (it && !it[3]) it[2]?.();
}

let current = null;
let lastSig = "";
let pending = null;

// Rebuild only when the menu shape (labels · shortcuts · enabled) changes. Each item is a round trip to the app, so skip when unchanged
// blocked: menu actions are blocked while a dialog is open (same as in-window shortcuts)
export function syncNativeMenu(menusFn, quit, isBlocked) {
	getMenus = menusFn;
	blocked = isBlocked;
	if (pending) return;
	const menus = menusFn();
	const sig = JSON.stringify(menus.map((m) => [m.name, m.items.map(([l, k, , off]) => [l, k, !!off])]));
	if (sig === lastSig) return;
	lastSig = sig;
	pending = build(menus, quit)
		.catch((err) => console.error("Could not build the system menu", err))
		.finally(() => {
			pending = null;
			syncNativeMenu(menusFn, quit, isBlocked); // once more if it changed while building
		});
}

async function build(menus, quit) {
	const sep = () => PredefinedMenuItem.new({ item: "Separator" });
	const app = await Submenu.new({
		text: "ZoetroPixel",
		items: await Promise.all([
			PredefinedMenuItem.new({ item: { About: null }, text: t("About ZoetroPixel") }),
			sep(),
			PredefinedMenuItem.new({ item: "Services" }),
			sep(),
			PredefinedMenuItem.new({ item: "Hide" }),
			PredefinedMenuItem.new({ item: "HideOthers" }),
			PredefinedMenuItem.new({ item: "ShowAll" }),
			sep(),
			// Quit goes through the app's quit, which asks to save
			MenuItem.new({ text: t("Quit"), accelerator: "CmdOrCtrl+Q", action: quit }),
		]),
	});
	const subs = [app];
	for (const m of menus) {
		const mi = menus.indexOf(m);
		let items = m.items.map((x, ii) => [x, ii]).filter(([[, , run]]) => run !== quit);
		const made = [];
		// Cut · copy · paste in inputs need a system Edit menu for their shortcuts to work
		if (m.edit) made.push(...(await Promise.all(["Undo", "Redo", "Separator", "Cut", "Copy", "Paste", "SelectAll"].map((x) => PredefinedMenuItem.new({ item: x })))), await sep());
		if (items.at(-1)?.[0][0] === "-") items = items.slice(0, -1);
		// a shortcut the menu does not take (single keys, ⌥ + digit: the window handles them so typing in fields keeps
		// working) is written after the label so it can still be found here
		made.push(...(await Promise.all(items.map(([[label, key, , off], ii]) => (label === "-" ? sep() : MenuItem.new({ text: key && !accel(key) ? `${label}  (${key})` : label, accelerator: accel(key), enabled: !off, action: () => press(mi, ii) }))))));
		subs.push(await Submenu.new({ text: m.name, items: made }));
	}
	subs.splice(
		subs.length - 1,
		0,
		await Submenu.new({ text: t("Window"), items: await Promise.all([PredefinedMenuItem.new({ item: "Minimize" }), PredefinedMenuItem.new({ item: "Maximize" }), sep(), PredefinedMenuItem.new({ item: "Fullscreen" })]) }),
	);
	const menu = await Menu.new({ items: subs });
	await menu.setAsAppMenu();
	const old = current;
	current = menu;
	old?.close?.().catch?.(() => {});
}
