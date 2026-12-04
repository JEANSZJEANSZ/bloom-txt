/**
 * Hand-drawn wrapping paper: a small square tile of painted cells that
 * repeats seamlessly over the wrap. Links carry it bit-packed (3 bits per
 * cell) with a tiny palette: a 16×16 tile is ~130 characters before
 * lz-string, 24×24 ~290.
 */
export type WrapTile = {
	/** Cells per side. */
	n: number;
	/** Paper colour (hex, no '#'). */
	bg: string;
	/** Ink colours (hex, no '#'), index 1… in `px`. */
	ink: string[];
	/** n×n cells, row-major from the top-left; 0 = paper, k = ink[k − 1]. */
	px: number[];
	/** Half-drop repeat: every other column of tiles is shifted half a tile. */
	off?: boolean;
};

export const TILE_SIZES = [16, 24] as const;
export const MAX_TILE_INKS = 6;
/** World size of one tile cell: about one glyph column at the default detail. */
export const TILE_CELL = 0.021;

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const isHex = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{6}$/.test(v);

export function emptyTile(n = 16, bg = 'f8f3ea', ink: string[] = ['e3142e']): WrapTile {
	return { n, bg, ink, px: new Array(n * n).fill(0) };
}

/** Validate / normalise anything into a tile (undefined if unusable). */
export function cleanTile(t: unknown): WrapTile | undefined {
	if (!t || typeof t !== 'object') return undefined;
	const r = t as WrapTile;
	const n = (TILE_SIZES as readonly number[]).includes(r.n) ? r.n : 0;
	if (!n || !isHex(r.bg) || !Array.isArray(r.ink) || !Array.isArray(r.px)) return undefined;
	const ink = r.ink.filter(isHex).slice(0, MAX_TILE_INKS);
	if (!ink.length) ink.push('e3142e');
	const px: number[] = new Array(n * n);
	for (let i = 0; i < n * n; i++) {
		const v = r.px[i];
		px[i] = typeof v === 'number' && v >= 0 && v <= ink.length ? v | 0 : 0;
	}
	const out: WrapTile = { n, bg: r.bg, ink, px };
	if (r.off) out.off = true;
	return out;
}

/** Pack 3-bit cells (values 0–7) into base64 text, 2 cells per character. */
export function packCells(px: number[]): string {
	let bits = 0;
	let acc = 0;
	let s = '';
	for (const v of px) {
		acc = (acc << 3) | (v & 7);
		bits += 3;
		while (bits >= 6) {
			bits -= 6;
			s += B64[(acc >> bits) & 63];
		}
		acc &= (1 << bits) - 1;
	}
	if (bits) s += B64[(acc << (6 - bits)) & 63];
	return s;
}

/** Inverse of `packCells`: `count` cells, missing tail = 0. Undefined on a bad character. */
export function unpackCells(s: string, count: number): number[] | undefined {
	const px: number[] = [];
	let acc = 0;
	let bits = 0;
	for (const ch of s) {
		const v = B64.indexOf(ch);
		if (v < 0) return undefined;
		acc = (acc << 6) | v;
		bits += 6;
		while (bits >= 3 && px.length < count) {
			bits -= 3;
			px.push((acc >> bits) & 7);
		}
		acc &= (1 << bits) - 1;
	}
	while (px.length < count) px.push(0);
	return px;
}

/** Link form: [n, bg, inks, packed cells, half-drop 1/0]. */
export type TilePayload = [number, string, string[], string, number?];

export function encodeTile(t0: WrapTile): TilePayload | undefined {
	const t = cleanTile(t0);
	if (!t) return undefined;
	let s = packCells(t.px);
	// Trailing paper cells are implicit.
	s = s.replace(/A+$/, '');
	const out: TilePayload = [t.n, t.bg, t.ink, s];
	if (t.off) out.push(1);
	return out;
}

export function decodeTile(p: unknown): WrapTile | undefined {
	if (!Array.isArray(p) || p.length < 4) return undefined;
	const [n, bg, ink, s, off] = p as TilePayload;
	if (!(TILE_SIZES as readonly number[]).includes(n) || typeof s !== 'string' || s.length > 1000) return undefined;
	const px = unpackCells(s, n * n);
	if (!px) return undefined;
	return cleanTile({ n, bg, ink: Array.isArray(ink) ? ink : [], px, off: off === 1 });
}

/** Stable key for caches. */
export function tileKey(t: WrapTile | undefined): string {
	const e = t && encodeTile(t);
	return e ? JSON.stringify(e) : '';
}

/**
 * Cell value at a point on the wrap: `u` runs around the cone (arc length),
 * `v` up it (world units). Repeats every n cells in both directions.
 */
export function tileCell(t: WrapTile, u: number, v: number, cell = TILE_CELL): number {
	const n = t.n;
	let cu = Math.floor(u / cell);
	let cv = Math.floor(-v / cell);
	if (t.off && Math.floor(cu / n) % 2 !== 0) cv += n >> 1;
	cu = ((cu % n) + n) % n;
	cv = ((cv % n) + n) % n;
	return t.px[cv * n + cu] ?? 0;
}

/** Hex colour (no '#') of a cell value. */
export function tileInk(t: WrapTile, k: number): string {
	return k > 0 ? (t.ink[k - 1] ?? t.bg) : t.bg;
}

/* ---------------------------------------------------------------- presets */

export type TilePreset = 'stripes' | 'hearts' | 'stars' | 'checks' | 'flowers';
export const TILE_PRESETS: TilePreset[] = ['stripes', 'hearts', 'stars', 'checks', 'flowers'];

const HEART = ['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...'];
const STAR = ['...#...', '...#...', '#######', '.#####.', '..###..', '.##.##.', '##...##'];
const FLOWER = ['..#..', '.#O#.', '#OOO#', '.#O#.', '..#..'];

function stamp(px: number[], n: number, art: string[], x0: number, y0: number, a: number, b = a) {
	art.forEach((row, y) => {
		for (let x = 0; x < row.length; x++) {
			const ch = row[x];
			if (ch === '.') continue;
			const cx = (((x0 + x) % n) + n) % n;
			const cy = (((y0 + y) % n) + n) % n;
			px[cy * n + cx] = ch === 'O' ? b : a;
		}
	});
}

/** A ready-made tile in the given size and colours. */
export function presetTile(kind: TilePreset, n: number, bg: string, ink: string[]): WrapTile {
	const t = emptyTile(n, bg, ink.length ? ink.slice(0, MAX_TILE_INKS) : ['e3142e']);
	const two = t.ink.length > 1 ? 2 : 1;
	const h = n >> 1;
	if (kind === 'stripes') {
		for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if ((x + y) % h < Math.max(2, n >> 3)) t.px[y * n + x] = (x + y) % n < h ? 1 : two;
	} else if (kind === 'checks') {
		for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (((x / (n >> 2)) | 0) % 2 !== ((y / (n >> 2)) | 0) % 2) t.px[y * n + x] = 1;
	} else if (kind === 'hearts') {
		stamp(t.px, n, HEART, 1, 1, 1);
		stamp(t.px, n, HEART, h + 1, h + 1, two);
	} else if (kind === 'stars') {
		stamp(t.px, n, STAR, 1, 1, 1);
		stamp(t.px, n, STAR, h + 1, h + 1, two);
	} else {
		stamp(t.px, n, FLOWER, 2, 2, 1, two);
		stamp(t.px, n, FLOWER, h + 2, h + 2, 1, two);
		stamp(t.px, n, FLOWER, h + 3, 3, two, 1);
	}
	return t;
}
