import { describe, expect, it } from 'vitest';
import { clampPan, wheelPixels, zoomAt, ZOOM_MAX } from './stageZoom';

const size = { cols: 100, rows: 50 };
const zero = { x: 0, y: 0 };

/** Where a zoom-1 point lands on screen. */
const land = (s: { x: number; y: number }, zoom: number, pan: { x: number; y: number }) => ({
	x: size.cols / 2 + (s.x - size.cols / 2) * zoom + pan.x,
	y: size.rows / 2 + (s.y - size.rows / 2) * zoom + pan.y,
});

describe('stage zoom', () => {
	it('clamps zoom to 1..4', () => {
		let z = { zoom: 1, pan: zero };
		for (let i = 0; i < 40; i++) z = zoomAt(z.zoom, z.pan, { x: 50, y: 25 }, -100, size);
		expect(z.zoom).toBe(ZOOM_MAX);
		for (let i = 0; i < 80; i++) z = zoomAt(z.zoom, z.pan, { x: 50, y: 25 }, 100, size);
		expect(z.zoom).toBe(1);
	});

	it('keeps the point under the cursor fixed', () => {
		const cursor = { x: 70, y: 18 };
		let z = { zoom: 1, pan: zero };
		const s0 = { x: 70, y: 18 };
		for (let i = 0; i < 3; i++) {
			z = zoomAt(z.zoom, z.pan, cursor, -60, size);
			const p = land(s0, z.zoom, z.pan);
			expect(p.x).toBeCloseTo(cursor.x, 6);
			expect(p.y).toBeCloseTo(cursor.y, 6);
		}
		// Zoom again from the panned state: the world point under the cursor still holds.
		const world = { x: size.cols / 2 + (cursor.x - z.pan.x - size.cols / 2) / z.zoom, y: size.rows / 2 + (cursor.y - z.pan.y - size.rows / 2) / z.zoom };
		const z2 = zoomAt(z.zoom, z.pan, cursor, -80, size);
		const p2 = land(world, z2.zoom, z2.pan);
		expect(p2.x).toBeCloseTo(cursor.x, 6);
		expect(p2.y).toBeCloseTo(cursor.y, 6);
	});

	it('resets pan at zoom 1 and clamps it while zoomed', () => {
		const z = zoomAt(1.2, { x: 6, y: 2 }, { x: 80, y: 40 }, 240, size);
		expect(z.zoom).toBe(1);
		expect(z.pan).toEqual(zero);
		expect(clampPan({ x: 5, y: 5 }, 1, size)).toEqual(zero);
		expect(clampPan({ x: 999, y: -999 }, 2, size)).toEqual({ x: 50, y: -25 });
	});

	it('normalises line-mode wheel deltas', () => {
		expect(wheelPixels(3, 1)).toBe(48);
		expect(wheelPixels(10, 0)).toBe(10);
	});
});
