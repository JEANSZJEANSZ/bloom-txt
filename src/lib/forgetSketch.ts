import { customsEqual, type CustomFlower } from './customFlower';
import type { Placement } from './types';

export type ForgetResult<F extends Placement> = {
	sketches: CustomFlower[];
	flowers: F[];
	/** How many planted copies of that drawing left the bouquet. */
	removed: number;
	/** Everything needed to put it all back. */
	undo: { sketches: CustomFlower[]; flowers: F[] };
};

/**
 * Remove drawing `i` from the tray and every planted copy of it from the
 * bouquet. The remaining drawings keep their order, so "Mine no.N" simply
 * renumbers (no gaps). Returns the previous lists for an undo.
 */
export function forgetSketch<F extends Placement>(sketches: CustomFlower[], flowers: F[], i: number): ForgetResult<F> {
	const target = sketches[i];
	if (!target) return { sketches, flowers, removed: 0, undo: { sketches, flowers } };
	const keep = flowers.filter((f) => !(f.custom && customsEqual(f.custom, target)));
	return {
		sketches: sketches.filter((_, j) => j !== i),
		flowers: keep,
		removed: flowers.length - keep.length,
		undo: { sketches, flowers },
	};
}
