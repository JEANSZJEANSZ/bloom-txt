import { packCells, unpackCells } from './wrapTile';

/**
 * A hand-drawn little friend: a tiny pixel sprite (8 × 4 cells, up to 4 inks)
 * that either crawls the stems or flies around the bunch. Links carry it as
 * `[name, inks, packed cells, 'c' | 'f']` with the cells bit-packed (3 bits
 * each, the same packing as the wrapping-paper tile).
 */
export const FRIEND_W = 8;
export const FRIEND_H = 4;
export const MAX_FRIEND_INKS = 4;
/** Distinct hand-drawn designs a single gift can carry. */
export const MAX_FRIENDS = 2;
export const MAX_FRIEND_NAME = 12;

export type CritterMotion = 'crawl' | 'fly';

export type CustomCritter = {
	/** FRIEND_W × FRIEND_H cells, row-major from the top-left; 0 = empty, k = ink[k − 1]. */
	cells: number[];
	/** Ink colours, 6-digit hex without '#'. */
	ink: string[];
	motion: CritterMotion;
	name: string;
};

/** Link form: [name, inks, packed cells, 'c' (crawls) | 'f' (flies)]. */
export type FriendTuple = [string, string[], string, string];

const isHex = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{6}$/.test(v);

export function cleanFriendName(v: unknown): string {
	return String(v ?? '')
		.replace(/[^A-Za-z0-9 '.\-]/g, '')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, MAX_FRIEND_NAME);
}

export function emptyFriend(motion: CritterMotion = 'fly'): CustomCritter {
	return { cells: new Array(FRIEND_W * FRIEND_H).fill(0), ink: ['ff8ad4'], motion, name: '' };
}

/** Validate / normalise anything into a friend (undefined if unusable or blank). */
export function cleanFriend(raw: unknown): CustomCritter | undefined {
	if (!raw || typeof raw !== 'object') return undefined;
	const r = raw as CustomCritter;
	if (!Array.isArray(r.cells) || !Array.isArray(r.ink)) return undefined;
	const ink = r.ink
		.map((c) => (typeof c === 'string' ? c.replace(/^#/, '').toLowerCase() : ''))
		.filter(isHex)
		.slice(0, MAX_FRIEND_INKS);
	if (!ink.length) return undefined;
	const cells: number[] = new Array(FRIEND_W * FRIEND_H);
	let any = false;
	for (let i = 0; i < cells.length; i++) {
		const v = r.cells[i];
		cells[i] = typeof v === 'number' && v >= 1 && v <= ink.length ? v | 0 : 0;
		if (cells[i]) any = true;
	}
	if (!any) return undefined;
	return { cells, ink, motion: r.motion === 'crawl' ? 'crawl' : 'fly', name: cleanFriendName(r.name) };
}

export function encodeFriend(c0: CustomCritter): FriendTuple | undefined {
	const c = cleanFriend(c0);
	if (!c) return undefined;
	// Trailing empty cells are implicit.
	return [c.name, c.ink, packCells(c.cells).replace(/A+$/, ''), c.motion === 'crawl' ? 'c' : 'f'];
}

export function decodeFriend(t: unknown): CustomCritter | undefined {
	if (!Array.isArray(t) || t.length < 4) return undefined;
	const [name, ink, s, m] = t as FriendTuple;
	if (typeof s !== 'string' || s.length > 64 || !Array.isArray(ink)) return undefined;
	const cells = unpackCells(s, FRIEND_W * FRIEND_H);
	if (!cells) return undefined;
	return cleanFriend({ cells, ink, motion: m === 'c' ? 'crawl' : 'fly', name });
}

/** Stable key for deduplicating designs. */
export function friendKey(c: CustomCritter): string {
	const e = encodeFriend(c);
	return e ? JSON.stringify(e) : '';
}

/* ---------------------------------------------------------------- presets */

export type FriendPreset = 'bug' | 'bird' | 'fish' | 'ghost';
export const FRIEND_PRESETS: FriendPreset[] = ['bug', 'bird', 'fish', 'ghost'];
export const FRIEND_PRESET_LABEL: Record<FriendPreset, string> = { bug: 'Bug', bird: 'Bird', fish: 'Fish', ghost: 'Ghost' };

const ART: Record<FriendPreset, { motion: CritterMotion; ink: string[]; rows: string[] }> = {
	bug: {
		motion: 'crawl',
		ink: ['e3142e', '2a1a14'],
		rows: ['..2..2..', '.111111.', '11211211', '.2.11.2.'],
	},
	bird: {
		motion: 'fly',
		ink: ['4da3ff', '2a1a14', 'ffd23d'],
		rows: ['11....11', '.111111.', '..1121..', '...33...'],
	},
	fish: {
		motion: 'fly',
		ink: ['ff8a3d', '2a1a14'],
		rows: ['..111...', '.11211.1', '11111111', '..111..1'],
	},
	ghost: {
		motion: 'fly',
		ink: ['f6f3ec', '2a1a14'],
		rows: ['..1111..', '.112112.', '.111111.', '.1.11.1.'],
	},
};

export function presetFriend(kind: FriendPreset): CustomCritter {
	const a = ART[kind];
	const cells = a.rows.flatMap((row) => [...row].map((ch) => (ch === '.' ? 0 : Number(ch))));
	return { cells, ink: [...a.ink], motion: a.motion, name: FRIEND_PRESET_LABEL[kind] };
}

/* ----------------------------------------------------------------- frames */

export type FriendGlyph = { dx: number; dy: number; ch: string; color: string };

/** Glyph by how many of the four neighbours are filled: dense interior reads heavier. */
const BY_DENSITY = ['.', '.', 'o', '#', '@'];

const frameCache = new WeakMap<CustomCritter, FriendGlyph[][]>();

/**
 * Three frames, anchored at the middle of the sprite (dx = col − 4, dy = row − 2).
 * Flyers flap by lifting / dropping the outer columns one row; crawlers hop
 * the whole body up one row on the middle frame.
 */
export function friendFrames(c: CustomCritter): FriendGlyph[][] {
	const hit = frameCache.get(c);
	if (hit) return hit;
	const clean = cleanFriend(c);
	const frames: FriendGlyph[][] = [[], [], []];
	if (clean) {
		const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < FRIEND_W && y < FRIEND_H ? clean.cells[y * FRIEND_W + x] : 0);
		for (let f = 0; f < 3; f++) {
			const seen = new Map<string, FriendGlyph>();
			for (let y = 0; y < FRIEND_H; y++) {
				for (let x = 0; x < FRIEND_W; x++) {
					const v = at(x, y);
					if (!v) continue;
					const n = (at(x - 1, y) ? 1 : 0) + (at(x + 1, y) ? 1 : 0) + (at(x, y - 1) ? 1 : 0) + (at(x, y + 1) ? 1 : 0);
					let lift = 0;
					if (clean.motion === 'fly') {
						const outer = x < 2 || x >= FRIEND_W - 2;
						if (outer && f === 1) lift = -1;
						if (outer && f === 2) lift = 1;
					} else if (f === 1) lift = -1;
					const dx = x - FRIEND_W / 2;
					const dy = y - FRIEND_H / 2 + lift;
					seen.set(`${dx},${dy}`, { dx, dy, ch: BY_DENSITY[n], color: `#${clean.ink[v - 1]}` });
				}
			}
			frames[f] = [...seen.values()];
		}
	}
	frameCache.set(c, frames);
	return frames;
}
