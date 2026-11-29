/** Text helpers for the gift page: grapheme-safe splitting and glyph scrambles. */

type Seg = { segment: string; isWordLike?: boolean };
type Segmenter = { segment: (s: string) => Iterable<Seg> };

function segmenter(granularity: 'grapheme' | 'word'): Segmenter | null {
	const I = (globalThis as { Intl?: { Segmenter?: new (l?: string, o?: object) => Segmenter } }).Intl;
	if (!I?.Segmenter) return null;
	try {
		return new I.Segmenter(undefined, { granularity });
	} catch {
		return null;
	}
}

/** User-perceived characters (keeps Thai vowels/tone marks and emoji together). */
export function graphemes(s: string): string[] {
	const seg = segmenter('grapheme');
	if (seg) return Array.from(seg.segment(s), (x) => x.segment);
	// Fallback: attach combining marks (incl. Thai above/below marks) to the previous char.
	const out: string[] = [];
	for (const ch of Array.from(s)) {
		if (out.length && /[\u0300-\u036f\u0e31\u0e34-\u0e3a\u0e47-\u0e4e\u200d\ufe0f]/.test(ch)) out[out.length - 1] += ch;
		else out.push(ch);
	}
	return out;
}

/**
 * Split text into wrap-friendly tokens: words (as grapheme lists) and the
 * whitespace between them. Uses word segmentation where available so Thai,
 * which has no spaces, still wraps between words.
 */
export function wordTokens(s: string): { text: string; space: boolean }[] {
	const seg = segmenter('word');
	const parts = seg ? Array.from(seg.segment(s), (x) => x.segment) : s.split(/(\s+)/).filter(Boolean);
	return parts.map((text) => ({ text, space: /^\s+$/.test(text) }));
}

export const SCRAMBLE = '*+✿❀·:;%#@&$=?!/\\|<>~^°※✦';
export const PETALS = '✿❀✾*·°❁✻';

export function randGlyph(set = SCRAMBLE): string {
	return set[(Math.random() * set.length) | 0];
}

/**
 * The visible text of a decode animation at progress t (0..1): settled
 * characters on the left, scrambling ones on the right, nothing past the wave.
 */
export function decodeFrame(chars: string[], t: number, seed = 0): string {
	const n = chars.length;
	if (t >= 1) return chars.join('');
	const settled = Math.floor(n * Math.max(0, t * 1.15 - 0.15));
	const shown = Math.ceil(n * Math.min(1, t * 1.6));
	let s = '';
	for (let i = 0; i < n; i++) {
		if (i < settled || /\s/.test(chars[i])) s += chars[i];
		else if (i < shown) s += SCRAMBLE[(i * 7 + seed) % SCRAMBLE.length];
		else s += '\u2007';
	}
	return s;
}

export function hexRgb(hex: string): [number, number, number] {
	const h = hex.replace('#', '');
	const v = parseInt(h.length === 3 ? h.replace(/(.)/g, '$1$1') : h.slice(0, 6), 16) || 0;
	return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
