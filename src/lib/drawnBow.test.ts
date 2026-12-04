import { describe, expect, it } from 'vitest';
import { renderBouquet } from './render';
import { compactBow } from './dress';
import { buildScene3, densityFor, SID_DRAWN_BOW } from './bouquet3d';

const flowers = [
	{ id: 'rose', color: 'red' },
	{ id: 'poppy', color: 'orange' },
	{ id: 'daisy', color: 'white' },
	{ id: 'sunflower', color: 'yellow' },
	{ id: 'peony', color: 'pink' },
] as never;
const blue = (h: string) => {
	const v = parseInt(h.slice(1), 16);
	const r = v >> 16;
	const g = (v >> 8) & 255;
	const b = v & 255;
	return b > r + 50 && b > g + 20;
};
/** A closed freeform heart-ish blob drawn around the knot, mirror off. */
function blob(): [number, number][] {
	const pts: [number, number][] = [];
	for (let i = 0; i < 61; i++) {
		const a = (i / 61) * Math.PI * 2;
		const r = 14 + 6 * Math.cos(2 * a) + 2 * Math.sin(3 * a);
		pts.push([31.5 + Math.cos(a) * r * 1.3, 33 + Math.sin(a) * r * 0.8]);
	}
	return pts;
}

function bowCells(opts: Record<string, unknown>, mirror = false) {
	const drawn = compactBow([blob()], ['3fa9ff'], mirror)!;
	const out = renderBouquet({ flowers, complete: true, dress: { bow: 'drawn', drawn }, ...opts } as never);
	const hits: [number, number][] = [];
	const stemCols: number[] = [];
	out.grid.forEach((row, r) =>
		row.forEach((c, x) => {
			if (!c) return;
			if (c.kind !== 'flower' && blue(c.color)) hits.push([r, x]);
			else if (c.kind === 'stem') stemCols.push(x);
		}),
	);
	return { hits, stemCols, cells: out.grid.length * out.grid[0].length };
}

describe('drawn bow', () => {
	it('builds its own puffy surface in front of the stems', () => {
		const drawn = compactBow([blob()], ['3fa9ff'], false)!;
		const s = buildScene3(flowers, densityFor(120), undefined, { bow: 'drawn', drawn });
		const g = s.groups.find((x) => x.sid === SID_DRAWN_BOW)!;
		expect(g).toBeTruthy();
		let zMin = Infinity;
		let zMax = -Infinity;
		for (let k = 2; k < g.pos.length; k += 3) {
			zMin = Math.min(zMin, g.pos[k]);
			zMax = Math.max(zMax, g.pos[k]);
		}
		expect(zMin).toBeGreaterThanOrEqual(s.band); // never inside the bunch
		expect(zMax - zMin).toBeGreaterThan(0.03); // has body
	});

	for (const mirror of [false, true]) {
		it(`shows clearly at the tie on the stage (mirror ${mirror})`, () => {
			for (const yaw of [0, 0.5, -0.6]) {
				const { hits, stemCols } = bowCells({ cols: 120, rows: 70, yaw }, mirror);
				expect(hits.length).toBeGreaterThan(150);
				const rows = hits.map((h) => h[0]);
				const meanR = rows.reduce((a, b) => a + b, 0) / rows.length;
				// Tie sits in the lower part of the frame, below the heads.
				expect(meanR).toBeGreaterThan(70 * 0.55);
				expect(meanR).toBeLessThan(70 * 0.95);
				const meanC = hits.reduce((a, h) => a + h[1], 0) / hits.length;
				const stemC = stemCols.reduce((a, b) => a + b, 0) / stemCols.length;
				expect(Math.abs(meanC - stemC)).toBeLessThan(14);
			}
		});
	}

	it('fills the knot-framed sketch preview', () => {
		const { hits, cells } = bowCells({ cols: 90, rows: 46, yaw: 0.2, zoom: 2, zoomAt: 0.1, pitch: 0.04, fill: densityFor(90) / 1.7 });
		expect(hits.length / cells).toBeGreaterThan(0.2);
		const meanR = hits.reduce((a, h) => a + h[0], 0) / hits.length;
		expect(Math.abs(meanR - 23)).toBeLessThan(8); // centred on the knot
	});
});

/** FNV-1a over the raw float bits of a group's positions and normals. */
function fnv(g: { pos: Float32Array; nor: Float32Array }): string {
	let h = 0x811c9dc5;
	for (const arr of [g.pos, g.nor]) {
		for (const u of new Uint32Array(arr.buffer, arr.byteOffset, arr.length)) {
			h ^= u;
			h = Math.imul(h, 0x01000193) >>> 0;
		}
	}
	return h.toString(16);
}

describe('drawn bow geometry (pinned across the drawnPuffGroup refactor)', () => {
	it('is byte-for-byte what it was', () => {
		const out: string[] = [];
		for (const mirror of [false, true]) {
			for (const d of [60, 120, 200]) {
				const drawn = compactBow([blob()], ['3fa9ff'], mirror)!;
				const s = buildScene3(flowers, densityFor(d), undefined, { bow: 'drawn', drawn });
				const g = s.groups.find((x) => x.sid === SID_DRAWN_BOW)!;
				out.push(`${mirror}/${d}:${g.pos.length}:${fnv(g)}`);
			}
		}
		expect(out).toEqual(['false/60:792:e13e9931', 'false/120:894:3703bf05', 'false/200:2448:e6a79296', 'true/60:804:11ccf529', 'true/120:906:4a7118b6', 'true/200:2496:d6495245']);
	});
});
