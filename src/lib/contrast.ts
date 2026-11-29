/**
 * Backdrop-aware ink. On the default near-black stages glyph colours are used
 * as authored. On any other backdrop each colour is remapped so it keeps its
 * hue (and gets a little richer) while its luminance is pushed far enough
 * from the backdrop's to reach a minimum WCAG contrast ratio:
 *   - light / mid backdrops: ink darkens (soft knee, so dark shades keep their shading);
 *   - dark coloured backdrops: ink lifts off the floor (linear lift, highlights stay).
 * The result is a solid colour (no alpha blend with the backdrop).
 */

/** Minimum glyph : backdrop contrast on light / mid backdrops (WCAG ratio). */
export const MIN_CONTRAST_LIGHT = 3.2;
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
	const knee = Ymax * 0.55;
	const map = (Y: number) => {
		if (mode === 'lighten') return Ymin + Y * (1 - Ymin);
		if (Y <= knee) return Y;
		const span = Ymax - knee;
		return knee + span * (1 - Math.exp(-(Y - knee) / span));
	};
	const memo = new Map<number, number>();
	const rgb = (v: number) => {
		let out = memo.get(v);
		if (out !== undefined) return out;
		let r = LIN[(v >> 16) & 255];
		let g = LIN[(v >> 8) & 255];
		let b = LIN[v & 255];
		const Y0 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
		// A touch richer: push the channels away from their grey.
		const sat = mode === 'darken' ? 1.25 : 1.1;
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
