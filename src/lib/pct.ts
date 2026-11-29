/**
 * Parse a typed zoom like "150", "150%", " 150 % " or "1.5x" into a scale
 * factor clamped to [min, max]. Returns null when nothing usable was typed.
 */
export function parsePct(text: string, min: number, max: number): number | null {
	const t = String(text ?? '').trim().replace(',', '.');
	const x = /^(\d+(?:\.\d+)?)\s*[x×]$/i.exec(t);
	let s: number;
	if (x) s = Number(x[1]);
	else {
		const m = /^(\d+(?:\.\d+)?)\s*%?$/.exec(t);
		if (!m) return null;
		s = Number(m[1]) / 100;
	}
	if (!Number.isFinite(s) || s <= 0) return null;
	return Math.max(min, Math.min(max, s));
}
