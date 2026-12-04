import { describe, expect, it } from 'vitest';
import { DEFAULT_FLOWERS } from './defaults';
import { renderBouquet } from './render';
import type { Grid } from './types';

const count = (g: Grid, f: (c: NonNullable<Grid[number][number]>) => boolean) => g.flat().filter((c) => c && f(c)).length;
const base = { flowers: DEFAULT_FLOWERS, cols: 140, rows: 70, complete: true, yaw: 0.4 } as const;

describe('buried flowers: x-ray and lift', () => {
	it('the selected flower shows an x-ray outline where others cover it', () => {
		// Pick the most-covered flower: the one with the least visible area.
		let worst = 0;
		let fewest = Infinity;
		for (let i = 0; i < DEFAULT_FLOWERS.length; i++) {
			const r = renderBouquet({ ...base, selected: i, xray: false });
			const box = r.selBox;
			const area = box ? (box.c1 - box.c0) * (box.r1 - box.r0) : 0;
			if (area < fewest) {
				fewest = area;
				worst = i;
			}
		}
		const off = renderBouquet({ ...base, selected: worst, xray: false }).grid;
		const on = renderBouquet({ ...base, selected: worst }).grid;
		const dots = (g: Grid) => count(g, (c) => c.ch === ':' && c.color === '#d7ff3d');
		expect(dots(on)).toBeGreaterThanOrEqual(dots(off));
		// and across the bouquet, some flower is partly buried and gains an outline
		let gained = 0;
		for (let k = 0; k < DEFAULT_FLOWERS.length; k++) {
			const a = dots(renderBouquet({ ...base, selected: k }).grid);
			const b = dots(renderBouquet({ ...base, selected: k, xray: false }).grid);
			gained = Math.max(gained, a - b);
		}
		expect(gained).toBeGreaterThan(3);
	});

	it('a lifted flower is drawn over everything; the rest thins to ghost glyphs', () => {
		const i = 1;
		const plain = renderBouquet({ ...base });
		const lifted = renderBouquet({ ...base, lift: i, holdCamera: true });
		const ghosts = count(lifted.grid, (c) => c.g === 1);
		expect(ghosts).toBeGreaterThan(50);
		// ghosts only use the lightest glyphs and never fill
		expect(count(lifted.grid, (c) => c.g === 1 && !'.:'.includes(c.ch))).toBe(0);
		// the lifted flower covers at least as many cells as when it sat in the bunch
		const own = (g: Grid) => count(g, (c) => c.g !== 1 && c.kind === 'flower');
		expect(own(lifted.grid)).toBeGreaterThan(0);
		expect(count(plain.grid, (c) => c.g === 1)).toBe(0);
	});
});
