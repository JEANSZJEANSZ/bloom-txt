/**
 * Backdrop-aware ink. On the default near-black stages glyph colours are used
 * as authored. Dark coloured backdrops lift ink off the floor (linear lift).
 * Light / mid backdrops use "paper" mode (see below): vivid mid-light inks
 * that keep hue and chroma, separated from the paper by same-hue outlines.
 */

/** Text (letter / note) ink : backdrop contrast on light backdrops. */
export const MIN_CONTRAST_LIGHT = 4.5;
/** Silhouette outline : backdrop contrast on light backdrops (fills may be lower). */
export const MIN_RIM_CONTRAST = 3;
/** Minimum glyph : backdrop contrast on dark coloured backdrops. */
export const MIN_CONTRAST_DARK = 3;

export type InkMode = 'none' | 'paper' | 'lighten';
export type InkAdjust = {
	mode: InkMode;
	/** Glyph / fill ink: 0xRRGGBB → 0xRRGGBB, cached. Identity when mode is 'none'. */
	rgb(rgb: number): number;
	/** '#rrggbb' → '#rrggbb', cached. */
	css(color: string): string;
	/** Paper mode: light tint of the colour laid under a surface cell. */
	tint(rgb: number): number;
	/** Paper mode: deeper same-hue outline ink (≥ MIN_RIM_CONTRAST on the backdrop). */
	rim(rgb: number): number;
	/** Readable text ink in this colour's hue (≥ MIN_CONTRAST_LIGHT on the backdrop). */
	text(rgb: number): number;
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
export function isDefaultDark(bg: number): boolean {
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

/* ---- Paper mode: light backdrops (ink-on-paper / risograph colour science) ----
 *
 * Instead of darkening every colour toward black until it clears a contrast
 * ratio (which turned petals into muddy maroon / olive / navy blocks), light
 * backdrops are treated like printed paper:
 *   - fill  : each cell keeps its OKLCH hue, its lightness is mapped into a
 *             mid band (about L 0.55–0.78) and its chroma is pushed toward the
 *             sRGB gamut limit, so colours read as vivid inks / pastels;
 *   - tint  : surface cells sit on a light tint of their own colour;
 *   - rim   : silhouette edges and seams between flowers get a crisp, deeper
 *             outline in the same hue that clears 3:1 against the backdrop;
 *   - text  : letter / note ink in the same hue at 4.5:1.
 * Shading moves along lightness *within the band* plus chroma, never to grey.
 */

const toInt = (c: [number, number, number]) => (toSrgb(c[0]) << 16) | (toSrgb(c[1]) << 8) | toSrgb(c[2]);
const linOf = (v: number): [number, number, number] => [LIN[(v >> 16) & 255], LIN[(v >> 8) & 255], LIN[v & 255]];

/** OKLab of 0xRRGGBB. */
export function oklab(v: number): [number, number, number] {
	const c = linOf(v);
	return linToOklab(c[0], c[1], c[2]);
}
/** Euclidean distance in OKLab (ΔE_ok; ~0.02 is a just-noticeable difference). */
export function deltaE(a: number, b: number): number {
	const x = oklab(a);
	const y = oklab(b);
	return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}
/** OKLCH hue difference in degrees (NaN-safe: neutrals report 0). */
export function hueDiff(a: number, b: number): number {
	const x = oklab(a);
	const y = oklab(b);
	if (Math.hypot(x[1], x[2]) < 0.03 || Math.hypot(y[1], y[2]) < 0.03) return 0;
	const d = Math.abs(Math.atan2(x[2], x[1]) - Math.atan2(y[2], y[1])) * (180 / Math.PI);
	return Math.min(d, 360 - d);
}
/** Highest in-gamut chroma at (L, hue). */
function maxChroma(L: number, ca: number, cb: number): number {
	let lo = 0;
	let hi = 0.4;
	for (let i = 0; i < 16; i++) {
		const mid = (lo + hi) / 2;
		if (inGamut(oklabToLin(L, mid * ca, mid * cb))) lo = mid;
		else hi = mid;
	}
	return lo;
}
/** sRGB int from OKLCH (chroma clipped to the gamut at that lightness). */
export function fromOklch(L: number, C: number, ca: number, cb: number): number {
	return toInt(gamutAt(Math.max(0, Math.min(1, L)), Math.max(0, C), ca, cb));
}
/**
 * Lightest same-hue ink (chroma kept high) that reaches `ratio` against a
 * light backdrop of luminance `Yb`, starting from lightness `L0`.
 */
function inkAtContrast(L0: number, C: number, ca: number, cb: number, Yb: number, ratio: number): number {
	const Yt = (Yb + 0.05) / ratio - 0.05;
	let lo = 0;
	let hi = Math.max(0.05, L0);
	let best = fromOklch(0, 0, 1, 0);
	for (let i = 0; i < 20; i++) {
		const mid = (lo + hi) / 2;
		const Cm = Math.min(C, maxChroma(mid, ca, cb) * 0.92);
		const c = gamutAt(mid, Cm, ca, cb);
		const v = toInt(c);
		if (relLum(v) <= Yt) {
			lo = mid;
			best = v;
		} else hi = mid;
	}
	return best;
}

export type PaperBand = { lo: number; hi: number; Lbg: number };
/** The fill lightness band for a light backdrop (kept below the paper's own lightness). */
export function paperBand(bg: number): PaperBand {
	const Lbg = oklab(bg)[0];
	const hi = Lbg >= 0.88 ? 0.78 : Math.max(0.5, Math.min(0.78, Lbg - 0.1));
	return { lo: Math.max(0.34, hi - 0.23), hi, Lbg };
}

function buildPaper(bg: number): InkAdjust {
	const Yb = relLum(bg);
	const band = paperBand(bg);
	const { lo, hi } = band;
	const tintTop = Math.min(0.97, band.Lbg + 0.03);
	type P = { fill: number; tint: number; rim: number; text: number };
	const memo = new Map<number, P>();
	const solve = (v: number): P => {
		let p = memo.get(v);
		if (p) return p;
		const [L, a, b] = oklab(v);
		const C = Math.hypot(a, b);
		if (C < 0.035 || (L > 0.9 && C < 0.09)) {
			// Whites, creams, greys: keep them light; an outline tinted in their own
			// hue (or a cool slate for true neutrals) keeps them visible on paper.
			const Lf = Math.max(lo + 0.08, Math.min(0.98, L));
			const fill = fromOklch(Lf, C * 0.8, a / (C || 1), b / (C || 1));
			const sa = C > 0.02 ? a / C : Math.cos(4.4);
			const sb = C > 0.02 ? b / C : Math.sin(4.4);
			p = {
				fill,
				tint: fill,
				rim: inkAtContrast(Lf, 0.045, sa, sb, Yb, MIN_RIM_CONTRAST + 0.25),
				text: inkAtContrast(Lf, 0.04, sa, sb, Yb, MIN_CONTRAST_LIGHT + 0.1),
			};
		} else {
			const ca = a / C;
			const cb = b / C;
			// Cell lightness: in-band values kept (so shading survives), values
			// outside squeezed into the band — a shadowed petal becomes a slightly
			// deeper ink of the same hue, a highlight a slightly paler one, never
			// black or grey. On mid backdrops colours already well above the paper
			// stay light.
			let Lc: number;
			// Yellows / limes only reach full chroma when light: let them sit higher
			// (a dark yellow is mustard); their outline carries the contrast.
			const hdeg = (Math.atan2(cb, ca) * 180) / Math.PI;
			const hiH = hdeg > 70 && hdeg < 130 ? Math.max(hi, Math.min(0.86, band.Lbg - 0.06)) : hi;
			if (band.Lbg < 0.88 && L > band.Lbg + 0.1) Lc = Math.min(0.95, Math.max(band.Lbg + 0.12, L));
			else {
				const hi = hiH;
				const lo = hiH > band.hi ? Math.max(band.lo, hiH - 0.16) : band.lo;
				const a0 = lo + 0.07;
				const b0 = hi - 0.05;
				Lc = L < a0 ? lo + ((a0 - lo) * Math.max(0, L - 0.12)) / (a0 - 0.12) : L > b0 ? b0 + ((hi - b0) * Math.min(1, L - b0)) / (1 - b0) : L;
			}
			// Glyph ink a little deeper than the cell colour, tint a little lighter,
			// so the cell's average stays on the chosen colour.
			const Lf = Math.max(lo - 0.04, Lc - 0.06);
			const Cmax = maxChroma(Lf, ca, cb);
			const Cf = Math.min(Cmax * 0.97, Math.max(C * 1.25, C + 0.05, Cmax * 0.72));
			const fill = fromOklch(Lf, Cf, ca, cb);
			const Lt = Lc + (Math.max(Lc, tintTop) - Lc) * 0.4;
			const tint = fromOklch(Lt, Math.min(maxChroma(Lt, ca, cb) * 0.97, Math.max(C, Cf * 0.8)), ca, cb);
			p = {
				fill,
				tint,
				rim: inkAtContrast(Lf, Math.max(Cf, 0.12), ca, cb, Yb, MIN_RIM_CONTRAST + 0.25),
				text: inkAtContrast(Lf, Math.max(Cf * 0.8, 0.08), ca, cb, Yb, MIN_CONTRAST_LIGHT + 0.1),
			};
		}
		if (memo.size > 20000) memo.clear();
		memo.set(v, p);
		return p;
	};
	const cssMemo = new Map<string, string>();
	const css = (c: string) => {
		if (!c.startsWith('#') || c.length !== 7) return c;
		let s = cssMemo.get(c);
		if (!s) {
			s = `#${solve(parseInt(c.slice(1), 16)).fill.toString(16).padStart(6, '0')}`;
			if (cssMemo.size > 8000) cssMemo.clear();
			cssMemo.set(c, s);
		}
		return s;
	};
	return {
		mode: 'paper',
		rgb: (v) => solve(v).fill,
		css,
		tint: (v) => solve(v).tint,
		rim: (v) => solve(v).rim,
		text: (v) => solve(v).text,
	};
}

const ID = (v: number) => v;
const NONE: InkAdjust = { mode: 'none', rgb: ID, css: (c) => c, tint: ID, rim: ID, text: ID };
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
	// Above ~0.18 the backdrop reads as paper: dark-on-light inks.
	if (Yb > 0.18) return buildPaper(bg);
	const Ymin = (MIN_CONTRAST_DARK + 0.08) * (Yb + 0.05) - 0.05;
	const map = (Y: number) => Ymin + Y * (1 - Ymin);
	const memo = new Map<number, number>();
	const rgb = (v: number) => {
		let out = memo.get(v);
		if (out !== undefined) return out;
		let r = LIN[(v >> 16) & 255];
		let g = LIN[(v >> 8) & 255];
		let b = LIN[v & 255];
		const Y0 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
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
	return { mode: 'lighten', rgb, css, tint: rgb, rim: rgb, text: rgb };
}
