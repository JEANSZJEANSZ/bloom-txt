import { describe, expect, it } from 'vitest';
import { sampleGift } from './defaults';
import { cleanHex } from './hexInput';
import { isHexColor, petalOf, PETAL, tonesFromHex } from './palette';
import { resolveFlowerColors } from './flowerColors';
import { ribbonTone } from './ribbon';
import { decodeGift, encodeGift, fromPayload, giftsEqual, toPayload } from './share';
import { renderBouquet } from './render';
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
		gift.flowers = gift.flowers.map((f, i) => (i === 0 ? { ...f, color: '#12ab9f' } : f));
		gift.ribbon = '#7744ee';
		const p = toPayload(gift);
		expect(p.f[0][1]).toBe('12ab9f');
		expect(p.b).toBe('7744ee');
		const back = decodeGift(encodeGift(gift))!;
		expect(back.flowers[0].color).toBe('#12ab9f');
		expect(back.ribbon).toBe('#7744ee');
		expect(giftsEqual(gift, back)).toBe(true);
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
});
