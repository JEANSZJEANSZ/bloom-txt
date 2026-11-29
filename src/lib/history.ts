/** Bounded undo/redo stack of immutable snapshots. */
export type History<T> = {
	/** Record `state` as the point to return to on the next undo. Clears redo. */
	push: (state: T) => void;
	/** Returns the state to restore, given the current one, or null. */
	undo: (current: T) => T | null;
	redo: (current: T) => T | null;
	canUndo: () => boolean;
	canRedo: () => boolean;
	clear: () => void;
};

export function createHistory<T>(limit = 80, same: (a: T, b: T) => boolean = (a, b) => JSON.stringify(a) === JSON.stringify(b)): History<T> {
	const past: T[] = [];
	const future: T[] = [];
	return {
		push(state) {
			if (past.length && same(past[past.length - 1], state)) return;
			past.push(state);
			if (past.length > limit) past.shift();
			future.length = 0;
		},
		undo(current) {
			while (past.length) {
				const prev = past.pop()!;
				if (same(prev, current)) continue;
				future.push(current);
				return prev;
			}
			return null;
		},
		redo(current) {
			const next = future.pop();
			if (next === undefined) return null;
			past.push(current);
			return next;
		},
		canUndo: () => past.length > 0,
		canRedo: () => future.length > 0,
		clear() {
			past.length = 0;
			future.length = 0;
		},
	};
}
