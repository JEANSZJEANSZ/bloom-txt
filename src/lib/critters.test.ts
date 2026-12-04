import { describe, expect, it } from 'vitest';
import { crawlAlong, critterFrames, critterTraits, CRITTER_META, flapFrame, flyerPose, glowLevel, normalizeCritters } from './critters';
import { FRIEND_H, FRIEND_W, friendFrames, presetFriend, cleanFriend, cleanFriendName, decodeFriend, encodeFriend } from './customCritter';
import { DEFAULT_FLOWERS } from './defaults';
import { renderBouquet } from './render';
import { renderBouquet as renderBouquetRetro } from './renderRetro';

/** FNV-1a over the JSON text: enough to pin output without a Node import. */
function h(v: unknown): string {
	let x = 0x811c9dc5;
	for (const ch of JSON.stringify(v)) x = Math.imul(x ^ ch.charCodeAt(0), 0x01000193) >>> 0;
	return x.toString(16);
}

/** Only the critter cells of a render, with position, glyph and colour. */
function critterCells(grid: ReturnType<typeof renderBouquet>['grid']) {
	const out: [number, number, string, string][] = [];
	grid.forEach((row, y) => row.forEach((c, x) => c?.kind === 'critter' && out.push([x, y, c.ch, c.color])));
	return out;
}

describe('critter pins (existing three stay byte-identical)', () => {
	it('frames', () => {
		expect(h(critterFrames('ladybug'))).toBe('9200f3b');
		expect(h(critterFrames('bee'))).toBe('441f540e');
		expect(h(critterFrames('butterfly'))).toBe('f585d45');
	});
	it('motion curves and flap frames', () => {
		const ts = [0, 0.37, 1.1, 2.9, 7.3, 21.6];
		const fly = ['bee', 'butterfly'].flatMap((k) =>
			[0, 1, 2, 4].flatMap((i) => ts.map((t) => flyerPose(k as 'bee', i, t))),
		);
		expect(h(fly)).toBe('d3edce2a');
		const crawl = [1, 2, 3, 5].flatMap((i) => ts.map((t) => crawlAlong(i, t)));
		expect(h(crawl)).toBe('7db7256a');
		const flaps = (['ladybug', 'bee', 'butterfly'] as const).flatMap((id) =>
			[0, 1, 3].flatMap((i) => ts.flatMap((t) => [flapFrame(id, t, i), flapFrame(id, t, i, true)])),
		);
		expect(h(flaps)).toBe('b64897a5');
	});
	it('3D and retro renders', () => {
		const critters = [{ id: 'bee' as const }, { id: 'ladybug' as const }, { id: 'butterfly' as const }, { id: 'ladybug' as const }];
		const base = { flowers: DEFAULT_FLOWERS, complete: true, critters, particles: false, animateCritters: true };
		const a = [0.4, 2.4, 5.1].map((time) => critterCells(renderBouquet({ ...base, critterIntro: 1, time }).grid));
		const b = [0.4, 2.4, 5.1].map((time) => critterCells(renderBouquetRetro({ ...base, critterIntro: 1, time }).grid));
		const c = critterCells(renderBouquet({ ...base, critterIntro: 0.5, time: 3 }).grid);
		const d = critterCells(renderBouquetRetro({ ...base, critterIntro: 1, animateCritters: false, time: 3 }).grid);
		expect(h(a)).toBe('3c50c0af');
		expect(h(b)).toBe('3d9de426');
		expect(h(c)).toBe('ec5d00bb');
		expect(h(d)).toBe('19e1efe8');
	});
});

describe('new presets and dispatch', () => {
	it('every preset carries its motion params', () => {
		for (const m of CRITTER_META) {
			expect(m.motion === 'fly' ? m.fly : m.crawl).toBeTruthy();
			expect(critterFrames(m.id)).toHaveLength(3);
		}
		expect(critterTraits('snail').motion).toBe('crawl');
		expect(critterTraits('dragonfly').motion).toBe('fly');
		expect(critterTraits('firefly').glow).toBe(true);
		expect(critterTraits('ladybug').glow).toBeUndefined();
		expect(critterTraits({ id: 'custom', custom: presetFriend('bug') }).motion).toBe('crawl');
		expect(critterTraits({ id: 'custom', custom: presetFriend('bird') }).motion).toBe('fly');
	});
	it('snail is slower than the ladybug and stops to rest', () => {
		const a = (id: 'snail' | 'ladybug') => {
			const c = critterTraits(id).crawl!;
			let dist = 0;
			let still = 0;
			let prev = crawlAlong(1, 0, c).along;
			for (let t = 0.1; t < 120; t += 0.1) {
				const cur = crawlAlong(1, t, c).along;
				dist += Math.abs(cur - prev);
				if (Math.abs(cur - prev) < 0.0005) still++;
				prev = cur;
			}
			return { dist, still };
		};
		expect(a('snail').dist).toBeLessThan(a('ladybug').dist * 0.7);
		expect(a('snail').still).toBeGreaterThan(a('ladybug').still);
	});
	it('dragonfly is quicker and glow pulses (steady when still)', () => {
		const path = (k: 'bee' | 'dragonfly') => {
			let d = 0;
			let p = flyerPose(k, 0, 0);
			for (let t = 0.05; t < 10; t += 0.05) {
				const q = flyerPose(k, 0, t);
				d += Math.hypot(q.x - p.x, q.z - p.z);
				p = q;
			}
			return d;
		};
		expect(path('dragonfly')).toBeGreaterThan(path('bee') * 0.9);
		const levels = [0, 0.7, 1.4, 2.1].map((t) => glowLevel(t, 0, true));
		expect(Math.max(...levels) - Math.min(...levels)).toBeGreaterThan(0.2);
		expect(glowLevel(0, 0, false)).toBe(glowLevel(5, 3, false));
	});
	it('renders the new presets in both renderers', () => {
		for (const id of ['snail', 'dragonfly', 'firefly'] as const) {
			const o = { flowers: DEFAULT_FLOWERS, complete: true, critters: [{ id }], particles: false, animateCritters: true, critterIntro: 1, time: 3 };
			expect(critterCells(renderBouquet(o).grid).length).toBeGreaterThan(1);
			expect(critterCells(renderBouquetRetro(o).grid).length).toBeGreaterThan(1);
		}
	});
});

describe('crawlers are visible in 3D', () => {
	it('a lone ladybug and a lone snail draw on the default bouquet at several times', () => {
		for (const id of ['ladybug', 'snail'] as const)
			for (const time of [0.4, 2.4, 5.1, 9, 30]) {
				const o = { flowers: DEFAULT_FLOWERS, complete: true, critters: [{ id }], particles: false, animateCritters: true, critterIntro: 1, time };
				expect(critterCells(renderBouquet(o).grid).length, `${id} @${time}`).toBeGreaterThan(0);
				expect(critterCells(renderBouquet({ ...o, animateCritters: false }).grid).length).toBeGreaterThan(0);
			}
	});
});

describe('drawn friends', () => {
	it('turns a sprite into ASCII frames anchored at the centre', () => {
		for (const kind of ['bug', 'bird', 'fish', 'ghost'] as const) {
			const f = presetFriend(kind);
			const filled = f.cells.filter(Boolean).length;
			const frames = friendFrames(f);
			expect(frames).toHaveLength(3);
			for (const fr of frames) {
				expect(fr.length).toBeGreaterThan(0);
				expect(fr.length).toBeLessThanOrEqual(filled);
				for (const g of fr) {
					expect(g.ch).toMatch(/^[ -~]$/);
					expect(g.color).toMatch(/^#[0-9a-f]{6}$/);
					expect(g.dx).toBeGreaterThanOrEqual(-FRIEND_W / 2);
					expect(g.dx).toBeLessThan(FRIEND_W / 2);
					expect(g.dy).toBeGreaterThanOrEqual(-FRIEND_H / 2 - 1);
					expect(g.dy).toBeLessThanOrEqual(FRIEND_H / 2);
				}
			}
			expect(frames[0].length).toBe(filled);
		}
	});
	it('flyers flap the outer columns, crawlers hop whole', () => {
		const bird = friendFrames(presetFriend('bird'));
		const wing = (fr: typeof bird[0]) => fr.find((g) => g.dx === -4)!.dy;
		expect(wing(bird[1])).toBe(wing(bird[0]) - 1);
		expect(wing(bird[2])).toBe(wing(bird[0]) + 1);
		const mid = (fr: typeof bird[0]) => fr.find((g) => g.dx === 0)!.dy;
		expect(mid(bird[1])).toBe(mid(bird[0]));
		const bug = friendFrames(presetFriend('bug'));
		expect(bug[1].map((g) => g.dy)).toEqual(bug[0].map((g) => g.dy - 1));
	});
	it('cleans, round-trips and sanitises', () => {
		const f = { ...presetFriend('ghost'), name: '  <b>Boo</b>   very long name indeed ' };
		expect(cleanFriendName(f.name).length).toBeLessThanOrEqual(12);
		expect(cleanFriendName(f.name)).not.toMatch(/[<>]/);
		const back = decodeFriend(JSON.parse(JSON.stringify(encodeFriend(f))))!;
		expect(back).toEqual(cleanFriend(f));
		expect(cleanFriend({ ...f, cells: new Array(32).fill(0) })).toBeUndefined();
		expect(cleanFriend({ ...f, cells: f.cells.map((v) => (v ? 9 : 0)) })).toBeUndefined();
	});
	it('normalises drafts: presets, drawn, junk and the two-design cap', () => {
		const d = (k: 'bug' | 'bird' | 'fish') => ({ id: 'custom', custom: presetFriend(k) });
		const out = normalizeCritters(['bee', { id: 'snail' }, { id: 'nope' }, { id: 'custom' }, d('bug'), d('bird'), d('fish'), d('bug')], 6);
		expect(out.map((c) => c.id)).toEqual(['bee', 'snail', 'custom', 'custom', 'custom']);
	});
	it('draws a multi-row friend through both renderers', () => {
		const o = { flowers: DEFAULT_FLOWERS, complete: true, critters: [{ id: 'custom' as const, custom: presetFriend('bird') }, { id: 'custom' as const, custom: presetFriend('bug') }], particles: false, animateCritters: false, critterIntro: 1, time: 3 };
		for (const cells of [critterCells(renderBouquet(o).grid), critterCells(renderBouquetRetro(o).grid)]) {
			expect(cells.length).toBeGreaterThan(4);
			expect(new Set(cells.map((c) => c[1])).size).toBeGreaterThan(1);
		}
	});
});
