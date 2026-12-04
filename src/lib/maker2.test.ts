import { describe, expect, it } from 'vitest';
import {
	compactStrokes,
	CUSTOM_BASE,
	customColors,
	customMesh,
	decodeCustom,
	encodeCustom,
	inkSlot,
	normalizeCustom,
	PAD_MAX,
	type CustomFlower,
} from './customFlower';
import { OPEN_KEYS, SLOT_COUNT } from './flora3d';
import { cleanDeco, cleanDress, DECO_IDS, DECO_META, decodeDress, encodeDress, settleDress, type DrawnDeco, type Dress } from './dress';
import { buildScene3, densityFor } from './bouquet3d';
import { buildDecos, DECO_SID } from './dress3d';
import { clampMove, DECO_MOVE_LIMIT } from './move3';
import { pickDeco, pickFlower, renderBouquet } from './render';
import { decodeGift, encodeGift } from './share';
import { sampleGift } from './defaults';
import legacy from './legacyToken.json';
import type { Gift, Placement } from './types';

function petal(width = 9, len = 28): [number, number][] {
	const c = PAD_MAX / 2;
	const pts: [number, number][] = [];
	for (let i = 0; i < 300; i++) {
		const t = (i / 299) * Math.PI * 2;
		pts.push([c + width * Math.sin(t) * Math.sin(t / 2), c - len * (0.5 - 0.5 * Math.cos(t))]);
	}
	return pts;
}
function blob(r: number, dx = 0): [number, number][] {
	const c = PAD_MAX / 2;
	return Array.from({ length: 40 }, (_, i) => {
		const a = (i / 39) * Math.PI * 2;
		return [c + dx + Math.cos(a) * r, c + Math.sin(a) * r] as [number, number];
	});
}

function multi(): CustomFlower {
	return {
		sym: 5,
		petal: 'ff6cc0',
		center: 'ffc53d',
		strokes: compactStrokes([petal(), petal(5, 18)]),
		ink: ['ff6cc0', '4da3ff'],
		core: compactStrokes([blob(20), blob(8, 4)], 90),
		coreInk: ['6b3a1f', 'ffd23d'],
		form: 'rose',
		layers: 3,
	};
}

const at = (c: CustomFlower): Placement => ({ id: CUSTOM_BASE, color: 'pink', custom: c });

describe('drawn flowers: colours, core, forms', () => {
	it('round-trips per-stroke colours, the drawn core and the form', () => {
		const c = normalizeCustom(multi());
		const t = JSON.parse(JSON.stringify(encodeCustom(c)));
		expect(t).toHaveLength(5);
		expect(decodeCustom(t)).toEqual(c);
	});

	it('keeps plain sketches as the original 4-tuple', () => {
		const c: CustomFlower = { sym: 6, petal: 'ff6cc0', center: 'ffc53d', strokes: compactStrokes([petal()]), ink: ['ff6cc0'] };
		expect(encodeCustom(c)).toHaveLength(4);
	});

	it('colours each stroke and core stroke separately in 3D', () => {
		const c = multi();
		const mesh = customMesh(c, 0.012);
		const cols = customColors(c);
		expect(cols.length).toBe(SLOT_COUNT + 4 * 4);
		const used = new Set<number>();
		for (const s of mesh.slot) used.add(s);
		// Two petal colours and two core colours all appear.
		for (let pi = 0; pi < 4; pi++) expect([0, 1, 2, 3].some((v) => used.has(inkSlot(pi) + v))).toBe(true);
		for (const s of used) expect(s).toBeLessThan(cols.length);
	});

	it('builds every form with one point order per keyframe and a sane budget', () => {
		for (const form of ['flat', 'rose', 'cup', 'spike'] as const) {
			for (const layers of [1, 3, 6]) {
				const m = customMesh({ ...multi(), form, layers }, 0.0095);
				expect(m.pos).toHaveLength(OPEN_KEYS);
				for (const P of m.pos) expect(P.length).toBe(m.count * 3);
				expect(m.count).toBeLessThan(9000);
				for (const P of m.pos) for (const v of P) expect(Number.isFinite(v)).toBe(true);
			}
		}
	});

	it('makes the lavender spike tall and the tulip cup narrow', () => {
		const extent = (P: Float32Array) => {
			let w = 0;
			let h = 0;
			for (let i = 0; i < P.length; i += 3) {
				w = Math.max(w, Math.hypot(P[i], P[i + 2]));
				h = Math.max(h, P[i + 1]);
			}
			return { w, h };
		};
		const spike = extent(customMesh({ ...multi(), form: 'spike', layers: 4 }, 0.012).pos[OPEN_KEYS - 1]);
		expect(spike.h).toBeGreaterThan(spike.w * 2);
		const flat = extent(customMesh({ ...multi(), form: 'flat', layers: 1 }, 0.012).pos[OPEN_KEYS - 1]);
		const cup = extent(customMesh({ ...multi(), form: 'cup', layers: 2 }, 0.012).pos[OPEN_KEYS - 1]);
		expect(cup.w).toBeLessThan(flat.w);
	});
});

describe('bouquet dress', () => {
	const dress: Dress = {
		bow: 'drawn',
		bow2: 'ffd23d',
		drawn: { strokes: compactStrokes([blob(14, 12)], 160), ink: ['e3142e'], mirror: true },
		wrap: 'kraft',
		deco: [
			{ id: 'tag', text: 'for you', x: 0.05 },
			{ id: 'butterfly', c: '4da3ff', s: 1.3 },
			{ id: 'pearls' },
			{ id: 'sparkle' },
			{ id: 'breath' },
			{ id: 'heart' },
			{ id: 'star' },
			{ id: 'streamer' },
		],
	};

	it('round-trips through the payload', () => {
		const back = decodeDress(JSON.parse(JSON.stringify(encodeDress(dress))));
		expect(back?.bow).toBe('drawn');
		expect(back?.wrap).toBe('kraft');
		expect(back?.deco).toHaveLength(8);
		expect(back?.deco?.[0].text).toBe('for you');
		expect(back?.deco?.[1]).toEqual({ id: 'butterfly', c: '4da3ff', s: 1.3 });
		expect(back?.drawn?.mirror).toBe(true);
	});

	it('rides along in the gift link and stays out of plain gifts', () => {
		const g: Gift = { ...sampleGift(), dress, flowers: [...sampleGift().flowers, at(multi())] };
		const back = decodeGift(encodeGift(g))!;
		expect(back.dress?.deco).toHaveLength(8);
		expect(back.flowers[back.flowers.length - 1].custom?.form).toBe('rose');
		expect(decodeGift(encodeGift(sampleGift()))!.dress).toBeUndefined();
	});

	it('decodes a gift link made before this update exactly as before', () => {
		const g = decodeGift(legacy.token)!;
		expect(g).not.toBeNull();
		expect(g.dress).toBeUndefined();
		expect(g.ribbon).toBe('gold');
		expect(g.flowers).toHaveLength(legacy.gift.flowers.length);
		const custom = g.flowers[g.flowers.length - 1].custom!;
		expect(custom).toEqual(legacy.gift.flowers[legacy.gift.flowers.length - 1].custom);
		expect(encodeGift(g)).toBe(legacy.token);
	});

	it('renders decorations that can be picked, with the tag lettering', () => {
		const out = renderBouquet({ flowers: sampleGift().flowers, complete: true, cols: 140, rows: 70, yaw: 0, dress });
		const text = out.grid.map((r) => r.map((c) => c?.ch ?? ' ').join('')).join('\n');
		expect(text).toContain('for');
		let found = -1;
		for (let r = 0; r < 70 && found < 0; r++) for (let c = 0; c < 140 && found < 0; c++) if (pickDeco(c, r, 0) >= 0) found = pickDeco(c, r, 0);
		expect(found).toBeGreaterThanOrEqual(0);
	});

	it('keeps the classic look identical when no dress is set', () => {
		const a = renderBouquet({ flowers: sampleGift().flowers, complete: true, cols: 100, rows: 50, yaw: 0.4 });
		const b = renderBouquet({ flowers: sampleGift().flowers, complete: true, cols: 100, rows: 50, yaw: 0.4, dress: {} });
		expect(JSON.stringify(b.grid)).toBe(JSON.stringify(a.grid));
	});

	it('tilts and zooms the preview camera', () => {
		const base = { flowers: [at(multi())], complete: true, focus: true, cols: 96, rows: 44, yaw: 0.3 };
		const a = renderBouquet(base);
		const b = renderBouquet({ ...base, pitch: 0.5, zoom: 1.4 });
		const filled = (g: typeof a.grid) => g.flat().filter(Boolean).length;
		expect(filled(b.grid)).toBeGreaterThan(0);
		expect(JSON.stringify(b.grid)).not.toBe(JSON.stringify(a.grid));
		expect(filled(b.grid)).toBeGreaterThan(filled(a.grid));
	});
});

describe('seed-packet previews', () => {
	it('a preview render (pick: false) does not clobber the stage pick map', () => {
		const flowers = sampleGift().flowers;
		const stage = renderBouquet({ flowers, cols: 80, rows: 48, complete: true, yaw: 0.3 });
		const head = stage.heads.find((h) => h.cx > 0 && h.cy > 0)!;
		const col = Math.round(head.cx);
		const row = Math.round(head.cy);
		const before = pickFlower(col, row, 3);
		expect(before).toBeGreaterThanOrEqual(0);
		// a tiny single-flower preview, like a seed packet card
		renderBouquet({ flowers: [{ id: 'rose', color: 'red' }], cols: 24, rows: 18, complete: true, pick: false });
		expect(pickFlower(col, row, 3)).toBe(before);
	});
	it('a preview render is never an empty grid', () => {
		for (const id of ['rose', 'lavender', 'daisy', 'sunflower']) {
			const out = renderBouquet({ flowers: [{ id, color: 'red' } as Placement], cols: 24, rows: 18, complete: true, pick: false });
			const ink = out.grid.flat().filter((c) => c && c.ch.trim()).length;
			expect(ink).toBeGreaterThan(20);
		}
	});
});

describe('free decorations and drawn charms', () => {
	const art = (): DrawnDeco => ({ strokes: compactStrokes([blob(14, 3)], 160), ink: ['e3142e'], mirror: false });
	const withArt = (deco: Dress['deco'], pool: DrawnDeco[] = [art()]): Dress => ({ art: pool, deco });

	it('round-trips a drawn charm and its pool; the index rides in the text slot', () => {
		const d = withArt([{ id: 'mine', art: 0, x: 0.3, s: 1.2 }]);
		const p = JSON.parse(JSON.stringify(encodeDress(d)));
		expect(p.dd).toHaveLength(1);
		expect(p.x[0][0]).toBe('m');
		expect(p.x[0][6]).toBe('~0');
		const back = decodeDress(p)!;
		expect(back.deco).toEqual([{ id: 'mine', art: 0, x: 0.3, y: 0, z: 0, s: 1.2 }].map((x) => cleanDeco(x)));
		expect(back.art).toEqual(d.art);
		const g: Gift = { ...sampleGift(), dress: d };
		expect(decodeGift(encodeGift(g))!.dress?.art).toEqual(d.art);
	});

	it('shares one pool entry between duplicates and prunes unused drawings', () => {
		const pool = [art(), { ...art(), ink: ['4da3ff'] }];
		const two = withArt([{ id: 'mine', art: 1 }, { id: 'mine', art: 1, x: 0.1 }], pool);
		const c = cleanDress(two)!;
		expect(c.art).toHaveLength(1);
		expect(c.art![0].ink).toEqual(['4da3ff']);
		expect(c.deco!.map((x) => x.art)).toEqual([0, 0]);
		expect(cleanDress(withArt([{ id: 'heart' }]))?.art).toBeUndefined();
		expect(settleDress(withArt([{ id: 'heart' }])).art).toBeUndefined();
		expect(settleDress(withArt([{ id: 'mine', art: 1 }], pool)).art).toHaveLength(1);
	});

	it('drops a drawn charm whose pool index is invalid, and old decoders skip it', () => {
		expect(cleanDress(withArt([{ id: 'mine', art: 5 }, { id: 'tag', text: 'hi' }]))?.deco).toEqual([{ id: 'tag', text: 'hi' }]);
		expect(cleanDress({ deco: [{ id: 'mine', art: 0 }] })).toBeUndefined();
		expect(decodeDress({ x: [['m', '', 0, 0, 0, 100, '~3']], dd: [] })).toBeUndefined();
		// An old reader only knows the other codes, so it just skips 'm'.
		const known = DECO_IDS.filter((k) => k !== 'mine').map((k) => DECO_META[k].code);
		expect(known).not.toContain('m');
	});

	it('keeps the legacy token byte-identical', () => {
		expect(encodeGift(decodeGift(legacy.token)!)).toBe(legacy.token);
	});

	it('lets decorations roam to 1.6 while flowers stay at 0.8', () => {
		const d = cleanDress({ deco: [{ id: 'tag', x: 1.6, y: -1.6, z: 3 }] })!;
		expect(d.deco![0]).toMatchObject({ x: 1.6, y: -1.6, z: 1.6 });
		const back = decodeDress(JSON.parse(JSON.stringify(encodeDress(d))))!;
		expect(back.deco![0]).toMatchObject({ x: 1.6, y: -1.6, z: 1.6 });
		expect(clampMove(2)).toBe(0.8);
		expect(clampMove(2, DECO_MOVE_LIMIT)).toBe(1.6);
	});

	it('draws no string from the tie to a tag or charm', () => {
		const scene = buildScene3(sampleGift().flowers, densityFor(120), undefined, undefined);
		const knot = { x: 0, y: scene.tie.y, z: scene.band + 0.02 };
		for (const id of ['tag', 'heart', 'star'] as const) {
			const b = buildDecos(scene, [{ id, x: 1.2 }], densityFor(120));
			const g = b.groups[0];
			let nearest = Infinity;
			let farthest = 0;
			for (let k = 0; k < g.pos.length; k += 3) {
				const dd = Math.hypot(g.pos[k] - knot.x, g.pos[k + 1] - knot.y, g.pos[k + 2] - knot.z);
				nearest = Math.min(nearest, dd);
				farthest = Math.max(farthest, Math.hypot(g.pos[k] - b.homes[0].x - 1.2, g.pos[k + 1] - b.homes[0].y, g.pos[k + 2] - b.homes[0].z));
			}
			expect(nearest).toBeGreaterThan(0.9);
			expect(farthest).toBeLessThan(0.2); // everything stays on the item
		}
	});

	it('builds its own pickable group for a drawn charm', () => {
		const scene = buildScene3(sampleGift().flowers, densityFor(120), undefined, undefined);
		const b = buildDecos(scene, [{ id: 'heart' }, { id: 'mine', art: 0 }], densityFor(120), [art()]);
		expect(b.groups).toHaveLength(2);
		expect(b.groups[1].sid).toBe(DECO_SID + 1);
		expect(b.groups[1].pos.length).toBeGreaterThan(30);
	});
});
