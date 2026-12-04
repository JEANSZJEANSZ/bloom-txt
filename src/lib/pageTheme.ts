/**
 * Page theme from a gift's backdrop (OKLCH). The receiver page, its top bar,
 * cassette, letter card and buttons all take their colours from the backdrop
 * so the bouquet panel feels continuous with the page:
 *   - dark backdrops → the page is that colour, UI in light ink tinted by its hue;
 *   - light backdrops → the page is that paper, UI in deep same-hue ink.
 * Text roles are solved for contrast (fg / soft ≥ 4.5:1, faint ≥ 3:1, accent ≥ 3:1).
 * No backdrop (or the default near-black ones) → null: the classic look.
 */
import { contrastRatio, fromOklch, isDefaultDark, oklab, relLum } from './contrast';

export type PageTheme = {
	light: boolean;
	bg: string;
	bgHi: string;
	bgLo: string;
	dot: string;
	fg: string;
	fgSoft: string;
	fgFaint: string;
	accent: string;
	/** Text on an accent-filled button. */
	accentInk: string;
	hl: string;
	chip: string;
	chipInk: string;
	card: string;
	cardInk: string;
	bar: string;
	glass: string;
	glassLine: string;
	frame: string;
	titleShadow: string;
};

/** The classic receiver colours (also the CSS fallbacks). */
export const CLASSIC_THEME: PageTheme = {
	light: false,
	bg: '#0e0c0b',
	bgHi: '#1d1815',
	bgLo: '#0e0c0b',
	dot: 'rgba(241,233,220,0.07)',
	fg: '#f1e9dc',
	fgSoft: 'rgba(241,233,220,0.6)',
	fgFaint: 'rgba(241,233,220,0.4)',
	accent: '#ff5b2e',
	accentInk: '#14110f',
	hl: '#d7ff3d',
	chip: '#f1e9dc',
	chipInk: '#14110f',
	card: '#f1e9dc',
	cardInk: '#14110f',
	bar: 'rgba(14,12,11,0.85)',
	glass: 'rgba(20,17,15,0.8)',
	glassLine: 'rgba(241,233,220,0.3)',
	frame: '#14110f',
	titleShadow: 'rgba(255,91,46,0.55)',
};

const hex = (v: number) => `#${v.toString(16).padStart(6, '0')}`;
const int = (h: string) => parseInt(h.replace('#', ''), 16);
const rgba = (v: number, a: number) => `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${a})`;

/** Same hue as `base`, lightness walked from L0 toward `dir` until `ratio` vs `bg`. */
function solve(L0: number, C: number, ca: number, cb: number, bg: number, ratio: number, dir: 1 | -1): number {
	let L = L0;
	let v = fromOklch(L, C, ca, cb);
	for (let i = 0; i < 60 && contrastRatio(v, bg) < ratio; i++) {
		L += dir * 0.012;
		if (L < 0 || L > 1) break;
		v = fromOklch(L, C, ca, cb);
	}
	if (contrastRatio(v, bg) < ratio) v = dir < 0 ? 0x000000 : 0xffffff;
	return v;
}
/** Keep a brand colour when it already has the contrast; otherwise move only its lightness. */
function keep(brand: number, bg: number, ratio: number, dir: 1 | -1): number {
	if (contrastRatio(brand, bg) >= ratio) return brand;
	const [L, a, b] = oklab(brand);
	const C = Math.hypot(a, b) || 1;
	return solve(L, C, a / C, b / C, bg, ratio, dir);
}

/** The candidate with the most contrast against `on`. */
function best(on: number, cands: number[]): number {
	let b = cands[0];
	for (const c of cands) if (contrastRatio(c, on) > contrastRatio(b, on)) b = c;
	return b;
}

const cache = new Map<string, PageTheme | null>();

export function pageTheme(bgHex?: string | null): PageTheme | null {
	if (!bgHex || !/^[0-9a-f]{6}$/i.test(bgHex)) return null;
	const key = bgHex.toLowerCase();
	if (cache.has(key)) return cache.get(key)!;
	const t = derive(int(key));
	cache.set(key, t);
	return t;
}

function derive(B: number): PageTheme | null {
	if (isDefaultDark(B)) return null;
	const [L, a, b] = oklab(B);
	const C = Math.hypot(a, b);
	const ca = C > 1e-4 ? a / C : 1;
	const cb = C > 1e-4 ? b / C : 0;
	const light = relLum(B) > 0.18;
	const tint = Math.min(C, 0.05);
	if (!light) {
		const bgHi = fromOklch(Math.min(1, L + 0.045), C, ca, cb);
		const bgLo = fromOklch(Math.max(0.06, L - 0.035), C, ca, cb);
		const fg = solve(0.95, Math.min(tint, 0.025), ca, cb, B, 7, 1);
		const fgSoft = solve(0.8, tint * 0.8, ca, cb, B, 4.6, 1);
		const fgFaint = solve(0.66, tint * 0.8, ca, cb, B, 3.1, 1);
		const chipInk = fromOklch(0.2, Math.min(C, 0.04), ca, cb);
		const card = fromOklch(0.945, Math.min(C, 0.03), ca, cb);
		const cardInk = solve(0.24, Math.min(C, 0.05), ca, cb, card, 7, -1);
		return {
			light,
			bg: hex(B),
			bgHi: hex(bgHi),
			bgLo: hex(bgLo),
			dot: rgba(fg, 0.08),
			fg: hex(fg),
			fgSoft: hex(fgSoft),
			fgFaint: hex(fgFaint),
			accent: hex(keep(0xff5b2e, B, 3.1, 1)),
			accentInk: hex(best(keep(0xff5b2e, B, 3.1, 1), [chipInk, fg, 0x14110f, 0xffffff])),
			hl: hex(keep(0xd7ff3d, B, 4.6, 1)),
			chip: hex(fg),
			chipInk: hex(chipInk),
			card: hex(card),
			cardInk: hex(cardInk),
			bar: rgba(bgLo, 0.86),
			glass: rgba(bgLo, 0.82),
			glassLine: rgba(fg, 0.3),
			frame: hex(fromOklch(Math.min(1, L + 0.12), C, ca, cb)),
			titleShadow: rgba(keep(0xff5b2e, B, 3.1, 1), 0.5),
		};
	}
	const bgHi = fromOklch(Math.min(0.995, L + 0.025), C, ca, cb);
	const bgLo = fromOklch(Math.max(0.3, L - 0.04), C, ca, cb);
	const ink = Math.min(Math.max(C, 0.03), 0.07);
	const fg = solve(0.26, ink, ca, cb, B, 7, -1);
	const fgSoft = solve(0.42, ink, ca, cb, B, 4.6, -1);
	const fgFaint = solve(0.52, ink, ca, cb, B, 3.1, -1);
	const card = fromOklch(Math.min(0.99, Math.max(L + 0.04, 0.95)), Math.min(C, 0.025), ca, cb);
	const cardInk = solve(0.24, ink, ca, cb, card, 7, -1);
	const accent = keep(0xff5b2e, B, 3.1, -1);
	const hlBase = oklab(accent);
	const hC = Math.hypot(hlBase[1], hlBase[2]) || 1;
	const hl = solve(hlBase[0], hC, hlBase[1] / hC, hlBase[2] / hC, B, 4.6, -1);
	return {
		light,
		bg: hex(B),
		bgHi: hex(bgHi),
		bgLo: hex(bgLo),
		dot: rgba(fg, 0.09),
		fg: hex(fg),
		fgSoft: hex(fgSoft),
		fgFaint: hex(fgFaint),
		accent: hex(accent),
		accentInk: hex(best(accent, [cardInk, card, 0x14110f, 0xffffff])),
		hl: hex(hl),
		chip: hex(card),
		chipInk: hex(cardInk),
		card: hex(card),
		cardInk: hex(cardInk),
		bar: rgba(bgHi, 0.88),
		glass: rgba(card, 0.9),
		glassLine: rgba(fg, 0.3),
		frame: hex(fgFaint),
		titleShadow: rgba(accent, 0.35),
	};
}

/** CSS custom properties for a theme (`--pg-*`), for a style attribute. */
export function themeVars(t: PageTheme | null): string {
	if (!t) return '';
	const m: [string, string][] = [
		['bg', t.bg],
		['bg-hi', t.bgHi],
		['bg-lo', t.bgLo],
		['dot', t.dot],
		['fg', t.fg],
		['fg-soft', t.fgSoft],
		['fg-faint', t.fgFaint],
		['accent', t.accent],
		['accent-ink', t.accentInk],
		['hl', t.hl],
		['chip', t.chip],
		['chip-ink', t.chipInk],
		['card', t.card],
		['card-ink', t.cardInk],
		['bar', t.bar],
		['glass', t.glass],
		['glass-line', t.glassLine],
		['frame', t.frame],
		['title-shadow', t.titleShadow],
	];
	return m.map(([k, v]) => `--pg-${k}:${v}`).join(';');
}
