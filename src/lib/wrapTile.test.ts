import { describe, expect, it } from 'vitest';
import { cleanTile, decodeTile, emptyTile, encodeTile, presetTile, TILE_CELL, TILE_PRESETS, tileCell, type WrapTile } from './wrapTile';
import { decodeDress, encodeDress, cleanDress } from './dress';
import { decodeGift, encodeGift } from './share';
import { DEFAULT_FLOWERS, sampleGift } from './defaults';
import { renderBouquet } from './render';

function rand(n: number, inks: number, seed = 7): WrapTile {
	let s = seed;
	const r = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
	const t = emptyTile(n, 'f8f3ea', ['e3142e', '4da3ff', '3fae55', 'ffd23d', 'b46bff', '2a1a14'].slice(0, inks));
	t.px = t.px.map(() => Math.floor(r() * (inks + 1)));
	return t;
}

describe('wrap tile codec', () => {
	it('round-trips 16 and 24 tiles exactly, with every ink count', () => {
		for (const n of [16, 24])
			for (let k = 1; k <= 6; k++) {
				const t = rand(n, k, n * 10 + k);
				t.off = k % 2 === 0 || undefined;
				const back = decodeTile(JSON.parse(JSON.stringify(encodeTile(t))))!;
				expect(back.px).toEqual(t.px);
				expect(back.ink).toEqual(t.ink);
				expect(!!back.off).toBe(!!t.off);
			}
	});

	it('is compact: 16×16 packs into ≤ 128 chars, trailing paper is free', () => {
		const e = encodeTile(rand(16, 6))!;
		expect(e[3].length).toBeLessThanOrEqual(128);
		const empty = encodeTile(emptyTile(16))!;
		expect(empty[3]).toBe('');
		expect(decodeTile(empty)!.px.every((v) => v === 0)).toBe(true);
	});

	it('rejects junk and caps sizes / inks', () => {
		expect(decodeTile(['x'])).toBeUndefined();
		expect(decodeTile([17, 'ffffff', ['000000'], ''])).toBeUndefined();
		expect(decodeTile([16, 'ffffff', ['000000'], '%%'])).toBeUndefined();
		const t = cleanTile({ n: 16, bg: 'ffffff', ink: Array(9).fill('ff0000'), px: [9, 3] })!;
		expect(t.ink.length).toBe(6);
		expect(t.px[0]).toBe(0);
		expect(t.px[1]).toBe(3);
	});
});

describe('tiling', () => {
	it('repeats every n cells both ways', () => {
		const t = rand(16, 3);
		for (const [u, v] of [[0.01, 0.02], [0.13, -0.4], [-0.21, 0.33]]) {
			const p = 16 * TILE_CELL;
			expect(tileCell(t, u + p, v)).toBe(tileCell(t, u, v));
			expect(tileCell(t, u, v + p)).toBe(tileCell(t, u, v));
			expect(tileCell(t, u - 3 * p, v - 2 * p)).toBe(tileCell(t, u, v));
		}
	});

	it('half-drop shifts every other tile column by half a tile', () => {
		const t = rand(16, 3);
		const h = { ...t, off: true };
		const p = 16 * TILE_CELL;
		const u = 0.005 + p; // second tile column
		const v = -0.005;
		expect(tileCell(h, u, v)).toBe(tileCell(t, u, v - 8 * TILE_CELL));
		expect(tileCell(h, 0.005, v)).toBe(tileCell(t, 0.005, v));
	});

	it('presets all paint something', () => {
		for (const k of TILE_PRESETS) for (const n of [16, 24]) expect(presetTile(k, n, 'ffffff', ['ff0000', '0000ff']).px.some((v) => v > 0)).toBe(true);
	});
});

describe('drawn paper in the dress and the link', () => {
	it('round-trips through the dress codec and a gift link', () => {
		const tile = presetTile('hearts', 16, 'f6c3d5', ['e3142e', 'ffffff']);
		const d = decodeDress(JSON.parse(JSON.stringify(encodeDress({ wrap: 'drawn', tile }))));
		expect(d?.wrap).toBe('drawn');
		expect(d?.tile?.px).toEqual(tile.px);
		const g = sampleGift();
		g.dress = { wrap: 'drawn', tile };
		expect(decodeGift(encodeGift(g))?.dress?.tile?.px).toEqual(tile.px);
		// "drawn" without a tile is dropped (old / broken payloads).
		expect(cleanDress({ wrap: 'drawn' })).toBeUndefined();
	});

	it('paints the wrap with the tile colours', () => {
		const tile = presetTile('checks', 16, '00ff00', ['0000ff']);
		const r = renderBouquet({ flowers: DEFAULT_FLOWERS, complete: true, dress: { wrap: 'drawn', tile } });
		let g = 0;
		let b = 0;
		for (const row of r.grid)
			for (const c of row) {
				if (!c) continue;
				const v = c.rgb ?? parseInt(c.color.slice(1, 7), 16);
				const R = (v >> 16) & 255, G = (v >> 8) & 255, B = v & 255;
				if (G > 120 && R < 90 && B < 90) g++;
				if (B > 120 && R < 90 && G < 90) b++;
			}
		expect(b).toBeGreaterThan(20);
		expect(g).toBeGreaterThan(20);
		const plain = renderBouquet({ flowers: DEFAULT_FLOWERS, complete: true, dress: { wrap: 'kraft' } });
		expect(JSON.stringify(plain.grid)).not.toBe(JSON.stringify(r.grid));
	});
});
