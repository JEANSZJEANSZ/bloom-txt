import { cleanFriend, friendFrames, friendKey, MAX_FRIENDS, type CritterMotion, type CustomCritter } from './customCritter';
import type { CritterId, CritterPlacement } from './types';

export const CRITTER_IDS: CritterId[] = ['ladybug', 'bee', 'butterfly', 'snail', 'dragonfly', 'firefly'];

/** Figure-eight flight: speed (rad/s), width and height (world units), bob, phase offset, optional dart (speed surges). */
export type FlyParams = {
	speed: number;
	width: number;
	height: number;
	bob: number;
	phase: number;
	dart?: number;
	/** Trail length in the 3D renderer (retro draws one fewer). */
	trail: number;
	trailColor: string;
};

/** Ping-pong along a stem: base speed, per-friend speed step, rest threshold (0–1 of a sine), rest rate, and optional stall (1 = truly stops). */
export type CrawlParams = { speed: number; spread: number; rest: number; restHz: number; stall?: number };

export type CritterTraits = {
	motion: CritterMotion;
	/** Frame changes per second. */
	hz: number;
	fly?: FlyParams;
	crawl?: CrawlParams;
	/** Pulsing glow: brighter body and a faint halo. */
	glow?: boolean;
};

export type CritterMeta = CritterTraits & { id: CritterId; name: string; blurb: string; preview: string };

export const CRITTER_META: CritterMeta[] = [
	{
		id: 'ladybug',
		name: 'Ladybug',
		blurb: 'A tiny red guest that crawls the stems.',
		preview: '(@)',
		motion: 'crawl',
		hz: 2.2,
		crawl: { speed: 0.13, spread: 0.03, rest: 0.72, restHz: 0.55 },
	},
	{
		id: 'bee',
		name: 'Bee',
		blurb: 'Buzzes a figure-eight around the bunch.',
		preview: '>o<',
		motion: 'fly',
		hz: 9,
		fly: { speed: 0.72, width: 1.08, height: 1.12, bob: 0.16, phase: 0, trail: 7, trailColor: '#e8d48a' },
	},
	{
		id: 'butterfly',
		name: 'Butterfly',
		blurb: 'Soft wings, a slower loop in the air.',
		preview: '}o{',
		motion: 'fly',
		hz: 4,
		fly: { speed: 0.42, width: 1.22, height: 1.35, bob: 0.22, phase: 0.7, trail: 5, trailColor: '#d8b8ff' },
	},
	{
		id: 'snail',
		name: 'Snail',
		blurb: 'Takes the stems very slowly, and stops to rest.',
		preview: '@_/',
		motion: 'crawl',
		hz: 1.4,
		crawl: { speed: 0.075, spread: 0.015, rest: 0.45, restHz: 0.4, stall: 1 },
	},
	{
		id: 'dragonfly',
		name: 'Dragonfly',
		blurb: 'Darts about, quick and glittering.',
		preview: '=o=',
		motion: 'fly',
		hz: 11,
		fly: { speed: 0.95, width: 1.35, height: 1.2, bob: 0.07, phase: 1.1, dart: 0.9, trail: 4, trailColor: '#9ff0e0' },
	},
	{
		id: 'firefly',
		name: 'Firefly',
		blurb: 'Drifts slow and glows like a small lamp.',
		preview: '.o.',
		motion: 'fly',
		hz: 3,
		glow: true,
		fly: { speed: 0.3, width: 1.0, height: 1.3, bob: 0.3, phase: 2.1, trail: 3, trailColor: '#c8ff6a' },
	},
];

const META_BY_ID = new Map(CRITTER_META.map((m) => [m.id, m]));

export function isCritterId(v: unknown): v is CritterId {
	return typeof v === 'string' && (CRITTER_IDS as string[]).includes(v);
}

/** Motion params for a preset, or for a hand-drawn friend (crawls like a ladybug, flies like a butterfly). */
export function critterTraits(who: CritterId | CritterPlacement): CritterTraits {
	const id = typeof who === 'string' ? who : who.id;
	if (id !== 'custom') return META_BY_ID.get(id)!;
	const c = typeof who === 'string' ? undefined : who.custom;
	if (c?.motion === 'crawl') return { motion: 'crawl', hz: 2.2, crawl: META_BY_ID.get('ladybug')!.crawl };
	return {
		motion: 'fly',
		hz: 5,
		fly: { speed: 0.5, width: 1.15, height: 1.25, bob: 0.2, phase: 0.3, trail: 5, trailColor: c ? `#${c.ink[0]}` : '#e8e0ff' },
	};
}

/** Display name for a placement. */
export function critterName(p: CritterPlacement): string {
	if (p.id === 'custom') return p.custom?.name || 'My friend';
	return META_BY_ID.get(p.id)?.name ?? p.id;
}

export type CritterGlyph = { dx: number; dy: number; ch: string; color: string };

const RED = '#ff3b3b';
const RED_DIM = '#c42a2a';
const BLACK = '#2a1a14';
const YELLOW = '#ffd24a';
const GOLD = '#f0b429';
const BROWN = '#3a2a10';
const WING = '#fff6c8';
const LILAC = '#c46bff';
const PINK = '#ff8ad4';
const SKY = '#7ad7ff';
const WING_B = '#f4e9ff';
const SHELL = '#b0732e';
const SHELL_DIM = '#8a5420';
const SNAIL_BODY = '#e0bf94';
const DRAGON = '#2a7bff';
const DRAGON_WING = '#5ee6d0';
const FLY_GLOW = '#e4ff5c';
const FLY_WING = '#8fd65a';

/** Two or three flap / crawl frames, anchored at the body. */
export function critterFrames(who: CritterId | CritterPlacement): CritterGlyph[][] {
	const id = typeof who === 'string' ? who : who.id;
	if (id === 'custom') return typeof who === 'string' || !who.custom ? [[], [], []] : friendFrames(who.custom);
	if (id === 'ladybug') {
		return [
			[
				{ dx: -1, dy: 0, ch: '(', color: RED },
				{ dx: 0, dy: 0, ch: '@', color: BLACK },
				{ dx: 1, dy: 0, ch: ')', color: RED },
			],
			[
				{ dx: -1, dy: 0, ch: '(', color: RED },
				{ dx: 0, dy: 0, ch: ':', color: BLACK },
				{ dx: 1, dy: 0, ch: ')', color: RED_DIM },
			],
			[
				{ dx: -1, dy: 0, ch: '(', color: RED_DIM },
				{ dx: 0, dy: 0, ch: '*', color: BLACK },
				{ dx: 1, dy: 0, ch: ')', color: RED },
			],
		];
	}
	if (id === 'bee') {
		return [
			[
				{ dx: -1, dy: 0, ch: '>', color: WING },
				{ dx: 0, dy: 0, ch: 'o', color: GOLD },
				{ dx: 1, dy: 0, ch: '<', color: WING },
			],
			[
				{ dx: -1, dy: 0, ch: '-', color: YELLOW },
				{ dx: 0, dy: 0, ch: 'o', color: BROWN },
				{ dx: 1, dy: 0, ch: '-', color: YELLOW },
			],
			[
				{ dx: -1, dy: 0, ch: '~', color: WING },
				{ dx: 0, dy: 0, ch: '*', color: GOLD },
				{ dx: 1, dy: 0, ch: '~', color: WING },
			],
		];
	}
	if (id === 'snail') {
		return [
			[
				{ dx: -1, dy: 0, ch: '@', color: SHELL },
				{ dx: 0, dy: 0, ch: '_', color: SNAIL_BODY },
				{ dx: 1, dy: 0, ch: '/', color: SNAIL_BODY },
			],
			[
				{ dx: -1, dy: 0, ch: '@', color: SHELL },
				{ dx: 0, dy: 0, ch: '~', color: SNAIL_BODY },
				{ dx: 1, dy: 0, ch: '|', color: SNAIL_BODY },
			],
			[
				{ dx: -1, dy: 0, ch: '@', color: SHELL_DIM },
				{ dx: 0, dy: 0, ch: '_', color: SNAIL_BODY },
				{ dx: 1, dy: 0, ch: '\\', color: SNAIL_BODY },
			],
		];
	}
	if (id === 'dragonfly') {
		return [
			[
				{ dx: -1, dy: 0, ch: '=', color: DRAGON_WING },
				{ dx: 0, dy: 0, ch: 'o', color: DRAGON },
				{ dx: 1, dy: 0, ch: '=', color: DRAGON_WING },
			],
			[
				{ dx: -1, dy: 0, ch: '-', color: DRAGON_WING },
				{ dx: 0, dy: 0, ch: 'o', color: DRAGON },
				{ dx: 1, dy: 0, ch: '-', color: DRAGON_WING },
			],
			[
				{ dx: -1, dy: 0, ch: '~', color: DRAGON_WING },
				{ dx: 0, dy: 0, ch: 'O', color: DRAGON },
				{ dx: 1, dy: 0, ch: '~', color: DRAGON_WING },
			],
		];
	}
	if (id === 'firefly') {
		return [
			[
				{ dx: -1, dy: 0, ch: '.', color: FLY_WING },
				{ dx: 0, dy: 0, ch: 'o', color: FLY_GLOW },
				{ dx: 1, dy: 0, ch: '.', color: FLY_WING },
			],
			[
				{ dx: -1, dy: 0, ch: ',', color: FLY_WING },
				{ dx: 0, dy: 0, ch: 'o', color: FLY_GLOW },
				{ dx: 1, dy: 0, ch: ',', color: FLY_WING },
			],
			[
				{ dx: -1, dy: 0, ch: "'", color: FLY_WING },
				{ dx: 0, dy: 0, ch: 'O', color: FLY_GLOW },
				{ dx: 1, dy: 0, ch: "'", color: FLY_WING },
			],
		];
	}
	return [
		[
			{ dx: -1, dy: 0, ch: '}', color: LILAC },
			{ dx: 0, dy: 0, ch: 'o', color: PINK },
			{ dx: 1, dy: 0, ch: '{', color: LILAC },
		],
		[
			{ dx: -1, dy: 0, ch: '{', color: SKY },
			{ dx: 0, dy: 0, ch: 'O', color: PINK },
			{ dx: 1, dy: 0, ch: '}', color: SKY },
		],
		[
			{ dx: -1, dy: 0, ch: '\\', color: WING_B },
			{ dx: 0, dy: 0, ch: 'o', color: LILAC },
			{ dx: 1, dy: 0, ch: '/', color: WING_B },
		],
	];
}

export type FlyingKind = 'bee' | 'butterfly' | 'dragonfly' | 'firefly';

/** Lemniscate path in XZ, with a gentle vertical bob. World space, not bouquet space. */
export function flyerPose(
	kind: FlyingKind | FlyParams,
	index: number,
	time: number,
): { x: number; y: number; z: number } {
	const f = typeof kind === 'string' ? META_BY_ID.get(kind)!.fly! : kind;
	const phase = index * 1.9 + f.phase;
	let t = time * f.speed + phase;
	// Darting: surges and lulls along the same loop.
	if (f.dart) t += f.dart * Math.sin(t * 2.3);
	const w = f.width + (index % 3) * 0.1;
	const y0 = f.height + (index % 3) * 0.16;
	return {
		x: w * Math.sin(t),
		y: y0 + f.bob * Math.sin(t * 2 + phase),
		z: w * Math.sin(t) * Math.cos(t),
	};
}

/** Ping-pong along a stem, with rests. Returns 0–1 along plus a sit flag. */
export function crawlAlong(index: number, time: number, p: CrawlParams = META_BY_ID.get('ladybug')!.crawl!): { along: number; sitting: boolean } {
	const phase = index * 1.3 + 0.2;
	const speed = p.speed + (index % 3) * p.spread;
	const arg = time * p.restHz + phase;
	const sit = Math.sin(arg) > p.rest;
	let t = time * speed + phase;
	// Stall: the pace dips to a standstill at each rest instead of only changing pose.
	if (p.stall) t += p.stall * (speed / p.restHz) * Math.cos(arg);
	const cycle = t % 2;
	const raw = cycle < 1 ? cycle : 2 - cycle;
	const along = 0.18 + raw * 0.74;
	return { along, sitting: sit };
}

export function flapFrame(who: CritterId | CritterPlacement, time: number, index: number, sitting = false): number {
	const tr = critterTraits(who);
	if (tr.motion === 'crawl' && sitting) return 0;
	return Math.floor(time * tr.hz + index * 1.7) % 3;
}

/** 0–1 glow level for a pulsing friend. Steady (not pulsing) when motion is off. */
export function glowLevel(time: number, index: number, animate: boolean): number {
	if (!animate) return 0.75;
	return 0.5 + 0.5 * Math.sin(time * 2.4 + index * 1.3);
}

/** Faint halo ring drawn around a glowing friend. */
export const GLOW_HALO: { dx: number; dy: number; ch: string }[] = [
	{ dx: -2, dy: 0, ch: '.' },
	{ dx: 2, dy: 0, ch: '.' },
	{ dx: 0, dy: -1, ch: "'" },
	{ dx: 0, dy: 1, ch: '.' },
];
export const GLOW_HALO_COLOR = '#d8ff6a';

export function normalizeCritters(raw: unknown, cap: number): CritterPlacement[] {
	if (!Array.isArray(raw)) return [];
	const out: CritterPlacement[] = [];
	const designs = new Set<string>();
	for (const item of raw) {
		if (out.length >= cap) break;
		const o = item && typeof item === 'object' ? (item as { id?: unknown; custom?: unknown }) : null;
		const id = typeof item === 'string' ? item : o?.id;
		if (isCritterId(id)) out.push({ id });
		else if (id === 'custom') {
			const custom = cleanFriend(o?.custom);
			if (!custom) continue;
			const k = friendKey(custom);
			if (!designs.has(k)) {
				if (designs.size >= MAX_FRIENDS) continue;
				designs.add(k);
			}
			out.push({ id: 'custom', custom });
		}
	}
	return out;
}
