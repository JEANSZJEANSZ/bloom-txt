import { describe, expect, it } from 'vitest';
import { BACKDROPS } from './backdrop';
import { contrastRatio, deltaE, hueDiff, inkFor, MIN_CONTRAST_DARK, MIN_CONTRAST_LIGHT, MIN_RIM_CONTRAST, oklab } from './contrast';
import { paperPlan } from './draw';
import { renderBouquet } from './render';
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
		it(`outlines / text clear their contrast on ${b.name} (#${b.hex})`, () => {
			const bg = parseInt(b.hex, 16);
			const ink = inkFor(b.hex);
			if (ink.mode === 'none') return;
			let worst = Infinity;
			let worstText = Infinity;
			for (const s of samples) {
				worst = Math.min(worst, contrastRatio(ink.mode === 'paper' ? ink.rim(s) : ink.rgb(s), bg));
				worstText = Math.min(worstText, contrastRatio(ink.text(s), bg));
			}
			expect(worst).toBeGreaterThanOrEqual(ink.mode === 'paper' ? MIN_RIM_CONTRAST : MIN_CONTRAST_DARK);
			expect(worstText).toBeGreaterThanOrEqual(ink.mode === 'paper' ? MIN_CONTRAST_LIGHT : MIN_CONTRAST_DARK);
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
			const min = ink.mode === 'paper' ? MIN_RIM_CONTRAST : MIN_CONTRAST_DARK;
			for (const s of samples.slice(0, 120)) expect(contrastRatio(ink.mode === 'paper' ? ink.rim(s) : ink.rgb(s), v)).toBeGreaterThanOrEqual(min - 0.01);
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

/** Linear-light mix of two colours (a cell's tint block with its glyph ink on top). */
function mix(a: number, b: number, t: number): number {
	const L = (v: number) => {
		const c = v / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	};
	const S = (l: number) => Math.round((l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055) * 255);
	const ch = (s: number) => S(L((a >> s) & 255) * (1 - t) + L((b >> s) & 255) * t);
	return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}
/** Glyph strokes cover roughly this share of a cell. */
const GLYPH_COVER = 0.3;
const LIGHT = ['f1e9dc', 'ffd9e2', 'cfe5ff', 'd5e4cc', 'd7ff3d', 'ffffff', 'fff6d6', 'e8f0ff'];

describe('paper mode: light backdrops keep vivid, recognisable colour', () => {
	for (const hex of LIGHT) {
		it(`chosen colours stay themselves on #${hex} (OKLab ΔE, hue, lightness, chroma)`, () => {
			const ink = inkFor(hex);
			expect(ink.mode).toBe('paper');
			const bg = parseInt(hex, 16);
			for (const p of Object.values(PETAL)) {
				for (const c of [p.bright, p.mid]) {
					const src = parseInt(c.slice(1), 16);
					const cell = mix(ink.tint(src), ink.rgb(src), GLYPH_COVER);
					expect(deltaE(cell, src)).toBeLessThan(0.12);
					expect(hueDiff(ink.rgb(src), src)).toBeLessThan(6);
					const [L, a, b] = oklab(ink.rgb(src));
					const [, a0, b0] = oklab(src);
					const C0 = Math.hypot(a0, b0);
					if (C0 > 0.05) {
						// Mid lightness: never darkened toward black.
						expect(L).toBeGreaterThan(0.5);
						expect(L).toBeLessThan(0.9);
						// Chroma kept or boosted, not greyed.
						expect(Math.hypot(a, b)).toBeGreaterThan(C0 * 0.85);
					}
					// The outline (same hue) separates it from the paper.
					expect(contrastRatio(ink.rim(src), bg)).toBeGreaterThanOrEqual(MIN_RIM_CONTRAST);
					if (C0 > 0.05) expect(hueDiff(ink.rim(src), src)).toBeLessThan(8);
				}
			}
		});
	}

	it('whites and creams stay white but get a visible tinted outline', () => {
		for (const hex of LIGHT) {
			const ink = inkFor(hex);
			for (const w of [0xffffff, 0xf6f3ec, 0xfff4d6]) {
				expect(oklab(ink.rgb(w))[0]).toBeGreaterThan(0.9);
				const rim = ink.rim(w);
				expect(contrastRatio(rim, parseInt(hex, 16))).toBeGreaterThanOrEqual(MIN_RIM_CONTRAST);
				const [, a, b] = oklab(rim);
				expect(Math.hypot(a, b)).toBeGreaterThan(0.02); // tinted, not plain grey
			}
		}
	});

	it('shading moves within the hue (deeper / paler ink), not to black', () => {
		const ink = inkFor('f1e9dc');
		for (const p of Object.values(PETAL)) {
			const dim = parseInt(p.dim.slice(1), 16);
			const [L, a, b] = oklab(ink.rgb(dim));
			if (Math.hypot(...oklab(dim).slice(1) as [number, number]) < 0.05) continue;
			expect(L).toBeGreaterThan(0.45);
			expect(Math.hypot(a, b)).toBeGreaterThan(0.08);
			expect(oklab(ink.rgb(dim))[0]).toBeLessThanOrEqual(oklab(ink.rgb(parseInt(p.bright.slice(1), 16)))[0] + 1e-6);
		}
	});

	it('a rendered bouquet: every silhouette edge ≥ 3:1, each flower reads as its chosen colour', () => {
		for (const hex of ['f1e9dc', 'ffffff', 'cfe5ff']) {
			const bg = parseInt(hex, 16);
			const ink = inkFor(hex);
			for (const color of ['red', 'blue', 'yellow', 'purple', 'pink'] as const) {
				const flowers = [{ id: 'poppy', color }, { id: 'rose', color }, { id: 'daisy', color }] as never;
				const grid = renderBouquet({ flowers, cols: 120, rows: 60, complete: true, yaw: 0.3 }).grid;
				const plan = paperPlan(grid, ink);
				let rims = 0;
				const cells: number[] = [];
				for (let y = 0; y < grid.length; y++)
					for (let x = 0; x < grid[0].length; x++) {
						const cell = grid[y][x];
						const i = y * plan.cols + x;
						if (!cell || cell.kind !== 'flower') continue;
						if (plan.rim[i]) {
							rims++;
							expect(contrastRatio(plan.glyph[i], bg)).toBeGreaterThanOrEqual(MIN_RIM_CONTRAST);
						} else cells.push(mix(plan.block[i], plan.glyph[i], GLYPH_COVER));
					}
				expect(rims).toBeGreaterThan(20);
				expect(cells.length).toBeGreaterThan(50);
				// Average OKLab of the interior vs the chosen colour.
				const acc = [0, 0, 0];
				for (const c of cells) {
					const o = oklab(c);
					acc[0] += o[0];
					acc[1] += o[1];
					acc[2] += o[2];
				}
				const avg = acc.map((v) => v / cells.length);
				const want = oklab(parseInt(PETAL[color].mid.slice(1), 16));
				const dE = Math.hypot(avg[0] - want[0], avg[1] - want[1], avg[2] - want[2]);
				expect(dE, `${color} on #${hex}`).toBeLessThan(0.15);
			}
		}
	});
});
