import { describe, expect, it } from 'vitest';
import { createHistory } from './history';

describe('studio history', () => {
	it('undoes and redoes in order, and a new edit clears redo', () => {
		const h = createHistory<number>();
		let cur = 0;
		const edit = (n: number) => {
			h.push(cur);
			cur = n;
		};
		edit(1);
		edit(2);
		edit(3);
		cur = h.undo(cur)!;
		expect(cur).toBe(2);
		cur = h.undo(cur)!;
		expect(cur).toBe(1);
		cur = h.redo(cur)!;
		expect(cur).toBe(2);
		edit(9);
		expect(h.canRedo()).toBe(false);
		cur = h.undo(cur)!;
		expect(cur).toBe(2);
	});

	it('skips duplicate snapshots and stays bounded', () => {
		const h = createHistory<number>(3);
		h.push(1);
		h.push(1);
		h.push(2);
		h.push(3);
		h.push(4);
		let cur = 5;
		const seen: number[] = [];
		for (let v = h.undo(cur); v !== null; v = h.undo(cur)) {
			seen.push(v);
			cur = v;
		}
		expect(seen).toEqual([4, 3, 2]);
	});
});
