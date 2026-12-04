import { describe, expect, it } from 'vitest';
import { buildScene3, densityFor } from './bouquet3d';
import { greenSpacing, renderBouquet } from './render';
import type { Placement } from './types';

/**
 * Stems and leaves must stay solid when the stage is zoomed. The stages hand
 * their zoom to the renderer as `opts.zoom` (and a finer `fill` above 1.6), so
 * these tests render the same way and measure the green layer on its own.
 */

declare const process: { env: Record<string, string | undefined> };
const MEASURE = process.env.BLOOM_MEASURE;
const ONE: Placement[] = [{ id: 'tulip', color: 'pink' } as unknown as Placement];
const FEW: Placement[] = [
	{ id: 'tulip', color: 'pink' } as unknown as Placement,
	{ id: 'rose', color: 'pink' } as unknown as Placement,
	{ id: 'daisy', color: 'pink' } as unknown as Placement,
];

/** Same options as the stages: zoom, plus a finer fill once zoomed past 1.6. */
function stageOpts(flowers: Placement[], zoom: number, cols: number, rows: number) {
	return {
		flowers,
		complete: true,
		yaw: 0.3,
		particles: false,
		sway: false,
		cols,
		rows,
		zoom,
		_layers: 'green' as const,
		...(zoom > 1.6 ? { fill: densityFor(cols) / 1.6 } : {}),
	};
}

export type Solidity = { stemCells: number; stemRows: number; missingRows: number; holes: number; holeRows: number; points: number };

/** Hollowness of the stem cells: empty cells inside a stem's row span, and rows with no stem cell along its length. */
export function measureGreen(flowers: Placement[], zoom: number, cols = 150, rows = 84, kind: 'stem' | 'leaf' = 'stem', maxGap = 3): Solidity {
	const { grid } = renderBouquet(stageOpts(flowers, zoom, cols, rows));
	let cells = 0;
	let holes = 0;
	let holeRows = 0;
	let first = -1;
	let last = -1;
	const hasRow: boolean[] = [];
	for (let r = 0; r < rows; r++) {
		const runs: [number, number][] = [];
		let start = -1;
		for (let c = 0; c <= cols; c++) {
			const on = c < cols && grid[r][c]?.kind === kind && grid[r][c]?.ch !== ' ';
			if (on) {
				cells++;
				if (start < 0) start = c;
			} else if (start >= 0) {
				runs.push([start, c - 1]);
				start = -1;
			}
		}
		hasRow[r] = runs.length > 0;
		if (runs.length) {
			if (first < 0) first = r;
			last = r;
			// A gap of 1-3 empty cells between two runs of the same row is a hollow stem.
			let h = 0;
			for (let i = 1; i < runs.length; i++) {
				const gap = runs[i][0] - runs[i - 1][1] - 1;
				if (gap >= 1 && gap <= maxGap) h += gap;
			}
			if (h) holeRows++;
			holes += h;
		}
	}
	let missing = 0;
	for (let r = first; r >= 0 && r <= last; r++) if (!hasRow[r]) missing++;
	return { stemCells: cells, stemRows: first < 0 ? 0 : last - first + 1, missingRows: missing, holes, holeRows, points: 0 };
}

describe('stems and leaves stay solid when zoomed', () => {
	for (const zoom of [2, 3, 4]) {
		it(`a stem is a solid column at zoom ${zoom}`, () => {
			const m = measureGreen(ONE, zoom);
			if (MEASURE) console.log(`stem zoom=${zoom}`, JSON.stringify(m));
			expect(m.stemRows).toBeGreaterThan(0);
			expect(m.missingRows, 'rows without stem').toBe(0);
			expect(m.holes, 'empty cells inside the stem').toBe(0);
		});
		it(`a bunch keeps every stem row filled at zoom ${zoom}`, () => {
			const m = measureGreen(FEW, zoom);
			if (MEASURE) console.log(`bunch zoom=${zoom}`, JSON.stringify(m));
			expect(m.missingRows).toBe(0);
		});
		it(`leaves have no pinholes at zoom ${zoom}`, () => {
			const m = measureGreen(ONE, zoom, 150, 84, 'leaf', 1);
			if (MEASURE) console.log(`leaf zoom=${zoom}`, JSON.stringify(m));
			expect(m.holeRows).toBeLessThanOrEqual(Math.ceil(m.stemRows * 0.2)) // 1-cell gaps between two separate leaves still count;
		});
	}
	it('a stem has a bounded point count at 4x', () => {
		const { scene } = buildAt(4);
		const pts = scene.groups.reduce((a, g) => a + g.along.length, 0);
		if (MEASURE) console.log('points at 4x (3 flowers)', pts);
		expect(pts).toBeLessThan(60000);
	});
});

function buildAt(zoom: number) {
	const sp = densityFor(150) / 1.6;
	return { scene: buildScene3(FEW, sp, undefined, undefined, greenSpacing(sp, densityFor(150), zoom)) };
}
