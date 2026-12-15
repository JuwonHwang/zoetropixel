// Sprite sheet layout. Frames go left to right and wrap to a new row, so neither side passes SHEET_MAX:
// a browser canvas cannot be wider than 32767 px (a wider one turns into a broken image), and game engines often cap textures at 8192.
// Stored images and exported PNGs use this layout (engine/src/sheet.rs pack_cols and game_export.rs follow it).
// meta: { w, h, frames, cols? }. Sheets saved before wrapping have no cols: one row
export const SHEET_MAX = 8192;
export const packCols = (w, n) => Math.max(1, Math.min(n, Math.floor(SHEET_MAX / Math.max(1, w))));
export const colsOf = (m) => m.cols ?? m.frames;
export const framePos = (m, i) => {
	const c = colsOf(m);
	return { x: (i % c) * m.w, y: Math.floor(i / c) * m.h };
};
export const sheetSize = (m) => {
	const c = colsOf(m);
	return { width: c * m.w, height: Math.ceil(m.frames / c) * m.h };
};
