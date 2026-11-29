import { describe, expect, it } from 'vitest';
import { sampleGift } from './defaults';
import { cleanHex } from './hexInput';
import { isHexColor, petalOf, PETAL, tonesFromHex } from './palette';
import { resolveFlowerColors } from './flowerColors';
import { ribbonTone } from './ribbon';
import { decodeGift, encodeGift, fromPayload, giftsEqual, toPayload } from './share';
import { renderBouquet } from './render';
import { DEFAULT_FLOWERS } from './defaults';
import { buildScene3 } from './bouquet3d';
import { paintOf } from './palette';
import { tintCustom, type CustomFlower } from './customFlower';
import { decodeDress, encodeDress } from './dress';
import type { Gift } from './types';

describe('free colours', () => {
	it('reads typed hex', () => {
		expect(cleanHex('#FF8800')).toBe('ff8800');
		expect(cleanHex(' f80 ')).toBe('ff8800');
		expect(cleanHex('#12345')).toBeNull();
		expect(cleanHex('zzzzzz')).toBeNull();
	});

	it('builds bright / mid / dim from any hex and keeps presets intact', () => {
		const t = tonesFromHex('#3366cc');
		expect(t.mid).toBe('#3366cc');
		expect(t.bright).not.toBe(t.mid);
		expect(t.dim).not.toBe(t.mid);
		expect(petalOf('red')).toBe(PETAL.red);
		expect(isHexColor('#3366cc')).toBe(true);
		expect(isHexColor('#3366CC')).toBe(false);
		expect(resolveFlowerColors('rose', '#3366cc')[1]).toBe('#3366cc');
		expect(ribbonTone('#3366cc').mid).toBe('#3366cc');
		expect(ribbonTone('pink').mid).toBe('#ff9cc8');
	});

	it('round-trips free flower + bow colours compactly in gift links', () => {
		const gift: Gift = sampleGift();
		const c0 = gift.flowers[0].color;
		gift.flowers = gift.flowers.map((f, i) => (i === 0 ? { ...f, paint: '#12ab9f' } : i === 1 ? { ...f, paint: 'blue' } : f));
		gift.ribbon = '#7744ee';
		const p = toPayload(gift);
		expect(p.f[0][1]).toBe(`${c0}-12ab9f`);
		expect(p.f[1][1]).toBe(`${gift.flowers[1].color}-blue`);
		expect(p.b).toBe('7744ee');
		const back = decodeGift(encodeGift(gift))!;
		expect(back.flowers[0].color).toBe(c0);
		expect(back.flowers[0].paint).toBe('#12ab9f');
		expect(back.flowers[1].paint).toBe('blue');
		expect(back.ribbon).toBe('#7744ee');
		expect(giftsEqual(gift, back)).toBe(true);
	});

	it('opens links from the first free-colour build (bare hex colour)', () => {
		const g = fromPayload({ v: 1, f: [['rose', '12ab9f']], c: [], l: { to: '', from: '', note: '', o: 'love' } } as never);
		expect(g.flowers[0].color).toBe('#12ab9f');
	});

	it('still opens older links with preset names', () => {
		const old = fromPayload({ v: 1, f: [['rose', 'red'], ['tulip', 'nope']], c: [], l: { to: '', from: '', note: '', o: 'love' } } as never);
		expect(old.flowers).toHaveLength(1);
		expect(old.flowers[0].color).toBe('red');
	});

	it('renders a bouquet with a free colour using that colour', () => {
		const { grid } = renderBouquet({ flowers: [{ id: 'tulip', color: '#0050ff' }], tick: 0, complete: true });
		let blue = 0;
		let total = 0;
		for (const row of grid)
			for (const c of row) {
				if (c?.kind !== 'flower' || !c.color.startsWith('#')) continue;
				const v = parseInt(c.color.slice(1, 7), 16);
				total++;
				if ((v & 255) > ((v >> 16) & 255) + 40) blue++;
			}
		expect(total).toBeGreaterThan(10);
		expect(blue / total).toBeGreaterThan(0.6);
	});

	it('keeps free decoration / tails / paper colours in the dress codec', () => {
		const d = decodeDress(encodeDress({ bow2: 'a1b2c3', wrap: 'kraft', wrapC: '0f0f0f', deco: [{ id: 'heart', c: '123abc' }] } as never));
		expect(d?.bow2).toBe('a1b2c3');
		expect(d?.deco?.[0].c).toBe('123abc');
	});

	it('tints a drawn flower: petal exact, other inks follow', () => {
		const c: CustomFlower = { sym: 5, petal: 'ff6cc0', center: 'ffc53d', strokes: [[1, 2, 3, 4]], ink: ['ff6cc0', 'ff9ad8'] };
		const t = tintCustom(c, '3388ff');
		expect(t.petal).toBe('3388ff');
		expect(t.ink![0]).toBe('3388ff');
		expect(t.ink![1]).not.toBe('ff9ad8');
		expect(t.center).toBe(c.center);
	});

	/** Hue (deg) of the flower cells inside the selected flower's box. */
	function boxHues(flowers: Gift['flowers'], sel: number) {
		const r = renderBouquet({ flowers, complete: true, selected: sel });
		const box = r.selBox!;
		const hues: number[] = [];
		for (let y = box.r0; y < box.r1; y++)
			for (let x = box.c0; x < box.c1; x++) {
				const c = r.grid[y]?.[x];
				if (c?.kind !== 'flower') continue;
				const v = c.rgb ?? parseInt(c.color.slice(1, 7), 16);
				const R = ((v >> 16) & 255) / 255, G = ((v >> 8) & 255) / 255, B = (v & 255) / 255;
				const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
				if (mx - mn < 0.2) continue;
				let h = mx === R ? ((G - B) / (mx - mn)) % 6 : mx === G ? (B - R) / (mx - mn) + 2 : (R - G) / (mx - mn) + 4;
				hues.push((h * 60 + 360) % 360);
			}
		return hues;
	}

	it('a custom colour repaints the selected flower without moving the bouquet', () => {
		const sel = 1; // poppy, orange
		const before = boxHues(DEFAULT_FLOWERS, sel);
		const painted = DEFAULT_FLOWERS.map((f, i) => (i === sel ? { ...f, paint: '#00c8ff' as const } : f));
		const after = boxHues(painted, sel);
		const near = (hs: number[], h: number) => hs.filter((x) => Math.abs(((x - h + 540) % 360) - 180) < 25).length / Math.max(1, hs.length);
		expect(near(before, 193)).toBeLessThan(0.1);
		expect(near(after, 193)).toBeGreaterThan(0.3);
		expect(near(after, 28)).toBeLessThan(near(before, 28) * 0.6);
		// Same layout: every flower head sits where it did.
		const a = buildScene3(DEFAULT_FLOWERS, 0.05);
		const b = buildScene3(painted, 0.05);
		expect(b.flowers.map((f) => f.base)).toEqual(a.flowers.map((f) => f.base));
		expect(paintOf(painted[sel])).toBe('#00c8ff');
	});

	it('slider-style repeated recolours keep the layout fixed', () => {
		const a = buildScene3(DEFAULT_FLOWERS, 0.05);
		for (const hex of ['#ff0000', '#00ff00', '#0000ff', '#123456']) {
			const b = buildScene3(DEFAULT_FLOWERS.map((f, i) => (i === 3 ? { ...f, paint: hex as `#${string}` } : f)), 0.05);
			expect(b.flowers.map((f) => f.m)).toEqual(a.flowers.map((f) => f.m));
		}
	});
});

describe('free colours reach the renderer for dress parts', () => {
	const sig = (o: Partial<Parameters<typeof renderBouquet>[0]>) => {
		const r = renderBouquet({ flowers: DEFAULT_FLOWERS, complete: true, ...o });
		return r.grid.map((row) => row.map((c) => (c ? c.color : '.')).join('')).join('\n');
	};
	it('bow, tails, wrap paper and decoration colours all change the frame', () => {
		expect(sig({ ribbon: '#00ff66' })).not.toBe(sig({ ribbon: 'pink' }));
		expect(sig({ dress: { bow2: '00ff66' } })).not.toBe(sig({ dress: { bow2: 'ff0000' } }));
		expect(sig({ dress: { wrap: 'kraft', wrapC: '00ff66' } as never })).not.toBe(sig({ dress: { wrap: 'kraft', wrapC: 'ff0000' } as never }));
		expect(sig({ dress: { deco: [{ id: 'heart', c: '00ff66' }] } })).not.toBe(sig({ dress: { deco: [{ id: 'heart', c: 'ff0000' }] } }));
	});
});
