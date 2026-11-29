/**
 * Backdrop-aware ink. On the default near-black stages glyph colours are used
 * as authored. On any other backdrop each colour is remapped so it keeps its
 * hue (and gets a little richer) while its luminance is pushed far enough
 * from the backdrop's to reach a minimum WCAG contrast ratio:
 *   - light / mid backdrops: ink darkens (soft knee, so dark shades keep their shading)
 *     and gets *more* chroma in OKLCH, so pale colours turn deep and vivid, never grey;
 *   - dark coloured backdrops: ink lifts off the floor (linear lift, highlights stay).
 * The result is a solid colour (no alpha blend with the backdrop).
 */

/**
 * Minimum ink : backdrop contrast on light / mid backdrops (WCAG ratio). On
 * these the drawer also lays each surface cell down as a solid block of this
 * ink (with the glyph carved in a deeper shade), so the *average* colour of a
 * cell — not just its strokes — clears the ratio.
 */
export const MIN_CONTRAST_LIGHT = 4.5;
/** Minimum glyph : backdrop contrast on dark coloured backdrops. */
export const MIN_CONTRAST_DARK = 3;

export type InkMode = 'none' | 'darken' | 'lighten';
export type InkAdjust = {
	mode: InkMode;
	/** 0xRRGGBB → 0xRRGGBB, cached. Identity when mode is 'none'. */
	rgb(rgb: number): number;
	/** '#rrggbb' → '#rrggbb', cached. */
	css(color: string): string;
};

const LIN = new Float64Array(256);
for (let i = 0; i < 256; i++) {
	const c = i / 255;
	LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function toSrgb(l: number): number {
	const c = l <= 0 ? 0 : l >= 1 ? 1 : l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055;
	return Math.round(c * 255);
}

/** WCAG relative luminance of 0xRRGGBB. */
export function relLum(rgb: number): number {
	return 0.2126 * LIN[(rgb >> 16) & 255] + 0.7152 * LIN[(rgb >> 8) & 255] + 0.0722 * LIN[rgb & 255];
}
export function contrastRatio(a: number, b: number): number {
	const la = relLum(a);
	const lb = relLum(b);
	return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Default-look backdrops: near-black and nearly neutral (Night, Ink). */
function isDefaultDark(bg: number): boolean {
	const r = (bg >> 16) & 255;
	const g = (bg >> 8) & 255;
	const b = bg & 255;
	const chroma = Math.max(r, g, b) - Math.min(r, g, b);
	return relLum(bg) < 0.012 && chroma < 16;
}

/* ---- OKLab (Björn Ottosson), linear sRGB in/out ---- */
function linToOklab(r: number, g: number, b: number): [number, number, number] {
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
	return [
		0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
		0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
	];
}
function oklabToLin(L: number, a: number, b: number): [number, number, number] {
	const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
	return [
		4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
		-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
		-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
	];
}
const inGamut = (c: [number, number, number]) => c[0] >= -1e-4 && c[1] >= -1e-4 && c[2] >= -1e-4 && c[0] <= 1.0001 && c[1] <= 1.0001 && c[2] <= 1.0001;
/** Most chroma ≤ C at lightness L and hue (ca, cb unit vector) that stays in sRGB. */
function gamutAt(L: number, C: number, ca: number, cb: number): [number, number, number] {
	let c = oklabToLin(L, C * ca, C * cb);
	if (inGamut(c)) return c;
	let lo = 0;
	let hi = C;
	for (let i = 0; i < 14; i++) {
		const mid = (lo + hi) / 2;
		if (inGamut(oklabToLin(L, mid * ca, mid * cb))) lo = mid;
		else hi = mid;
	}
	c = oklabToLin(L, lo * ca, lo * cb);
	return [Math.max(0, Math.min(1, c[0])), Math.max(0, Math.min(1, c[1])), Math.max(0, Math.min(1, c[2]))];
}
const lumOf = (c: [number, number, number]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/**
 * Deepen a colour to luminance `Yt` (≤ its own) keeping its OKLCH hue and
 * boosting chroma, so a pale yellow becomes a rich amber rather than a grey
 * mustard. Greys stay grey.
 */
function deepen(r: number, g: number, b: number, Yt: number, boost: number): [number, number, number] {
	const [L0, a0, b0] = linToOklab(r, g, b);
	const C0 = Math.hypot(a0, b0);
	if (C0 < 0.02) {
		const k = Yt / Math.max(1e-6, lumOf([r, g, b]));
		return [r * k, g * k, b * k];
	}
	const ca = a0 / C0;
	const cb = b0 / C0;
	const C = Math.min(0.32, C0 * boost + 0.03);
	let lo = 0;
	let hi = Math.max(L0, 0.05);
	let best = gamutAt(lo, C, ca, cb);
	for (let i = 0; i < 18; i++) {
		const mid = (lo + hi) / 2;
		const c = gamutAt(mid, C, ca, cb);
		if (lumOf(c) <= Yt) {
			lo = mid;
			best = c;
		} else hi = mid;
	}
	return best;
}

const NONE: InkAdjust = { mode: 'none', rgb: (v) => v, css: (c) => c };
const cache = new Map<number, InkAdjust>();

export function inkFor(bgHex: string | number): InkAdjust {
	const bg = typeof bgHex === 'number' ? bgHex : parseInt(bgHex.replace('#', ''), 16) | 0;
	const hit = cache.get(bg);
	if (hit) return hit;
	const made = build(bg);
	if (cache.size > 64) cache.clear();
	cache.set(bg, made);
	return made;
}

function build(bg: number): InkAdjust {
	if (isDefaultDark(bg)) return NONE;
	const Yb = relLum(bg);
	// Above ~0.18 dark ink always has more headroom than light ink.
	const mode: InkMode = Yb > 0.18 ? 'darken' : 'lighten';
	// Small safety margin so 8-bit rounding never dips below the target.
	const Ymax = (Yb + 0.05) / (MIN_CONTRAST_LIGHT + 0.08) - 0.05;
	const Ymin = (MIN_CONTRAST_DARK + 0.08) * (Yb + 0.05) - 0.05;
	const map = (Y: number) => {
		if (mode === 'lighten') return Ymin + Y * (1 - Ymin);
		// A power curve under the ceiling: every shade gets darker in step, so
		// bright / mid / dim versions of a colour stay apart (a soft knee
		// flattened all the pale ones onto the same ceiling).
		return Math.min(Y, Ymax * Math.pow(Y, 0.55));
	};
	const memo = new Map<number, number>();
	const rgb = (v: number) => {
		let out = memo.get(v);
		if (out !== undefined) return out;
		let r = LIN[(v >> 16) & 255];
		let g = LIN[(v >> 8) & 255];
		let b = LIN[v & 255];
		const Y0 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
		if (mode === 'darken') {
			const Yt = Math.min(Y0, map(Y0));
			const c = Yt < Y0 - 1e-5 ? deepen(r, g, b, Yt, 1.35) : deepen(r, g, b, Y0, 1.2);
			out = (toSrgb(c[0]) << 16) | (toSrgb(c[1]) << 8) | toSrgb(c[2]);
			if (memo.size > 20000) memo.clear();
			memo.set(v, out);
			return out;
		}
		// A touch richer: push the channels away from their grey.
		const sat = 1.1;
		r = Math.max(0, Y0 + (r - Y0) * sat);
		g = Math.max(0, Y0 + (g - Y0) * sat);
		b = Math.max(0, Y0 + (b - Y0) * sat);
		const Y1 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
		const Yt = map(Y0);
		if (Y1 <= 1e-6) {
			r = g = b = Yt;
		} else {
			const k = Yt / Y1;
			r *= k;
			g *= k;
			b *= k;
			const m = Math.max(r, g, b);
			if (m > 1) {
				// Clip, then mix toward white to win back the lost luminance.
				r /= m;
				g /= m;
				b /= m;
				const Y2 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
				const t = Y2 >= 1 ? 0 : Math.max(0, Math.min(1, (Yt - Y2) / (1 - Y2)));
				r += (1 - r) * t;
				g += (1 - g) * t;
				b += (1 - b) * t;
			}
		}
		out = (toSrgb(r) << 16) | (toSrgb(g) << 8) | toSrgb(b);
		if (memo.size > 20000) memo.clear();
		memo.set(v, out);
		return out;
	};
	const cssMemo = new Map<string, string>();
	const css = (c: string) => {
		if (!c.startsWith('#') || c.length !== 7) return c;
		let s = cssMemo.get(c);
		if (!s) {
			s = `#${rgb(parseInt(c.slice(1), 16)).toString(16).padStart(6, '0')}`;
			if (cssMemo.size > 8000) cssMemo.clear();
			cssMemo.set(c, s);
		}
		return s;
	};
	return { mode, rgb, css };
}
