/**
 * Maker-stage zoom: pure math, in grid cells.
 *
 * A screen position at zoom 1 (`s`) lands at `centre + (s - centre) * zoom + pan`.
 * `pan` is a shift of the whole picture in grid cells, so the renderers only
 * need to scale about the grid centre and add it.
 */

export const ZOOM_MIN = 1;
export const ZOOM_MAX = 4;

export type Pt = { x: number; y: number };
export type GridSize = { cols: number; rows: number };

function clamp(v: number, lo: number, hi: number) {
	return Math.max(lo, Math.min(hi, v));
}

/** Wheel delta in pixels, whatever the device reports (lines x16, pages x400). */
export function wheelPixels(deltaY: number, deltaMode = 0): number {
	return deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
}

/** Zoom factor for a wheel delta: pinch gestures send small steps, so they get a steeper curve. */
export function zoomFactor(px: number): number {
	const k = Math.abs(px) < 40 ? 0.01 : 0.002;
	return Math.exp(-Math.max(-240, Math.min(240, px)) * k);
}

/** Keep the zoomed picture covering the grid: it may slide until its edge meets the grid edge. */
export function clampPan(pan: Pt, zoom: number, size: GridSize): Pt {
	if (zoom <= 1) return { x: 0, y: 0 };
	const mx = ((zoom - 1) * size.cols) / 2;
	const my = ((zoom - 1) * size.rows) / 2;
	return { x: clamp(pan.x, -mx, mx), y: clamp(pan.y, -my, my) };
}

/**
 * Zoom by a wheel delta (pixels) about `cursor` (grid cells): the point under
 * the cursor stays put. At zoom 1 the pan is forced to 0.
 */
export function zoomAt(zoom: number, pan: Pt, cursor: Pt, deltaPx: number, size: GridSize): { zoom: number; pan: Pt } {
	const next = clamp(zoom * zoomFactor(deltaPx), ZOOM_MIN, ZOOM_MAX);
	if (next <= 1.0001) return { zoom: 1, pan: { x: 0, y: 0 } };
	const cx = size.cols / 2;
	const cy = size.rows / 2;
	const k = next / zoom;
	const p = { x: cursor.x - cx - (cursor.x - pan.x - cx) * k, y: cursor.y - cy - (cursor.y - pan.y - cy) * k };
	return { zoom: next, pan: clampPan(p, next, size) };
}
