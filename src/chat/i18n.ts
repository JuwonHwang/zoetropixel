// i18n.js has no type declarations (allowJs is off), so re-export it here with types
// @ts-ignore
import * as i18n from "../i18n/i18n.js";

export const t: (ko: string, vars?: Record<string, string | number>) => string = i18n.t;
export const onLang: (fn: () => void) => () => void = i18n.onLang;
export const getLang = (): string => i18n.lang;
