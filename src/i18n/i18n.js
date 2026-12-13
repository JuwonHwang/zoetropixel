// UI text: the English source string is the key. Other languages look it up in <lang>/*.js and fall back to English.
// {name} slots are filled from vars. Imports no other app module so the UI and node tests can both load it.
import core from "./ko/core.js";
import view from "./ko/view.js";
import app from "./ko/app.js";
import flow from "./ko/flow.js";
import chat from "./ko/chat.js";
import studio from "./ko/studio.js";

const DICTS = { ko: { ...studio, ...core, ...view, ...app, ...flow, ...chat } };
const KEY = "zoetropixel-lang";
const store = typeof localStorage === "undefined" ? null : localStorage;
export const LANGS = { en: "English", ko: "한국어" };
const sys = typeof navigator === "undefined" ? "" : (navigator.language ?? "").slice(0, 2);
const saved = store?.getItem(KEY);
export let lang = LANGS[saved] ? saved : LANGS[sys] ? sys : "en";
const subs = new Set();
export const onLang = (fn) => (subs.add(fn), () => subs.delete(fn));
export function setLang(l) {
	if (!LANGS[l] || l === lang) return;
	lang = l;
	store?.setItem(KEY, l);
	if (typeof document !== "undefined") document.documentElement.lang = l;
	for (const fn of subs) fn(l);
}
export function t(en, vars) {
	let s = DICTS[lang]?.[en] ?? en;
	if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
	return s;
}
// A source string in every language (to recognize text saved while the app was in another language)
export const everyLang = (en) => [en, ...Object.values(DICTS).map((d) => d[en]).filter(Boolean)];
// Source strings with no entry in the current language (shown in English)
export const missing = (en) => lang !== "en" && !(en in (DICTS[lang] ?? {}));
