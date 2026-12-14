// Sprite sheet layout. Frames go left to right and wrap to a new row, so neither side passes SHEET_MAX:
// a browser canvas cannot be wider than 32767 px (a wider one turns into a broken image), and game engines often cap textures at 8192.
// Stored images and exported PNGs use this layout; the exporters read frames side by side in one row (fromGrid).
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
// One-row RGBA (frames side by side) → wrapped layout with `cols` columns
export function toGrid(row, w, h, frames, cols) {
	const W = cols * w, out = new Uint8ClampedArray(W * Math.ceil(frames / cols) * h * 4), RW = w * frames;
	for (let i = 0; i < frames; i++) {
		const x = (i % cols) * w, y = Math.floor(i / cols) * h;
		for (let r = 0; r < h; r++) out.set(row.subarray((r * RW + i * w) * 4, (r * RW + i * w + w) * 4), ((y + r) * W + x) * 4);
	}
	return out;
}
// Wrapped layout → one-row RGBA
export function fromGrid(grid, m) {
	const { width: W } = sheetSize(m), RW = m.w * m.frames, out = new Uint8ClampedArray(RW * m.h * 4);
	for (let i = 0; i < m.frames; i++) {
		const { x, y } = framePos(m, i);
		for (let r = 0; r < m.h; r++) out.set(grid.subarray(((y + r) * W + x) * 4, ((y + r) * W + x + m.w) * 4), (r * RW + i * m.w) * 4);
	}
	return out;
}
