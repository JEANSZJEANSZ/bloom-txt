/** Stage backdrops: curated presets plus a hue/brightness picker. Hex without '#'. */
export type Backdrop = { id: string; name: string; hex: string };

export const DEFAULT_BG = '0b0e14';

export const BACKDROPS: Backdrop[] = [
	{ id: 'night', name: 'Night', hex: '0b0e14' },
	{ id: 'ink', name: 'Ink', hex: '14110f' },
	{ id: 'navy', name: 'Deep sea', hex: '0c1a3a' },
	{ id: 'forest', name: 'Forest', hex: '0e2a1d' },
	{ id: 'plum', name: 'Plum', hex: '2b0f30' },
	{ id: 'ember', name: 'Ember', hex: '3d0f0a' },
	{ id: 'vermilion', name: 'Vermilion', hex: 'ff5b2e' },
	{ id: 'acid', name: 'Acid', hex: 'd7ff3d' },
	{ id: 'paper', name: 'Paper', hex: 'f1e9dc' },
	{ id: 'blush', name: 'Blush', hex: 'ffd9e2' },
	{ id: 'sky', name: 'Sky', hex: 'cfe5ff' },
	{ id: 'sage', name: 'Sage', hex: 'd5e4cc' },
];

export function hslHex(h: number, s: number, l: number): string {
	const a = s * Math.min(l, 1 - l);
	const f = (n: number) => {
		const k = (n + h / 30) % 12;
		const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
		return Math.round(c * 255)
			.toString(16)
			.padStart(2, '0');
	};
	return `${f(0)}${f(8)}${f(4)}`;
}

export function hexHsl(hex: string): { h: number; s: number; l: number } {
	const v = parseInt(hex, 16);
	const r = ((v >> 16) & 255) / 255;
	const g = ((v >> 8) & 255) / 255;
	const b = (v & 255) / 255;
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const l = (max + min) / 2;
	let h = 0;
	let s = 0;
	if (max !== min) {
		const d = max - min;
		s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
		h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
		h *= 60;
	}
	return { h, s, l };
}

export function bgOf(v: unknown): string {
	return typeof v === 'string' && /^[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : DEFAULT_BG;
}
