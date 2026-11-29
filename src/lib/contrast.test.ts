import { describe, expect, it } from 'vitest';
import { BACKDROPS } from './backdrop';
import { contrastRatio, inkFor, MIN_CONTRAST_DARK, MIN_CONTRAST_LIGHT } from './contrast';
import { PETAL, STEM } from './palette';

function hue(rgb: number): number {
	const r = ((rgb >> 16) & 255) / 255;
	const g = ((rgb >> 8) & 255) / 255;
	const b = (rgb & 255) / 255;
	const mx = Math.max(r, g, b);
	const mn = Math.min(r, g, b);
	const d = mx - mn;
	if (d < 0.08) return NaN;
	const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
	return h * 60;
}

// A spread of glyph colours: palette inks, shaded variants and greys.
const samples: number[] = [];
for (const p of Object.values(PETAL)) for (const h of [p.bright, p.mid, p.dim]) samples.push(parseInt(h.slice(1), 16));
for (const h of Object.values(STEM)) samples.push(parseInt(h.slice(1), 16));
for (let i = 0; i < 400; i++) samples.push(((i * 2654435761) >>> 0) & 0xffffff);
for (const k of [0.2, 0.5, 0.8, 1]) for (const base of [0xff5b2e, 0x46d464, 0xf1e9dc, 0xffd23f, 0x3fa9ff, 0xd77bff]) {
	const f = (c: number) => Math.round(c * k);
	samples.push((f((base >> 16) & 255) << 16) | (f((base >> 8) & 255) << 8) | f(base & 255));
}

describe('backdrop contrast', () => {
	it('leaves the default black stages exactly as authored', () => {
		for (const hex of ['0b0e14', '14110f']) {
			const ink = inkFor(hex);
			expect(ink.mode).toBe('none');
			for (const s of samples) expect(ink.rgb(s)).toBe(s);
		}
	});

	for (const b of BACKDROPS) {
		it(`every glyph colour clears the minimum contrast on ${b.name} (#${b.hex})`, () => {
			const bg = parseInt(b.hex, 16);
			const ink = inkFor(b.hex);
			if (ink.mode === 'none') return;
			const min = ink.mode === 'darken' ? MIN_CONTRAST_LIGHT : MIN_CONTRAST_DARK;
			let worst = Infinity;
			for (const s of samples) worst = Math.min(worst, contrastRatio(ink.rgb(s), bg));
			expect(worst).toBeGreaterThanOrEqual(min);
		});
	}

	it('keeps hues on light and coloured backdrops', () => {
		for (const hex of ['cfe5ff', 'f1e9dc', '0c1a3a', 'd7ff3d']) {
			const ink = inkFor(hex);
			for (const s of [0xff5b2e, 0x46d464, 0x3fa9ff, 0xffd23f, 0xd77bff]) {
				const h0 = hue(s);
				const h1 = hue(ink.rgb(s));
				if (Number.isNaN(h1)) continue;
				const dh = Math.min(Math.abs(h0 - h1), 360 - Math.abs(h0 - h1));
				expect(dh).toBeLessThan(16);
			}
		}
	});

	it('keeps shading order (darker stays darker)', () => {
		for (const hex of ['cfe5ff', '0e2a1d', 'ff5b2e']) {
			const ink = inkFor(hex);
			const dim = ink.rgb(0x7a2c16);
			const lit = ink.rgb(0xff5b2e);
			const lum = (v: number) => contrastRatio(v, 0);
			expect(lum(lit)).toBeGreaterThanOrEqual(lum(dim));
		}
	});

	it('handles any custom colour (sampled hue/light sweep)', () => {
		for (let h = 0; h < 360; h += 30) for (let l = 0.05; l < 1; l += 0.1) {
			const v = hslToInt(h, 0.6, l);
			const ink = inkFor(v);
			if (ink.mode === 'none') continue;
			const min = ink.mode === 'darken' ? MIN_CONTRAST_LIGHT : MIN_CONTRAST_DARK;
			for (const s of samples.slice(0, 120)) expect(contrastRatio(ink.rgb(s), v)).toBeGreaterThanOrEqual(min - 0.01);
		}
	});
});

function hslToInt(h: number, s: number, l: number): number {
	const a = s * Math.min(l, 1 - l);
	const f = (n: number) => {
		const k = (n + h / 30) % 12;
		return Math.round((l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255);
	};
	return (f(0) << 16) | (f(8) << 8) | f(4);
}

describe('light backdrops stay vivid, not grey', () => {
	const hsl = (rgb: number) => {
		const r = ((rgb >> 16) & 255) / 255;
		const g = ((rgb >> 8) & 255) / 255;
		const b = (rgb & 255) / 255;
		const mx = Math.max(r, g, b);
		const mn = Math.min(r, g, b);
		const l = (mx + mn) / 2;
		const s = mx === mn ? 0 : (mx - mn) / (1 - Math.abs(2 * l - 1));
		return { s, l };
	};
	for (const hex of ['cfe5ff', 'f1e9dc', 'ffd9e2', 'd5e4cc', 'b8f5d8', 'd7ff3d', 'ffa64d', 'ff8fc7']) {
		it(`petal inks keep strong saturation on #${hex} and reach 4.5:1`, () => {
			const ink = inkFor(hex);
			expect(ink.mode).toBe('darken');
			const bg = parseInt(hex, 16);
			for (const p of Object.values(PETAL)) {
				for (const c of [p.bright, p.mid]) {
					const src = parseInt(c.slice(1), 16);
					const chroma = Math.max((src >> 16) & 255, (src >> 8) & 255, src & 255) - Math.min((src >> 16) & 255, (src >> 8) & 255, src & 255);
					if (chroma < 60) continue; // whites / greys stay neutral
					const out = ink.rgb(src);
					expect(contrastRatio(out, bg)).toBeGreaterThanOrEqual(4.5);
					expect(hsl(out).s).toBeGreaterThan(0.45);
				}
			}
		});
	}
});
