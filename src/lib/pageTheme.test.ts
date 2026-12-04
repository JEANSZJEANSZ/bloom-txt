import { describe, expect, it } from 'vitest';
import { BACKDROPS } from './backdrop';
import { contrastRatio } from './contrast';
import { CLASSIC_THEME, pageTheme, themeVars } from './pageTheme';

const int = (h: string) => parseInt(h.replace('#', ''), 16);
/** Composite an rgba() over a solid colour. */
function over(rgba: string, bg: number): number {
	const m = rgba.match(/rgba\((\d+),(\d+),(\d+),([\d.]+)\)/)!;
	const a = Number(m[4]);
	const ch = (i: number, s: number) => Math.round(Number(m[i]) * a + ((bg >> s) & 255) * (1 - a));
	return (ch(1, 16) << 16) | (ch(2, 8) << 8) | ch(3, 0);
}

const CUSTOM = ['ffffff', '000000', 'ffff00', '7a3cff', '0b1a3a', '808080'];

describe('receiver page theme from the backdrop', () => {
	it('no backdrop / default near-black keeps the classic look', () => {
		expect(pageTheme(undefined)).toBeNull();
		expect(pageTheme('')).toBeNull();
		expect(pageTheme('0b0e14')).toBeNull();
		expect(pageTheme('14110f')).toBeNull();
		expect(pageTheme('000000')).toBeNull();
		expect(themeVars(null)).toBe('');
		expect(CLASSIC_THEME.accent).toBe('#ff5b2e');
	});

	for (const hex of [...BACKDROPS.map((b) => b.hex), ...CUSTOM]) {
		it(`#${hex}: every UI role is readable`, () => {
			const t = pageTheme(hex);
			if (!t) return; // classic
			const bg = int(t.bg);
			expect(t.bg).toBe(`#${hex}`);
			expect(contrastRatio(int(t.fg), bg)).toBeGreaterThanOrEqual(4.5);
			expect(contrastRatio(int(t.fgSoft), bg)).toBeGreaterThanOrEqual(4.5);
			expect(contrastRatio(int(t.fgFaint), bg)).toBeGreaterThanOrEqual(3);
			expect(contrastRatio(int(t.accent), bg)).toBeGreaterThanOrEqual(3);
			expect(contrastRatio(int(t.hl), bg)).toBeGreaterThanOrEqual(4.5);
			expect(contrastRatio(int(t.accentInk), int(t.accent))).toBeGreaterThanOrEqual(4.5);
			expect(contrastRatio(int(t.chipInk), int(t.chip))).toBeGreaterThanOrEqual(4.5);
			// Letter card body text.
			expect(contrastRatio(int(t.cardInk), int(t.card))).toBeGreaterThanOrEqual(4.5);
			// Glass panels (cassette, skip, top bar) composite over the page.
			expect(contrastRatio(int(t.fg), over(t.glass, bg))).toBeGreaterThanOrEqual(4.5);
			expect(contrastRatio(int(t.fg), over(t.bar, bg))).toBeGreaterThanOrEqual(4.5);
			// Light paper → dark ink UI; dark → light UI.
			expect(t.light).toBe(contrastRatio(0, bg) > contrastRatio(0xffffff, bg) ? true : t.light);
			expect(themeVars(t)).toContain(`--pg-bg:#${hex}`);
		});
	}

	it('light backdrops get dark ink, dark ones light ink', () => {
		for (const hex of ['f1e9dc', 'ffffff', 'ffff00', 'cfe5ff']) expect(pageTheme(hex)!.light).toBe(true);
		for (const hex of ['0c1a3a', '2b0f30', '0e2a1d', '0b1a3a']) expect(pageTheme(hex)!.light).toBe(false);
	});
});
