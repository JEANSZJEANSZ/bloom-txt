import { describe, expect, it } from 'vitest';
import { forgetSketch } from './forgetSketch';
import type { CustomFlower } from './customFlower';
import type { Placement } from './types';

const sk = (petal: string, n: number): CustomFlower => ({ sym: 5, petal, center: 'ffd23f', strokes: [[10, 10, 20 + n, 30, 40, 50]] });

describe('deleting a drawn seed packet', () => {
	const a = sk('ff4d5c', 1);
	const b = sk('4da3ff', 2);
	const c = sk('6dff8e', 3);
	const flowers: Placement[] = [
		{ id: 'daisy', color: 'red', custom: { ...a } },
		{ id: 'rose', color: 'pink' },
		{ id: 'daisy', color: 'blue', custom: { ...b }, t: { x: 0.2 } },
		{ id: 'daisy', color: 'red', custom: { ...a }, t: { s: 1.2 } },
	];

	it('removes the drawing and every planted copy, keeping the rest in order', () => {
		const r = forgetSketch([a, b, c], flowers, 0);
		expect(r.sketches).toEqual([b, c]); // Mine no.2 → no.1, no.3 → no.2
		expect(r.removed).toBe(2);
		expect(r.flowers.map((f) => f.id + (f.custom ? ':' + f.custom.petal : ''))).toEqual(['rose', 'daisy:4da3ff']);
		expect(r.flowers[1].t).toEqual({ x: 0.2 });
	});

	it('is undoable: the previous lists come back untouched', () => {
		const r = forgetSketch([a, b, c], flowers, 1);
		expect(r.removed).toBe(1);
		expect(r.undo.sketches).toEqual([a, b, c]);
		expect(r.undo.flowers).toBe(flowers);
	});

	it('ignores an out-of-range index', () => {
		const list = [a];
		const r = forgetSketch(list, flowers, 4);
		expect(r.sketches).toBe(list);
		expect(r.removed).toBe(0);
	});
});
