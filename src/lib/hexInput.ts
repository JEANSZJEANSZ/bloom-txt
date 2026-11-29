/** Read a typed hex colour ("#FF8800", "ff8800", "#f80", "f80") → 'ff8800', else null. */
export function cleanHex(text: string): string | null {
	const t = String(text ?? '')
		.trim()
		.replace(/^#/, '')
		.toLowerCase();
	if (/^[0-9a-f]{6}$/.test(t)) return t;
	if (/^[0-9a-f]{3}$/.test(t)) return t.replace(/./g, (c) => c + c);
	return null;
}
