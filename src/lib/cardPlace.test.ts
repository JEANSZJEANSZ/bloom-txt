import { describe, expect, it } from 'vitest';
import { overlaps, placeCard, type Rect } from './cardPlace';

const stage: Rect = { x0: 0, y0: 60, x1: 1200, y1: 760 };
const card = { w: 230, h: 104 };
const inside = (p: { x: number; y: number }, s: Rect) => p.x >= s.x0 && p.y >= s.y0 && p.x + card.w <= s.x1 && p.y + card.h <= s.y1;
const rect = (p: { x: number; y: number }, c = card): Rect => ({ x0: p.x, y0: p.y, x1: p.x + c.w, y1: p.y + c.h });

describe('selection card placement', () => {
	it('prefers the right side, arrow facing the item', () => {
		const item = { x0: 500, y0: 300, x1: 580, y1: 360 };
		const p = placeCard(item, card, stage);
		expect(p.side).toBe('right');
		expect(p.x).toBeGreaterThanOrEqual(item.x1);
		expect(p.arrow).toBeCloseTo(330 - p.y, 0);
	});

	it('falls back to the left near the right edge, then below/above', () => {
		expect(placeCard({ x0: 1000, y0: 300, x1: 1120, y1: 380 }, card, stage).side).toBe('left');
		const wide = { x0: 150, y0: 120, x1: 1050, y1: 300 };
		expect(placeCard(wide, card, stage).side).toBe('below');
		const wideLow = { x0: 150, y0: 500, x1: 1050, y1: 700 };
		expect(placeCard(wideLow, card, stage).side).toBe('above');
	});

	it('never overlaps the item and stays inside the stage across many cases', () => {
		let n = 0;
		for (let x = 0; x < 1200; x += 70) for (let y = 60; y < 760; y += 55) for (const [iw, ih] of [[20, 20], [90, 70], [200, 160], [420, 260]]) {
			const item = { x0: x, y0: y, x1: Math.min(1200, x + iw), y1: Math.min(760, y + ih) };
			const p = placeCard(item, card, stage);
			expect(inside(p, { x0: 6, y0: 66, x1: 1194, y1: 754 })).toBe(true);
			expect(overlaps(rect(p), item)).toBe(false);
			expect(p.clear).toBe(true);
			n++;
		}
		expect(n).toBeGreaterThan(500);
	});

	it('docks compactly on phones without covering the item', () => {
		const phone: Rect = { x0: 0, y0: 56, x1: 390, y1: 640 };
		const c = { w: 360, h: 92 };
		for (let y = 60; y < 620; y += 20) {
			const item = { x0: 140, y0: y, x1: 240, y1: Math.min(640, y + 80) };
			const p = placeCard(item, c, phone, { compact: true });
			expect(p.side.startsWith('dock')).toBe(true);
			expect(overlaps(rect(p, c), item)).toBe(false);
		}
	});

	it('reports when the stage is simply too small to avoid the item', () => {
		const p = placeCard({ x0: 0, y0: 0, x1: 300, y1: 200 }, card, { x0: 0, y0: 0, x1: 300, y1: 200 });
		expect(p.clear).toBe(false);
	});
});
