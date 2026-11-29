import { describe, expect, it } from 'vitest';
import {
	compactStrokes,
	customMesh,
	CUSTOM_BASE,
	decodeCustom,
	encodeCustom,
	MAX_CUSTOM_POINTS,
	PAD_MAX,
	customRetroFrames,
	type CustomFlower,
} from './customFlower';
import { OPEN_KEYS } from './flora3d';
import { DEFAULT_FLOWERS, sampleGift } from './defaults';
import { renderBouquet } from './render';
import { renderBouquet as renderRetro } from './renderRetro';
import { decodeGift, encodeGift, fromPayload, toPayload } from './share';
import type { Gift, Placement } from './types';
import { frameCount } from './flowers';

/** A teardrop petal from the centre up to the top of the pad, densely sampled like a real pointer stroke. */
export function petalStroke(n = 400, wobble = 0, width = 9): [number, number][] {
	const c = PAD_MAX / 2;
	const pts: [number, number][] = [];
	for (let i = 0; i < n; i++) {
		const t = (i / (n - 1)) * Math.PI * 2;
		const y = c - 28 * (0.5 - 0.5 * Math.cos(t));
		const x = c + width * Math.sin(t) * Math.sin(t / 2) + wobble * Math.sin(i * 1.7);
		pts.push([x, y]);
	}
	return pts;
}

export function sketch(sym = 6, petal = 'ff6cc0', center = 'ffc53d'): CustomFlower {
	return { sym, petal, center, strokes: compactStrokes([petalStroke(400, 0.4)]) };
}

function placement(c: CustomFlower, t?: Placement['t']): Placement {
	return { id: CUSTOM_BASE, color: 'pink', custom: c, ...(t ? { t } : {}) };
}

describe('hand-drawn flower sketch', () => {
	it('simplifies and quantises strokes under the point cap', () => {
		const raw = Array.from({ length: 5 }, (_, k) => petalStroke(600, 1.5 + k));
		const s = compactStrokes(raw);
		const total = s.reduce((n, st) => n + st.length / 2, 0);
		expect(total).toBeGreaterThan(10);
		expect(total).toBeLessThanOrEqual(MAX_CUSTOM_POINTS);
		for (const st of s) for (const v of st) expect(Number.isInteger(v) && v >= 0 && v <= PAD_MAX).toBe(true);
	});

	it('round-trips through the compact tuple', () => {
		const c = sketch(7, 'a0e0ff', '402010');
		const back = decodeCustom(JSON.parse(JSON.stringify(encodeCustom(c))));
		expect(back).toEqual(c);
	});

	it('rejects malformed sketches', () => {
		expect(decodeCustom(null)).toBeNull();
		expect(decodeCustom([6, 'zzz', 'ffffff', 'ab'])).toBeNull();
		expect(decodeCustom([2, 'ffffff', 'ffffff', 'abcd'])).toBeNull();
		expect(decodeCustom([6, 'ffffff', 'ffffff', ''])).toBeNull();
		expect(decodeCustom([6, 'ffffff', 'ffffff', 'a!'])).toBeNull();
	});
});

describe('hand-drawn flower mesh', () => {
	it('keeps one point order across every bloom keyframe and opens from a bud', () => {
		for (const sym of [0, 3, 6, 12]) {
			const m = customMesh(sketch(sym), 0.012);
			expect(m.count).toBeGreaterThan(200);
			expect(m.pos).toHaveLength(OPEN_KEYS);
			for (const P of m.pos) expect(P.length).toBe(m.count * 3);
			const spread = (P: Float32Array) => {
				let r = 0;
				for (let i = 0; i < P.length; i += 3) r = Math.max(r, Math.hypot(P[i], P[i + 2]));
				return r;
			};
			const bud = spread(m.pos[0]);
			const open = spread(m.pos[OPEN_KEYS - 1]);
			expect(open).toBeGreaterThan(bud * 2);
			expect(open).toBeGreaterThan(0.18);
			expect(open).toBeLessThan(0.36);
			for (const N of m.nor) for (let i = 0; i < N.length; i += 3) expect(Math.abs(Math.hypot(N[i], N[i + 1], N[i + 2]) - 1)).toBeLessThan(1e-3);
		}
	});

	it('makes one petal per symmetry step', () => {
		// Count angular runs of petal points around the open flower.
		for (const sym of [4, 9]) {
			const narrow = { sym, petal: 'ffffff', center: 'ffc53d', strokes: compactStrokes([petalStroke(400, 0, 3.5)]) };
			const m = customMesh(narrow, 0.01);
			const P = m.pos[OPEN_KEYS - 1];
			const bins = new Uint8Array(72);
			for (let i = 0; i < m.count; i++) {
				const x = P[i * 3];
				const z = P[i * 3 + 2];
				if (Math.hypot(x, z) < 0.17) continue;
				const a = Math.atan2(x, z);
				bins[Math.floor(((a + Math.PI) / (2 * Math.PI)) * 72) % 72] = 1;
			}
			let runs = 0;
			for (let i = 0; i < 72; i++) if (bins[i] && !bins[(i + 71) % 72]) runs++;
			expect(runs).toBe(sym);
		}
	});

	it('gives retro sprites the same frame count as the base flower', () => {
		const frames = customRetroFrames(sketch(5), frameCount(CUSTOM_BASE));
		expect(frames).toHaveLength(frameCount(CUSTOM_BASE));
		expect(frames[frames.length - 1].art.join('').replace(/\s/g, '').length).toBeGreaterThan(20);
	});
});

describe('hand-drawn flowers in the bouquet', () => {
	const flowers: Placement[] = [
		...DEFAULT_FLOWERS.slice(0, 8),
		placement(sketch(6)),
		placement(sketch(0, '7cbcff', 'ffffff'), { x: 0.1, y: 0.15, s: 1.3 }),
		...DEFAULT_FLOWERS.slice(8, 11),
	];

	it('keeps stems behind petals at every angle', () => {
		for (let k = 0; k < 8; k++) {
			const yaw = (k * Math.PI) / 4;
			const r = renderBouquet({ flowers, complete: true, yaw, particles: false, sway: false, cols: 200, rows: 120, _depth: true });
			for (let y = 0; y < 120; y++) {
				for (let x = 0; x < 200; x++) {
					const i = y * 200 + x;
					const flz = r.flowerDepth![i];
					if (flz === -Infinity) continue;
					const cell = r.grid[y][x];
					if (flz > r.depth![i] + 0.02 && cell && (cell.kind === 'stem' || cell.kind === 'leaf')) {
						expect.fail(`yaw=${yaw} cell ${x},${y}: flower lost to ${cell.kind}`);
					}
				}
			}
		}
	});

	it('draws the custom heads in 3D and retro, with a selection outline', () => {
		const a = renderBouquet({ flowers, complete: true, yaw: 0.3, cols: 160, rows: 100 });
		const b = renderBouquet({ flowers, complete: true, yaw: 0.3, cols: 160, rows: 100, selected: 9 });
		const outline = (g: typeof a.grid) => g.flat().filter((c) => c?.color === '#d7ff3d').length;
		expect(outline(a.grid)).toBe(0);
		expect(outline(b.grid)).toBeGreaterThan(10);
		expect(a.heads).toHaveLength(flowers.length);
		const r = renderRetro({ flowers, complete: true, yaw: 0.3, cols: 120, rows: 60 });
		expect(r.grid.flat().filter((c) => c?.kind === 'flower').length).toBeGreaterThan(100);
	});

	it('grows a freshly added flower from a bud', () => {
		const open = renderBouquet({ flowers, complete: true, yaw: 0.3, cols: 160, rows: 100, _depth: true });
		const bud = renderBouquet({ flowers, complete: true, yaw: 0.3, cols: 160, rows: 100, _depth: true, bloomIn: [{ index: 8, t: 0.1 }] });
		const count = (r: typeof open) => {
			let n = 0;
			// pickFlower ids are per last render; count via selection outline instead.
			for (const row of r.grid) for (const c of row) if (c?.kind === 'flower') n++;
			return n;
		};
		expect(count(bud)).toBeLessThan(count(open));
	});
});

describe('share link: hand-drawn flowers, placement, background', () => {
	const c1 = sketch(6);
	const c2 = sketch(0, '7cbcff', 'ffffff');
	const gift: Gift = {
		...sampleGift(),
		flowers: [
			...DEFAULT_FLOWERS.slice(0, 4),
			placement(c1),
			placement(c1, { x: -0.2, s: 0.8 }),
			placement(c2, { y: 0.1, r: Math.PI / 2 }),
			{ ...DEFAULT_FLOWERS[5], t: { x: 0.05, z: -0.1, s: 1.25 } },
		],
		bg: '1a2b3c',
	};

	it('round-trips custom flowers, hand placement and background', () => {
		const back = decodeGift(encodeGift(gift))!;
		expect(back.bg).toBe('1a2b3c');
		expect(back.flowers).toHaveLength(8);
		expect(back.flowers[4].custom).toEqual(c1);
		expect(back.flowers[5].custom).toEqual(c1);
		expect(back.flowers[5].t).toEqual({ x: -0.2, s: 0.8 });
		expect(back.flowers[6].custom).toEqual(c2);
		expect(back.flowers[6].t?.y).toBeCloseTo(0.1);
		expect(back.flowers[6].t?.r).toBeCloseTo(Math.PI / 2);
		expect(back.flowers[7].t).toEqual({ x: 0.05, z: -0.1, s: 1.25 });
		// Identical sketches are pooled once.
		expect(toPayload(gift).cf).toHaveLength(2);
	});

	it('caps distinct hand-drawn flowers at three', () => {
		const many: Gift = { ...gift, flowers: [0, 1, 2, 3, 4].map((k) => placement(sketch(3 + k))) };
		const p = toPayload(many);
		expect(p.cf).toHaveLength(3);
		expect(decodeGift(encodeGift(many))!.flowers).toHaveLength(3);
	});

	it('keeps old links working and old-style payloads unchanged', () => {
		const old = sampleGift();
		const p = toPayload(old);
		expect(p.cf).toBeUndefined();
		expect(p.bg).toBeUndefined();
		expect(p.f.every((t) => t.length === 2)).toBe(true);
		// A legacy payload object (pairs only) decodes as before.
		const legacy = fromPayload({ v: 1, f: [['rose', 'red'], ['daisy', 'white']], t: 'a', s: 'b', n: '', m: 'hi', o: 'love' });
		expect(legacy.flowers).toEqual([
			{ id: 'rose', color: 'red' },
			{ id: 'daisy', color: 'white' },
		]);
		// Unknown custom refs, bad background, junk transforms are dropped safely.
		const junk = fromPayload({
			v: 1,
			f: [['~4', 'pink'], ['rose', 'red', 9999, 'x' as unknown as number], ['nope', 'red']],
			t: '',
			s: '',
			n: '',
			m: '',
			o: 'love',
			bg: 'not-a-colour',
			cf: [[6, 'ffffff', 'ffffff', '!!']],
		});
		expect(junk.flowers).toEqual([{ id: 'rose', color: 'red', t: { x: 0.8 } }]);
		expect(junk.bg).toBeUndefined();
	});

	it('keeps gift links a reasonable length with three full sketches', () => {
		const base = encodeGift(sampleGift()).length;
		const busy = (k: number) => ({
			sym: k ? 0 : 5,
			petal: 'ff8ad4',
			center: 'ffc53d',
			strokes: compactStrokes([Array.from({ length: 900 }, (_, i) => [32 + 30 * Math.sin(i * 0.05 + k) * Math.cos(i * 0.013), 32 + 30 * Math.cos(i * 0.071 + k)] as [number, number])]),
		});
		const full: Gift = { ...sampleGift(), flowers: [...sampleGift().flowers.slice(0, 10), placement(busy(0)), placement(busy(1)), placement(busy(2))], bg: '20102a' };
		const len = encodeGift(full).length;
		console.info(`TOKEN base=${base} full3sketches=${len}`);
		expect(len).toBeLessThan(base + 2000);
	});
});

describe('studio stage grid', () => {
	it('keeps a wide desktop stage well under the old 260x164 cell count', async () => {
		const { stageGrid } = await import('./motion');
		const g = stageGrid(100, 1060, 820, '3d');
		expect(g.cols).toBeGreaterThanOrEqual(200);
		expect(g.cols * g.rows).toBeLessThan(260 * 164 * 0.6);
		const phone = stageGrid(100, 390, 470, '3d');
		expect(phone.cols).toBeGreaterThanOrEqual(96);
		expect(stageGrid(0, 1060, 820, '3d').cols).toBeLessThan(g.cols);
		expect(stageGrid(100, 1060, 820, 'retro').cols).toBeLessThanOrEqual(150);
	});
});

describe('stage backdrop', () => {
	it('flags light backdrops for darker ink and round-trips the picker colours', async () => {
		const { stageBg } = await import('./draw');
		const { hslHex, hexHsl, bgOf, DEFAULT_BG } = await import('./backdrop');
		expect(stageBg().light).toBe(false);
		expect(stageBg('f1e9dc').light).toBe(true);
		expect(stageBg('nope').css).toBe(`#${DEFAULT_BG}`);
		expect(bgOf('ZZZ')).toBe(DEFAULT_BG);
		const hex = hslHex(200, 0.6, 0.3);
		const back = hexHsl(hex);
		expect(Math.abs(back.h - 200)).toBeLessThan(2);
		expect(Math.abs(back.l - 0.3)).toBeLessThan(0.01);
	});
});
