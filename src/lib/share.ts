import { compressToEncodedURIComponent, decompressFromEncodedURIComponent } from 'lz-string';
import { isCritterId } from './critters';
import { cleanFriend, decodeFriend, encodeFriend, friendKey, MAX_FRIENDS, type CustomCritter } from './customCritter';
import { isFlowerId } from './flowers';
import { COLOR_ORDER } from './palette';
import { clampDetail, DEFAULT_DETAIL } from './look';
import { decodeMusic, encodeMusic } from './music';
import { DEFAULT_RIBBON, isRibbonId, ribbonOf } from './ribbon';
import { decodeDress, encodeDress } from './dress';
import { CUSTOM_BASE, customKey, decodeCustom, encodeCustom, isHex6, MAX_CUSTOM_FLOWERS, type CustomFlower } from './customFlower';
import type { ColorId, CritterPlacement, FlowerTransform, FlowerTuple, Gift, GiftPayload, OccasionId, Placement } from './types';
import { LIMITS } from './types';
import { qFromInts, qToInts } from './rot3';

const OCCASIONS: OccasionId[] = ['love', 'birthday', 'thanks', 'surprise', 'because'];

/**
 * Colour field of a flower tuple: a preset name ('red') or a free colour,
 * written as 6 hex digits without '#' to keep links short.
 */
function colorFrom(v: unknown): ColorId | null {
	if (typeof v !== 'string') return null;
	if ((COLOR_ORDER as string[]).includes(v)) return v as ColorId;
	const h = v.replace(/^#/, '').toLowerCase();
	return /^[0-9a-f]{6}$/.test(h) ? (`#${h}` as ColorId) : null;
}
const colorTo = (c: ColorId): string => (c.startsWith('#') ? c.slice(1) : c);

function isOccasion(v: unknown): v is OccasionId {
	return typeof v === 'string' && (OCCASIONS as string[]).includes(v);
}

function clip(s: unknown, max: number): string {
	return String(s ?? '')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, max);
}

const T_LIMIT = { pos: 0.8, sMin: 0.5, sMax: 1.8 };

/** Hand placement → trailing ints [x, y, z, scale%, spin°], trimmed of defaults. */
export function transformTuple(t?: FlowerTransform): number[] {
	if (!t) return [];
	const q = (v: number | undefined) => Math.round(Math.max(-T_LIMIT.pos, Math.min(T_LIMIT.pos, v ?? 0)) * 100);
	const s = Math.round(Math.max(T_LIMIT.sMin, Math.min(T_LIMIT.sMax, t.s ?? 1)) * 100);
	let r = Math.round((((t.r ?? 0) * 180) / Math.PI) % 360);
	if (r < 0) r += 360;
	const out = [q(t.x), q(t.y), q(t.z), s, r, ...qToInts(t.q)];
	const def = [0, 0, 0, 100, 0, 0, 0, 0];
	while (out.length && out[out.length - 1] === def[out.length - 1]) out.pop();
	return out;
}

export function transformFrom(rest: unknown[]): FlowerTransform | undefined {
	if (!rest.length) return undefined;
	const n = (i: number, d: number) => (typeof rest[i] === 'number' && Number.isFinite(rest[i]) ? (rest[i] as number) : d);
	const clampP = (v: number) => Math.max(-T_LIMIT.pos, Math.min(T_LIMIT.pos, v / 100));
	const t: FlowerTransform = {};
	const x = clampP(n(0, 0));
	const y = clampP(n(1, 0));
	const z = clampP(n(2, 0));
	const s = Math.max(T_LIMIT.sMin, Math.min(T_LIMIT.sMax, n(3, 100) / 100));
	const r = ((n(4, 0) % 360) * Math.PI) / 180;
	if (x) t.x = x;
	if (y) t.y = y;
	if (z) t.z = z;
	if (s !== 1) t.s = s;
	if (r) t.r = r;
	const qq = rest.length > 5 ? qFromInts(rest.slice(5, 8)) : undefined;
	if (qq) t.q = qq;
	return Object.keys(t).length ? t : undefined;
}

export function toPayload(gift: Gift): GiftPayload {
	// Critters: presets by id; hand-drawn friends pooled (deduplicated) into `cd` as "~N".
	const friends: CustomCritter[] = [];
	const friendKeys: string[] = [];
	const critters: string[] = [];
	for (const c of (gift.critters ?? []).slice(0, LIMITS.critters)) {
		if (isCritterId(c.id)) critters.push(c.id);
		else if (c.id === 'custom') {
			const clean = cleanFriend(c.custom);
			if (!clean) continue;
			const k = friendKey(clean);
			let ix = friendKeys.indexOf(k);
			if (ix < 0) {
				if (friends.length >= MAX_FRIENDS) continue;
				ix = friends.length;
				friends.push(clean);
				friendKeys.push(k);
			}
			critters.push(`~${ix}`);
		}
	}
	const payload: GiftPayload = {
		v: 1,
		f: [],
		t: clip(gift.letter.to, LIMITS.to),
		s: clip(gift.letter.from, LIMITS.from),
		n: clip(gift.letter.note, LIMITS.note),
		m: String(gift.letter.message ?? '')
			.replace(/\r\n/g, '\n')
			.slice(0, LIMITS.message),
		o: isOccasion(gift.letter.occasion) ? gift.letter.occasion : 'because',
	};
	// Flowers, with hand-drawn ones pooled (deduplicated) into `cf`.
	const pool: CustomFlower[] = [];
	const poolKeys: string[] = [];
	for (const p of gift.flowers.slice(0, LIMITS.flowers)) {
		let id: string = p.id;
		if (p.custom) {
			const k = customKey(p.custom);
			let ix = poolKeys.indexOf(k);
			if (ix < 0) {
				if (pool.length >= MAX_CUSTOM_FLOWERS) continue;
				ix = pool.length;
				pool.push(p.custom);
				poolKeys.push(k);
			}
			id = `~${ix}`;
		}
		const paint = p.paint && p.paint !== p.color && colorFrom(colorTo(p.paint)) ? `-${colorTo(p.paint)}` : '';
		payload.f.push([id, colorTo(p.color) + paint, ...transformTuple(p.t)]);
	}
	if (pool.length) payload.cf = pool.map(encodeCustom);
	if (critters.length) payload.c = critters;
	if (friends.length) payload.cd = friends.map((f) => encodeFriend(f)!);
	if (gift.style === 'retro') payload.r = 'retro';
	const detail = clampDetail(gift.detail, DEFAULT_DETAIL);
	if (detail !== DEFAULT_DETAIL) payload.d = detail;
	const ribbon = ribbonOf(gift.ribbon);
	if (ribbon !== DEFAULT_RIBBON) payload.b = colorTo(ribbon as ColorId);
	const mu = encodeMusic(gift.music);
	if (mu) payload.mu = mu;
	if (isHex6(gift.bg)) payload.bg = gift.bg;
	const w = encodeDress(gift.dress);
	if (w) payload.w = w;
	return payload;
}

export function fromPayload(p: GiftPayload): Gift {
	const customs = (Array.isArray(p.cf) ? p.cf : []).slice(0, MAX_CUSTOM_FLOWERS).map(decodeCustom);
	const flowers: Placement[] = [];
	for (const tuple of Array.isArray(p.f) ? p.f.slice(0, LIMITS.flowers) : []) {
		if (!Array.isArray(tuple)) continue;
		const [c0, p0] = typeof tuple[1] === 'string' ? tuple[1].split('-', 2) : [];
		const color = colorFrom(c0);
		if (!color) continue;
		const paint = p0 ? colorFrom(p0) : null;
		const pt = paint && paint !== color ? { paint } : {};
		const [id, , ...rest] = tuple as FlowerTuple;
		const t = transformFrom(rest);
		if (typeof id === 'string' && id.startsWith('~')) {
			const custom = customs[Number(id.slice(1))];
			if (!custom) continue;
			flowers.push({ id: CUSTOM_BASE, color, custom, ...(t ? { t } : {}) });
		} else if (isFlowerId(id)) {
			flowers.push({ id, color, ...pt, ...(t ? { t } : {}) });
		}
	}

	const friends = (Array.isArray(p.cd) ? p.cd : []).slice(0, MAX_FRIENDS).map(decodeFriend);
	const critters: CritterPlacement[] = [];
	for (const id of (Array.isArray(p.c) ? p.c : []).slice(0, LIMITS.critters)) {
		if (isCritterId(id)) critters.push({ id });
		else if (typeof id === 'string' && /^~\d+$/.test(id)) {
			const custom = friends[Number(id.slice(1))];
			if (custom) critters.push({ id: 'custom', custom });
		}
	}

	const gift: Gift = {
		v: 1,
		flowers,
		letter: {
			to: clip(p.t, LIMITS.to),
			from: clip(p.s, LIMITS.from),
			note: clip(p.n, LIMITS.note),
			message: String(p.m ?? '').slice(0, LIMITS.message),
			occasion: isOccasion(p.o) ? p.o : 'because',
		},
		critters,
	};
	if (p.r === 'retro') gift.style = 'retro';
	if (p.d !== undefined) {
		const detail = clampDetail(p.d, DEFAULT_DETAIL);
		if (detail !== DEFAULT_DETAIL) gift.detail = detail;
	}
	const rb = typeof p.b === 'string' && /^[0-9a-fA-F]{6}$/.test(p.b) ? `#${p.b.toLowerCase()}` : p.b;
	if (isRibbonId(rb) && rb !== DEFAULT_RIBBON) gift.ribbon = rb;
	const music = decodeMusic(p.mu);
	if (music.kind !== 'none') gift.music = music;
	if (isHex6(p.bg)) gift.bg = p.bg;
	const dress = decodeDress(p.w);
	if (dress) gift.dress = dress;
	return gift;
}

export function encodeGift(gift: Gift): string {
	return compressToEncodedURIComponent(JSON.stringify(toPayload(gift)));
}

export function decodeGift(token: string): Gift | null {
	try {
		const raw = decompressFromEncodedURIComponent(token);
		if (!raw) return null;
		const data = JSON.parse(raw) as GiftPayload;
		if (!data || data.v !== 1 || !Array.isArray(data.f)) return null;
		return fromPayload(data);
	} catch {
		return null;
	}
}

export function parseRoute(
	hash: string,
): { page: 'builder' } | { page: 'gift'; token: string } {
	const h = hash.replace(/^#/, '').replace(/^\/+/, '');
	const m = h.match(/^gift\/(.+)$/);
	if (m) return { page: 'gift', token: decodeURIComponent(m[1]) };
	return { page: 'builder' };
}

export function giftHash(gift: Gift): string {
	return `#/gift/${encodeGift(gift)}`;
}

export function giftUrl(gift: Gift, origin?: string, path?: string): string {
	const baseOrigin = origin ?? (typeof location !== 'undefined' ? location.origin : '');
	const basePath = path ?? (typeof location !== 'undefined' ? location.pathname : '/');
	return `${baseOrigin}${basePath}${giftHash(gift)}`;
}

export function giftsEqual(a: Gift, b: Gift): boolean {
	return JSON.stringify(toPayload(a)) === JSON.stringify(toPayload(b));
}
