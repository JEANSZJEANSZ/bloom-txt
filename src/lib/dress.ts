import type { IconName } from './icons';
import { cleanTile, decodeTile, encodeTile, type TilePayload, type WrapTile } from './wrapTile';
import { qFrom, qFromInts, qStore, qToInts } from './rot3';
/**
 * Bouquet "dress": bow style, a hand-drawn bow, wrapping paper and little
 * decorations (butterflies, gift tag, pearls, charms…). Everything is
 * optional; a gift without it looks exactly like before.
 */
import { compactStrokes, isHex6, PAD_MAX } from './customFlower';
import { DECO_MOVE_LIMIT } from './move3';

export type BowStyle = 'classic' | 'big' | 'double' | 'knot' | 'drawn' | 'none';
export const BOW_STYLES: BowStyle[] = ['classic', 'big', 'double', 'knot', 'drawn', 'none'];
export const BOW_LABEL: Record<BowStyle, string> = {
	classic: 'Classic',
	big: 'Big loops',
	double: 'Double',
	knot: 'Knot & tails',
	drawn: 'Drawn',
	none: 'No bow',
};

export type WrapStyle = 'none' | 'kraft' | 'paper' | 'dots' | 'lace' | 'news' | 'drawn';
export const WRAP_STYLES: WrapStyle[] = ['none', 'kraft', 'paper', 'dots', 'lace', 'news', 'drawn'];
export const WRAP_LABEL: Record<WrapStyle, string> = {
	none: 'None',
	kraft: 'Kraft',
	paper: 'Tissue',
	dots: 'Polka',
	lace: 'Lace',
	news: 'Newsprint',
	drawn: 'My paper',
};
export const WRAP_DEFAULT_COLOR: Record<WrapStyle, string> = {
	none: 'ffffff',
	kraft: 'b98a5a',
	paper: 'f6c3d5',
	dots: '8fc8ff',
	lace: 'f8f3ea',
	news: 'e9e4d8',
	drawn: 'f8f3ea',
};

export type DecoId = 'butterfly' | 'tag' | 'streamer' | 'sparkle' | 'pearls' | 'breath' | 'heart' | 'star' | 'mine';
export const DECO_IDS: DecoId[] = ['butterfly', 'tag', 'streamer', 'sparkle', 'pearls', 'breath', 'heart', 'star', 'mine'];
export const DECO_META: Record<DecoId, { name: string; glyph: string; icon?: IconName; color: string; code: string }> = {
	butterfly: { name: 'Butterfly', glyph: '}{', color: 'ffb347', code: 'b' },
	tag: { name: 'Gift tag', glyph: '[≡]', color: 'fff3d6', code: 't' },
	streamer: { name: 'Streamers', glyph: '§', color: 'ff8ad4', code: 's' },
	sparkle: { name: 'Sparkles', glyph: '✦', icon: 'sparkle', color: 'fff2a8', code: 'k' },
	pearls: { name: 'Pearls', glyph: 'oOo', color: 'f6f3ec', code: 'p' },
	breath: { name: "Baby's breath", glyph: '∴', color: 'ffffff', code: 'f' },
	heart: { name: 'Heart charm', glyph: '♥', icon: 'heart', color: 'ff4d6d', code: 'h' },
	star: { name: 'Star charm', glyph: '★', icon: 'star', color: 'ffd23d', code: 'r' },
	mine: { name: 'My drawing', glyph: '/', icon: 'pencil', color: 'ff8ad4', code: 'm' },
};
export const MAX_DECOS = 10;
export const TAG_MAX = 14;
export const MAX_BOW_POINTS = 160;
export const MAX_BOW_STROKES = 10;
/** Distinct hand-drawn decorations per gift (one drawing can be placed several times). */
export const MAX_DRAWN_DECOS = 3;

export type Deco = {
	id: DecoId;
	/** Free 3D turn from the rotate gizmo: unit quaternion [x, y, z] (w ≥ 0), around the item's origin. */
	q?: [number, number, number];
	/** Colour, hex without '#'; missing = the item's default. */
	c?: string;
	/** Offset from the item's home spot (world units, ±DECO_MOVE_LIMIT). */
	x?: number;
	y?: number;
	z?: number;
	/** Scale 0.5–2. */
	s?: number;
	/** Gift tag text. */
	text?: string;
	/** 'mine' only: index into `Dress.art`. */
	art?: number;
};

export type DrawnBow = {
	/** Pad strokes, flat [x0, y0, …] integers 0..PAD_MAX; pad centre = the knot. */
	strokes: number[][];
	/** Per-stroke colour (hex). */
	ink: string[];
	/** Mirror left ↔ right. */
	mirror: boolean;
};

/** A hand-drawn decoration: same shape as a drawn bow. */
export type DrawnDeco = DrawnBow;

export type Dress = {
	bow?: BowStyle;
	/** Second bow colour (tails + knot), hex. */
	bow2?: string;
	drawn?: DrawnBow;
	/** Pool of hand-drawn decorations; `mine` decos point into it by index. */
	art?: DrawnDeco[];
	wrap?: WrapStyle;
	wrapC?: string;
	/** Hand-drawn repeating paper (used when wrap = 'drawn'). */
	tile?: WrapTile;
	deco?: Deco[];
};

const ALPHA = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_';

function num(v: unknown, d: number): number {
	return typeof v === 'number' && Number.isFinite(v) ? v : d;
}
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function cleanTagText(s: unknown): string {
	return String(s ?? '')
		.replace(/\s+/g, ' ')
		.replace(/[\u0000-\u001f]/g, '')
		.trim()
		.slice(0, TAG_MAX);
}

export function cleanDeco(d: unknown): Deco | null {
	if (!d || typeof d !== 'object') return null;
	const r = d as Deco;
	if (!DECO_IDS.includes(r.id)) return null;
	const out: Deco = { id: r.id };
	if (isHex6(r.c) && r.c !== DECO_META[r.id].color) out.c = r.c;
	const x = clamp(num(r.x, 0), -DECO_MOVE_LIMIT, DECO_MOVE_LIMIT);
	const y = clamp(num(r.y, 0), -DECO_MOVE_LIMIT, DECO_MOVE_LIMIT);
	const z = clamp(num(r.z, 0), -DECO_MOVE_LIMIT, DECO_MOVE_LIMIT);
	const s = clamp(num(r.s, 1), 0.5, 2);
	if (Math.abs(x) >= 0.005) out.x = Math.round(x * 100) / 100;
	if (Math.abs(y) >= 0.005) out.y = Math.round(y * 100) / 100;
	if (Math.abs(z) >= 0.005) out.z = Math.round(z * 100) / 100;
	if (Math.abs(s - 1) >= 0.005) out.s = Math.round(s * 100) / 100;
	const q = qStore(qFrom(r.q));
	if (q) out.q = q;
	if (r.id === 'tag') {
		const t = cleanTagText(r.text);
		if (t) out.text = t;
	}
	if (r.id === 'mine') {
		// Index into the drawing pool; validated against the pool in cleanDress.
		if (typeof r.art !== 'number' || !Number.isInteger(r.art) || r.art < 0 || r.art >= MAX_DRAWN_DECOS) return null;
		out.art = r.art;
	}
	return out;
}

export function cleanDrawnBow(b: unknown): DrawnBow | undefined {
	if (!b || typeof b !== 'object') return undefined;
	const r = b as DrawnBow;
	if (!Array.isArray(r.strokes)) return undefined;
	const strokes: number[][] = [];
	const ink: string[] = [];
	let total = 0;
	for (let i = 0; i < r.strokes.length && strokes.length < MAX_BOW_STROKES; i++) {
		const st = r.strokes[i];
		if (!Array.isArray(st)) continue;
		const out: number[] = [];
		for (let k = 0; k + 1 < st.length && total < MAX_BOW_POINTS; k += 2) {
			out.push(clamp(Math.round(num(st[k], 0)), 0, PAD_MAX), clamp(Math.round(num(st[k + 1], 0)), 0, PAD_MAX));
			total++;
		}
		if (out.length >= 4) {
			strokes.push(out);
			ink.push(isHex6(r.ink?.[i]) ? r.ink[i] : 'ff8ad4');
		}
	}
	if (!strokes.length) return undefined;
	return { strokes, ink, mirror: r.mirror !== false };
}

/**
 * Keep only the drawings that decorations use, re-indexed in order of first use;
 * decorations whose drawing is missing are dropped.
 */
function settleArt(deco: Deco[], pool: (DrawnDeco | undefined)[]): { deco: Deco[]; art: DrawnDeco[] } {
	const map = new Map<number, number>();
	const art: DrawnDeco[] = [];
	const out: Deco[] = [];
	for (const d of deco) {
		if (d.id !== 'mine') {
			out.push(d);
			continue;
		}
		const src = pool[d.art ?? -1];
		if (!src) continue;
		let ix = map.get(d.art!);
		if (ix === undefined) {
			ix = art.length;
			map.set(d.art!, ix);
			art.push(src);
		}
		out.push({ ...d, art: ix });
	}
	return { deco: out, art };
}

/** Drop unused drawings from a live (uncleaned) dress and re-index the rest. */
export function settleDress(d: Dress): Dress {
	const { art, ...rest } = d;
	if (!d.deco) return rest;
	const s = settleArt(d.deco, art ?? []);
	return { ...rest, deco: s.deco, ...(s.art.length ? { art: s.art } : {}) };
}

/** Canonical dress (defaults dropped); undefined when it is all defaults. */
export function cleanDress(d: unknown): Dress | undefined {
	if (!d || typeof d !== 'object') return undefined;
	const r = d as Dress;
	const out: Dress = {};
	if (r.bow && BOW_STYLES.includes(r.bow) && r.bow !== 'classic') out.bow = r.bow;
	if (isHex6(r.bow2)) out.bow2 = r.bow2;
	const drawn = cleanDrawnBow(r.drawn);
	if (drawn) out.drawn = drawn;
	if (out.bow === 'drawn' && !drawn) delete out.bow;
	if (r.wrap && WRAP_STYLES.includes(r.wrap) && r.wrap !== 'none') {
		out.wrap = r.wrap;
		if (r.wrap !== 'drawn' && isHex6(r.wrapC) && r.wrapC !== WRAP_DEFAULT_COLOR[r.wrap]) out.wrapC = r.wrapC;
	}
	const tile = cleanTile(r.tile);
	if (tile) out.tile = tile;
	if (out.wrap === 'drawn' && !tile) delete out.wrap;
	if (Array.isArray(r.deco)) {
		const pool = (Array.isArray(r.art) ? r.art : []).slice(0, MAX_DRAWN_DECOS).map(cleanDrawnBow);
		const settled = settleArt(r.deco.map(cleanDeco).filter((x): x is Deco => !!x).slice(0, MAX_DECOS), pool);
		if (settled.deco.length) out.deco = settled.deco;
		if (settled.art.length) out.art = settled.art;
	}
	return Object.keys(out).length ? out : undefined;
}

/** Compact payload form (key `w` in the gift payload). */
export type DressPayload = {
	b?: string;
	b2?: string;
	/** Drawn bow. */
	d?: StrokesPayload;
	w?: string;
	wc?: string;
	/** Drawn paper tile: [n, paper, inks, packed cells, half-drop?]. */
	t?: TilePayload;
	/** Decorations: [code, colour or '', x, y, z (hundredths), scale %, text?]. A `mine` row keeps "~N" (pool index) in the text slot. */
	x?: (string | number | number[])[][];
	/** Pool of drawn decorations, each in the same form as `d`. */
	dd?: StrokesPayload[];
};

/** A drawing on the wire: [strokes, inkIndexChars, palette, mirror 1/0]. */
type StrokesPayload = [string, string, string[], number];

function encodeStrokes(d: DrawnBow): StrokesPayload {
	const pal: string[] = [];
	for (const h of d.ink) if (!pal.includes(h)) pal.push(h);
	const strokes = d.strokes.map((st) => st.map((v) => ALPHA[v & 63]).join('')).join('.');
	return [strokes, d.ink.map((h) => ALPHA[pal.indexOf(h)]).join(''), pal, d.mirror ? 1 : 0];
}

function decodeStrokes(p: unknown): DrawnBow | undefined {
	if (!Array.isArray(p) || typeof p[0] !== 'string') return undefined;
	const pal = Array.isArray(p[2]) ? p[2] : [];
	const ix = typeof p[1] === 'string' ? p[1] : '';
	const strokes = p[0].split('.').map((s) => {
		const out: number[] = [];
		for (const ch of s) {
			const v = ALPHA.indexOf(ch);
			if (v >= 0) out.push(v);
		}
		return out.length % 2 ? out.slice(0, -1) : out;
	});
	return { strokes, ink: strokes.map((_, i) => pal[ALPHA.indexOf(ix[i] ?? '0')] ?? 'ff8ad4'), mirror: p[3] !== 0 };
}

export function encodeDress(d0: Dress | undefined): DressPayload | undefined {
	const d = cleanDress(d0);
	if (!d) return undefined;
	const p: DressPayload = {};
	if (d.bow) p.b = d.bow;
	if (d.bow2) p.b2 = d.bow2;
	if (d.drawn) {
		p.d = encodeStrokes(d.drawn);
	}
	if (d.art) p.dd = d.art.map(encodeStrokes);
	if (d.wrap) p.w = d.wrap;
	if (d.wrapC) p.wc = d.wrapC;
	if (d.tile) p.t = encodeTile(d.tile);
	if (d.deco) {
		p.x = d.deco.map((x) => {
			const row: (string | number | number[])[] = [
				DECO_META[x.id].code,
				x.c ?? '',
				Math.round((x.x ?? 0) * 100),
				Math.round((x.y ?? 0) * 100),
				Math.round((x.z ?? 0) * 100),
				Math.round((x.s ?? 1) * 100),
			];
			const text = x.id === 'mine' ? `~${x.art}` : x.text;
			if (x.q) row.push(text ?? '', qToInts(x.q));
			else if (text) row.push(text);
			else {
				const def: (string | number)[] = ['', '', 0, 0, 0, 100];
				while (row.length > 1 && row[row.length - 1] === def[row.length - 1]) row.pop();
			}
			return row;
		});
	}
	return p;
}

export function decodeDress(p: unknown): Dress | undefined {
	if (!p || typeof p !== 'object') return undefined;
	const r = p as DressPayload;
	const d: Dress = {};
	if (typeof r.b === 'string') d.bow = r.b as BowStyle;
	if (typeof r.b2 === 'string') d.bow2 = r.b2;
	const bow = decodeStrokes(r.d);
	if (bow) d.drawn = bow;
	if (Array.isArray(r.dd)) {
		const pool = r.dd.slice(0, MAX_DRAWN_DECOS).map(decodeStrokes);
		// Keep slots aligned with the rows' indices; cleanDress drops gaps.
		d.art = pool as DrawnDeco[];
	}
	if (typeof r.w === 'string') d.wrap = r.w as WrapStyle;
	if (typeof r.wc === 'string') d.wrapC = r.wc;
	if (r.t) d.tile = decodeTile(r.t);
	if (Array.isArray(r.x)) {
		d.deco = [];
		for (const row of r.x.slice(0, MAX_DECOS)) {
			if (!Array.isArray(row)) continue;
			const id = DECO_IDS.find((k) => DECO_META[k].code === row[0]);
			if (!id) continue;
			const n = (i: number, def: number) => (typeof row[i] === 'number' ? (row[i] as number) : def);
			d.deco.push({
				id,
				...(typeof row[1] === 'string' && row[1] ? { c: row[1] } : {}),
				x: n(2, 0) / 100,
				y: n(3, 0) / 100,
				z: n(4, 0) / 100,
				s: n(5, 100) / 100,
				...(id === 'mine'
					? { art: /^~\d+$/.test(String(row[6])) ? Number((row[6] as string).slice(1)) : -1 }
					: typeof row[6] === 'string' && row[6]
						? { text: row[6] }
						: {}),
				...(Array.isArray(row[7]) ? { q: qFromInts(row[7]) } : {}),
			});
		}
	}
	return cleanDress(d);
}

/** Stable key for caching geometry. */
export function dressKey(d: Dress | undefined): string {
	const p = encodeDress(d);
	return p ? JSON.stringify(p) : '';
}

/** Raw pointer strokes → compact bow strokes (shares the flower simplifier). */
export function compactBow(raw: [number, number][][], inks: string[], mirror: boolean): DrawnBow | undefined {
	const keep: number[] = [];
	const strokes = compactStrokes(raw, MAX_BOW_POINTS, keep, MAX_BOW_STROKES);
	return cleanDrawnBow({ strokes, ink: keep.map((i) => inks[i] ?? 'ff8ad4'), mirror });
}
