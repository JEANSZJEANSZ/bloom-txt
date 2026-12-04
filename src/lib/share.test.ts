import { describe, expect, it } from 'vitest';
import { DEFAULT_FLOWERS, sampleGift } from './defaults';
import { clampDetail, DEFAULT_DETAIL, DEFAULT_STYLE, MIN_COLS } from './look';
import { gridForDetail, preferredGrid, preferredRetroGrid } from './motion';
import { gridToPlainText, measureStemJoints, renderBouquet } from './render';
import { measureStemJoints as measureStemJointsRetro, renderBouquet as renderBouquetRetro } from './renderRetro';
import { TUNES, TUNE_IDS, cleanClip, clipError, decodeMusic, encodeMusic, formatTime, musicOf, parseTime, parseYouTubeUrl, tuneUrl } from './music';
import { DEFAULT_RIBBON } from './ribbon';
import { decodeGift, encodeGift, fromPayload, giftsEqual, parseRoute, toPayload } from './share';
import { surpriseBouquet } from './surprise';
import { compressToEncodedURIComponent, decompressFromEncodedURIComponent } from 'lz-string';
import { CRITTER_IDS } from './critters';
import { friendKey, presetFriend } from './customCritter';
import legacyToken from './legacyToken.json';
import { LIMITS, type Gift } from './types';

describe('share encoding', () => {
	it('round-trips a sample gift exactly', () => {
		const gift = sampleGift();
		const token = encodeGift(gift);
		expect(token.length).toBeGreaterThan(10);
		const back = decodeGift(token);
		expect(back).not.toBeNull();
		expect(giftsEqual(gift, back!)).toBe(true);
		expect(back!.flowers).toEqual(gift.flowers);
		expect(back!.letter).toEqual({
			...gift.letter,
			// clip() trims; sample is already tidy
			to: gift.letter.to,
			from: gift.letter.from,
			note: gift.letter.note,
		});
	});

	it('round-trips via payload shape', () => {
		const gift = sampleGift();
		expect(fromPayload(toPayload(gift))).toEqual(gift);
	});

	it('survives a long letter and a full bouquet', () => {
		const bunch = surpriseBouquet(16);
		const gift: Gift = {
			v: 1,
			flowers: bunch.length ? bunch : DEFAULT_FLOWERS,
			letter: {
				to: 'Alexandria-Maximilienne de la Fleur',
				from: 'Your friend in the garden',
				note: 'you are my forever wildflower, even in November',
				message: 'Hello!\n\n'.repeat(40) + 'Love always.',
				occasion: 'birthday',
			},
			critters: [{ id: 'bee' }, { id: 'ladybug' }, { id: 'butterfly' }],
		};
		const back = decodeGift(encodeGift(gift));
		expect(back).not.toBeNull();
		expect(giftsEqual(gift, back!)).toBe(true);
	});

	it('rejects garbage tokens', () => {
		expect(decodeGift('')).toBeNull();
		expect(decodeGift('not-a-real-token')).toBeNull();
		expect(decodeGift('%%%')).toBeNull();
	});

	it('parses gift and builder routes', () => {
		expect(parseRoute('')).toEqual({ page: 'builder' });
		expect(parseRoute('#/')).toEqual({ page: 'builder' });
		expect(parseRoute('#/gift/abc123')).toEqual({ page: 'gift', token: 'abc123' });
		expect(parseRoute('#gift/abc123')).toEqual({ page: 'gift', token: 'abc123' });
	});

	it('omits critters from older-style payloads and still decodes them', () => {
		const bare: Gift = { ...sampleGift(), critters: [] };
		const payload = toPayload(bare);
		expect(payload.c).toBeUndefined();
		const back = decodeGift(encodeGift(bare));
		expect(back).not.toBeNull();
		expect(back!.critters).toEqual([]);
		expect(back!.flowers).toEqual(bare.flowers);
	});

	it('round-trips bees, ladybugs, and butterflies in the share link', () => {
		const gift = sampleGift();
		expect(toPayload(gift).c).toEqual(['bee', 'ladybug']);
		const back = decodeGift(encodeGift(gift));
		expect(back!.critters).toEqual(gift.critters);
	});

	it('omits style and detail from payloads when they are the 3D defaults', () => {
		const gift = sampleGift();
		const payload = toPayload(gift);
		expect(payload.r).toBeUndefined();
		expect(payload.d).toBeUndefined();
		const back = decodeGift(encodeGift(gift));
		expect(back!.style).toBeUndefined();
		expect(back!.detail).toBeUndefined();
		expect(giftsEqual(gift, back!)).toBe(true);
	});

	it('round-trips retro style and a chunky detail setting', () => {
		const gift: Gift = { ...sampleGift(), style: 'retro', detail: 20 };
		const payload = toPayload(gift);
		expect(payload.r).toBe('retro');
		expect(payload.d).toBe(20);
		const back = decodeGift(encodeGift(gift));
		expect(back).not.toBeNull();
		expect(back!.style).toBe('retro');
		expect(back!.detail).toBe(20);
		expect(giftsEqual(gift, back!)).toBe(true);
	});

	it('ignores invalid style or detail on old-shaped payloads', () => {
		const payload = { ...toPayload(sampleGift()), r: 'neon', d: 'lots' };
		const back = fromPayload(payload as unknown as ReturnType<typeof toPayload>);
		expect(back.style).toBeUndefined();
		expect(back.detail).toBeUndefined();
	});
});

describe('bouquet render', () => {
	it('is deterministic for the same flowers', () => {
		const a = renderBouquet({ flowers: DEFAULT_FLOWERS, tick: 99, complete: true });
		const b = renderBouquet({ flowers: DEFAULT_FLOWERS, tick: 0, complete: true });
		expect(gridToPlainText(a.grid)).toBe(gridToPlainText(b.grid));
		expect(a.tips).toEqual(b.tips);
	});

	it('starts with stems only, then blooms to a richer grid', () => {
		const stems = renderBouquet({ flowers: DEFAULT_FLOWERS, tick: 0 });
		const done = renderBouquet({ flowers: DEFAULT_FLOWERS, tick: 0, complete: true });
		const stemChars = stems.grid.flat().filter((c) => c?.kind === 'flower').length;
		const bloomChars = done.grid.flat().filter((c) => c?.kind === 'flower').length;
		expect(stemChars).toBe(0);
		expect(bloomChars).toBeGreaterThan(100);
		expect(stems.done).toBe(false);
		expect(done.done).toBe(true);
		expect(done.totalTicks).toBeGreaterThan(4);
	});

	it('grows from the stems: stalks first, flowers only after a stem arrives', () => {
		const start = renderBouquet({ flowers: DEFAULT_FLOWERS, growth: 0 });
		const mid = renderBouquet({ flowers: DEFAULT_FLOWERS, growth: 0.35 });
		const late = renderBouquet({ flowers: DEFAULT_FLOWERS, growth: 0.62 });
		const done = renderBouquet({ flowers: DEFAULT_FLOWERS, growth: 1 });
		const flowersOf = (r: typeof start) => r.grid.flat().filter((c) => c?.kind === 'flower').length;
		const stemsOf = (r: typeof start) => r.grid.flat().filter((c) => c?.kind === 'stem' || c?.kind === 'leaf').length;
		expect(flowersOf(start)).toBe(0);
		expect(stemsOf(mid)).toBeGreaterThan(10);
		expect(flowersOf(mid)).toBe(0);
		expect(flowersOf(late)).toBeGreaterThan(0);
		expect(flowersOf(late)).toBeLessThan(flowersOf(done));
		expect(flowersOf(done)).toBeGreaterThan(100);
		expect(start.done).toBe(false);
		expect(done.done).toBe(true);
	});

	it('plain text includes a centered note', () => {
		const { grid } = renderBouquet({ flowers: DEFAULT_FLOWERS, complete: true, tick: 0 });
		const text = gridToPlainText(grid, { note: 'hello you' });
		expect(text).toContain('hello you');
	});

	it('rotation around Y changes the silhouette but keeps flowers', () => {
		const a = renderBouquet({ flowers: DEFAULT_FLOWERS, complete: true, tick: 0, yaw: 0 });
		const b = renderBouquet({
			flowers: DEFAULT_FLOWERS,
			complete: true,
			tick: 0,
			yaw: Math.PI / 2,
		});
		expect(gridToPlainText(a.grid)).not.toBe(gridToPlainText(b.grid));
		const fa = a.grid.flat().filter((c) => c?.kind === 'flower').length;
		const fb = b.grid.flat().filter((c) => c?.kind === 'flower').length;
		expect(fa).toBeGreaterThan(50);
		expect(fb).toBeGreaterThan(50);
	});

	it('keeps every flower head and the stems inside the grid, at every angle and size', () => {
		const sizes = [
			{ cols: 150, rows: 84 },
			{ cols: 150, rows: 100 },
			{ cols: 220, rows: 124 },
			{ cols: 260, rows: 164 },
		];
		const yaws = [0, Math.PI / 4, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];
		const kinds = new Set(['stem', 'leaf', 'flower']);
		for (const size of sizes) {
			for (const yaw of yaws) {
				for (const time of [0, 1.4]) {
					const r = renderBouquet({
						flowers: DEFAULT_FLOWERS,
						complete: true,
						yaw,
						time,
						sway: time > 0,
						particles: false,
						cols: size.cols,
						rows: size.rows,
					});
					const cells: { x: number; y: number; kind: string }[] = [];
					r.grid.forEach((row, y) => {
						row.forEach((c, x) => {
							if (c && kinds.has(c.kind)) cells.push({ x, y, kind: c.kind });
						});
					});
					const flowers = cells.filter((c) => c.kind === 'flower');
					expect(flowers.length, `${size.cols}x${size.rows} yaw=${yaw}`).toBeGreaterThan(40);
					const ys = cells.map((c) => c.y);
					const minY = Math.min(...ys);
					const maxY = Math.max(...ys);
					expect(minY).toBeGreaterThanOrEqual(1);
					expect(maxY).toBeLessThanOrEqual(size.rows - 2);
					// The old camera clipped the top and left a tall empty cellar.
					expect(minY).toBeGreaterThanOrEqual(2);
					expect(size.rows - 1 - maxY).toBeLessThanOrEqual(Math.ceil(size.rows * 0.28));
				}
			}
		}
	});

	it('draws ladybugs and bees after the bouquet has grown', () => {
		const hidden = renderBouquet({
			flowers: DEFAULT_FLOWERS,
			growth: 0.5,
			critters: [{ id: 'bee' }, { id: 'ladybug' }],
			critterIntro: 0,
			time: 2,
			particles: false,
		});
		const shown = renderBouquet({
			flowers: DEFAULT_FLOWERS,
			complete: true,
			critters: [{ id: 'bee' }, { id: 'ladybug' }, { id: 'butterfly' }],
			critterIntro: 1,
			time: 2.4,
			particles: false,
			animateCritters: true,
		});
		expect(hidden.grid.flat().filter((c) => c?.kind === 'critter').length).toBe(0);
		expect(shown.grid.flat().filter((c) => c?.kind === 'critter').length).toBeGreaterThan(4);
	});
});

describe('detail grid', () => {
	it('matches the current preferred grid at detail 100', () => {
		expect(gridForDetail(100, 1400, 900)).toEqual(preferredGrid(1400, 900));
		expect(gridForDetail(100, 390, 700)).toEqual(preferredGrid(390, 700));
		expect(clampDetail(undefined)).toBe(DEFAULT_DETAIL);
		expect(DEFAULT_STYLE).toBe('3d');
	});

	it('uses about 60 columns at the chunky end, keeping aspect', () => {
		const max = preferredGrid(1400, 900);
		const low = gridForDetail(0, 1400, 900);
		expect(low.cols).toBe(MIN_COLS);
		expect(low.rows).toBeGreaterThan(20);
		expect(low.rows).toBeLessThan(max.rows);
		const mid = gridForDetail(50, 1400, 900);
		expect(mid.cols).toBeGreaterThan(low.cols);
		expect(mid.cols).toBeLessThan(max.cols);
	});

	it('uses a shorter sprite-friendly grid in retro mode', () => {
		const max = preferredRetroGrid(1400, 900);
		expect(gridForDetail(100, 1400, 900, 'retro')).toEqual(max);
		const low = gridForDetail(0, 1400, 900, 'retro');
		expect(low.cols).toBe(48);
		expect(low.rows).toBeLessThan(max.rows);
		// Around the original 85×42 authored size
		const classic = gridForDetail(40, 1400, 900, 'retro');
		expect(classic.cols).toBeGreaterThanOrEqual(80);
		expect(classic.cols).toBeLessThanOrEqual(90);
	});
});

describe('retro bouquet render', () => {
	it('is deterministic for the same flowers', () => {
		const a = renderBouquetRetro({ flowers: DEFAULT_FLOWERS, tick: 99, complete: true });
		const b = renderBouquetRetro({ flowers: DEFAULT_FLOWERS, tick: 0, complete: true });
		expect(gridToPlainText(a.grid)).toBe(gridToPlainText(b.grid));
		expect(a.tips).toEqual(b.tips);
	});

	it('grows from the stems: stalks first, flowers only after a stem arrives', () => {
		const start = renderBouquetRetro({ flowers: DEFAULT_FLOWERS, growth: 0 });
		const mid = renderBouquetRetro({ flowers: DEFAULT_FLOWERS, growth: 0.35 });
		const late = renderBouquetRetro({ flowers: DEFAULT_FLOWERS, growth: 0.62 });
		const done = renderBouquetRetro({ flowers: DEFAULT_FLOWERS, growth: 1 });
		const flowersOf = (r: typeof start) => r.grid.flat().filter((c) => c?.kind === 'flower').length;
		const stemsOf = (r: typeof start) => r.grid.flat().filter((c) => c?.kind === 'stem' || c?.kind === 'leaf').length;
		expect(flowersOf(start)).toBe(0);
		expect(stemsOf(mid)).toBeGreaterThan(10);
		expect(flowersOf(mid)).toBe(0);
		expect(flowersOf(late)).toBeGreaterThan(0);
		expect(flowersOf(late)).toBeLessThan(flowersOf(done));
		expect(flowersOf(done)).toBeGreaterThan(40);
		expect(start.done).toBe(false);
		expect(done.done).toBe(true);
	});

	it('keeps every flower head and the stems inside the grid at several densities', () => {
		const sizes = [
			{ cols: 60, rows: 38 },
			{ cols: 85, rows: 42 },
			{ cols: 150, rows: 84 },
		];
		const yaws = [0, Math.PI / 2, Math.PI];
		const kinds = new Set(['stem', 'leaf', 'flower']);
		for (const size of sizes) {
			for (const yaw of yaws) {
				const r = renderBouquetRetro({
					flowers: DEFAULT_FLOWERS,
					complete: true,
					yaw,
					time: 0,
					sway: false,
					particles: false,
					cols: size.cols,
					rows: size.rows,
				});
				const cells: { x: number; y: number; kind: string }[] = [];
				r.grid.forEach((row, y) => {
					row.forEach((c, x) => {
						if (c && kinds.has(c.kind)) cells.push({ x, y, kind: c.kind });
					});
				});
				const flowers = cells.filter((c) => c.kind === 'flower');
				expect(flowers.length, `${size.cols}x${size.rows} yaw=${yaw}`).toBeGreaterThan(20);
				const ys = cells.map((c) => c.y);
				const minY = Math.min(...ys);
				const maxY = Math.max(...ys);
				expect(minY).toBeGreaterThanOrEqual(1);
				expect(maxY).toBeLessThanOrEqual(size.rows - 2);
				expect(minY).toBeGreaterThanOrEqual(2);
				expect(size.rows - 1 - maxY).toBeLessThanOrEqual(Math.ceil(size.rows * 0.28));
			}
		}
	});

	it('draws ladybugs and bees after the bouquet has grown', () => {
		const hidden = renderBouquetRetro({
			flowers: DEFAULT_FLOWERS,
			growth: 0.5,
			critters: [{ id: 'bee' }, { id: 'ladybug' }],
			critterIntro: 0,
			time: 2,
			particles: false,
		});
		const shown = renderBouquetRetro({
			flowers: DEFAULT_FLOWERS,
			complete: true,
			critters: [{ id: 'bee' }, { id: 'ladybug' }, { id: 'butterfly' }],
			critterIntro: 1,
			time: 2.4,
			particles: false,
			animateCritters: true,
		});
		expect(hidden.grid.flat().filter((c) => c?.kind === 'critter').length).toBe(0);
		expect(shown.grid.flat().filter((c) => c?.kind === 'critter').length).toBeGreaterThan(2);
	});
});

describe('3D bouquet at chunky detail', () => {
	it('still frames the bunch at about 60 columns', () => {
		const size = { cols: 60, rows: 38 };
		const r = renderBouquet({
			flowers: DEFAULT_FLOWERS,
			complete: true,
			yaw: 0.6,
			time: 0,
			sway: false,
			particles: false,
			cols: size.cols,
			rows: size.rows,
		});
		const cells: { y: number; kind: string }[] = [];
		r.grid.forEach((row, y) => {
			row.forEach((c) => {
				if (c && (c.kind === 'stem' || c.kind === 'leaf' || c.kind === 'flower')) cells.push({ y, kind: c.kind });
			});
		});
		expect(cells.filter((c) => c.kind === 'flower').length).toBeGreaterThan(20);
		const ys = cells.map((c) => c.y);
		expect(Math.min(...ys)).toBeGreaterThanOrEqual(2);
		expect(Math.max(...ys)).toBeLessThanOrEqual(size.rows - 2);
	});
});

describe('stems stay after bloom', () => {
	const sizes = [
		{ cols: 60, rows: 38 },
		{ cols: 150, rows: 84 },
		{ cols: 260, rows: 164 },
	];
	const yaws = [0, 0.6, Math.PI];

	function stemCount(r: { grid: ({ kind: string } | null)[][] }): number {
		return r.grid.flat().filter((c) => c?.kind === 'stem').length;
	}
	function greenCount(r: { grid: ({ kind: string } | null)[][] }): number {
		return r.grid.flat().filter((c) => c?.kind === 'stem' || c?.kind === 'leaf').length;
	}

	it('keeps 3D stalks visible once the petals have fully opened', () => {
		for (const size of sizes) {
			for (const yaw of yaws) {
				const mid = renderBouquet({
					flowers: DEFAULT_FLOWERS,
					growth: 0.35,
					yaw,
					particles: false,
					sway: false,
					cols: size.cols,
					rows: size.rows,
				});
				const done = renderBouquet({
					flowers: DEFAULT_FLOWERS,
					complete: true,
					yaw,
					particles: false,
					sway: false,
					cols: size.cols,
					rows: size.rows,
				});
				const midStems = stemCount(mid);
				const doneStems = stemCount(done);
				const doneGreen = greenCount(done);
				const chunky = size.cols < 80;
				expect(midStems, `mid ${size.cols}x${size.rows} yaw=${yaw}`).toBeGreaterThan(20);
				expect(doneGreen, `green ${size.cols}x${size.rows} yaw=${yaw}`).toBeGreaterThan(chunky ? 18 : 40);
				expect(doneStems, `done ${size.cols}x${size.rows} yaw=${yaw}`).toBeGreaterThan(chunky ? 3 : 20);
				expect(doneGreen, `collapsed ${size.cols}x${size.rows} yaw=${yaw}`).toBeGreaterThan(midStems * 0.18);
			}
		}
	});

	it('keeps retro stalks visible once the petals have fully opened', () => {
		for (const size of sizes) {
			for (const yaw of yaws) {
				const mid = renderBouquetRetro({
					flowers: DEFAULT_FLOWERS,
					growth: 0.35,
					yaw,
					particles: false,
					sway: false,
					cols: size.cols,
					rows: size.rows,
				});
				const done = renderBouquetRetro({
					flowers: DEFAULT_FLOWERS,
					complete: true,
					yaw,
					particles: false,
					sway: false,
					cols: size.cols,
					rows: size.rows,
				});
				const midStems = stemCount(mid);
				const doneStems = stemCount(done);
				expect(midStems, `mid ${size.cols}x${size.rows} yaw=${yaw}`).toBeGreaterThan(20);
				expect(doneStems, `done ${size.cols}x${size.rows} yaw=${yaw}`).toBeGreaterThan(20);
				expect(doneStems, `collapsed ${size.cols}x${size.rows} yaw=${yaw}`).toBeGreaterThan(midStems * 0.7);
			}
		}
	});
});

describe('stems connect to heads', () => {
	const sizes = [
		{ cols: 60, rows: 38 },
		{ cols: 150, rows: 84 },
		{ cols: 260, rows: 164 },
	];
	const yaws = [0, 0.6, Math.PI];

	it('3D stem tips meet every head base, staying behind the petals', () => {
		for (const size of sizes) {
			for (const yaw of yaws) {
				const { joints } = measureStemJoints({
					flowers: DEFAULT_FLOWERS,
					complete: true,
					yaw,
					particles: false,
					sway: false,
					cols: size.cols,
					rows: size.rows,
				});
				expect(joints.length, `count ${size.cols}x${size.rows} yaw=${yaw}`).toBe(DEFAULT_FLOWERS.length);
				for (const j of joints) {
					expect(j.gap, `${j.id}#${j.index} gap ${size.cols}x${size.rows} yaw=${yaw}`).toBeLessThan(2.5);
					if (j.visible) {
						expect(j.connected, `${j.id}#${j.index} floating ${size.cols}x${size.rows} yaw=${yaw}`).toBe(true);
						const face = j.faceFlower + j.faceStem;
						if (j.faceFlower > 16 && face > 0) {
							expect(
								j.faceStem / face,
								`${j.id}#${j.index} stem overpaint ${size.cols}x${size.rows} yaw=${yaw}`,
							).toBeLessThan(size.cols < 80 ? 0.4 : 0.35);
						}
					}
				}
			}
		}
	});

	it('retro stems meet the underside of each sprite head, without overpainting petals', () => {
		for (const size of sizes) {
			for (const yaw of yaws) {
				const { joints } = measureStemJointsRetro({
					flowers: DEFAULT_FLOWERS,
					complete: true,
					yaw,
					particles: false,
					sway: false,
					cols: size.cols,
					rows: size.rows,
				});
				expect(joints.length, `count ${size.cols}x${size.rows} yaw=${yaw}`).toBe(DEFAULT_FLOWERS.length);
				for (const j of joints) {
					expect(j.gap, `${j.id}#${j.index} gap ${size.cols}x${size.rows} yaw=${yaw}`).toBeLessThan(2.5);
					if (j.visible) {
						expect(j.connected, `${j.id}#${j.index} floating ${size.cols}x${size.rows} yaw=${yaw}`).toBe(true);
						const face = j.faceFlower + j.faceStem;
						if (j.faceFlower > 8 && face > 0) {
							expect(
								j.faceStem / face,
								`${j.id}#${j.index} stem overpaint ${size.cols}x${size.rows} yaw=${yaw}`,
							).toBeLessThan(size.cols < 80 ? 0.55 : 0.5);
						}
					}
				}
			}
		}
	});
});

describe('bow colour and music in the gift link', () => {
	it('omits the classic pink ribbon and silent music from the payload', () => {
		const gift = sampleGift();
		const payload = toPayload(gift);
		expect(payload.b).toBeUndefined();
		expect(payload.mu).toBeUndefined();
		const back = decodeGift(encodeGift(gift));
		expect(back!.ribbon).toBeUndefined();
		expect(back!.music).toBeUndefined();
		expect(giftsEqual(gift, back!)).toBe(true);
	});

	it('round-trips a gold bow and a built-in tune', () => {
		const gift: Gift = { ...sampleGift(), ribbon: 'gold', music: { kind: 'tune', id: 'musicbox' } };
		const payload = toPayload(gift);
		expect(payload.b).toBe('gold');
		expect(payload.mu).toBe('musicbox');
		const back = decodeGift(encodeGift(gift));
		expect(back).not.toBeNull();
		expect(back!.ribbon).toBe('gold');
		expect(back!.music).toEqual({ kind: 'tune', id: 'musicbox' });
		expect(giftsEqual(gift, back!)).toBe(true);
	});

	it('old YouTube links play their original video again, from their timestamp', () => {
		const payload = { ...toPayload({ ...sampleGift(), ribbon: 'black' }), mu: 'yt:dQw4w9wgxcQ@43' };
		const back = fromPayload(payload as unknown as ReturnType<typeof toPayload>);
		expect(back.ribbon).toBe('black');
		expect(back.music).toEqual({ kind: 'youtube', id: 'dQw4w9wgxcQ', start: 43, end: 133 });
		expect(toPayload(back).mu).toBe('yt:dQw4w9wgxcQ@43-133');
	});

	it('round-trips a YouTube clip with start and end', () => {
		const gift: Gift = { ...sampleGift(), music: { kind: 'youtube', id: 'dQw4w9wgxcQ', start: 61, end: 125 } };
		const back = decodeGift(encodeGift(gift));
		expect(back!.music).toEqual({ kind: 'youtube', id: 'dQw4w9wgxcQ', start: 61, end: 125 });
		expect(giftsEqual(gift, back!)).toBe(true);
		expect(toPayload(gift).mu).toBe('yt:dQw4w9wgxcQ@61-125');
	});

	it('round-trips every built-in song', () => {
		for (const id of TUNE_IDS) {
			const back = decodeGift(encodeGift({ ...sampleGift(), music: { kind: 'tune', id } }));
			expect(back!.music).toEqual({ kind: 'tune', id });
		}
	});

	it('ignores unknown bow colours and music tokens so old links stay safe', () => {
		const payload = { ...toPayload(sampleGift()), b: 'neon', mu: 'secret-song' };
		const back = fromPayload(payload as unknown as ReturnType<typeof toPayload>);
		expect(back.ribbon).toBeUndefined();
		expect(back.music).toBeUndefined();
		expect(DEFAULT_RIBBON).toBe('pink');
	});
});

describe('YouTube links and timestamps', () => {
	const ID = 'dQw4w9wgxcQ';
	it('parses every kind of YouTube URL', () => {
		const cases: [string, { id: string; start?: number } | null][] = [
			[`https://www.youtube.com/watch?v=${ID}`, { id: ID }],
			[`https://youtube.com/watch?v=${ID}&t=43`, { id: ID, start: 43 }],
			[`https://www.youtube.com/watch?v=${ID}&t=1m30s`, { id: ID, start: 90 }],
			[`https://youtu.be/${ID}?t=75`, { id: ID, start: 75 }],
			[`youtu.be/${ID}`, { id: ID }],
			[`https://www.youtube.com/shorts/${ID}`, { id: ID }],
			[`https://music.youtube.com/watch?v=${ID}&list=RDAMVM`, { id: ID }],
			[`https://m.youtube.com/watch?v=${ID}#t=2m`, { id: ID, start: 120 }],
			[`https://www.youtube.com/embed/${ID}?start=12`, { id: ID, start: 12 }],
			[`https://www.youtube-nocookie.com/embed/${ID}`, { id: ID }],
			[`https://www.youtube.com/live/${ID}?si=abc`, { id: ID }],
			[ID, { id: ID }],
			['https://vimeo.com/12345', null],
			['https://youtube.com/watch?v=short', null],
			['not a link', null],
			['', null],
		];
		for (const [u, want] of cases) expect(parseYouTubeUrl(u), u).toEqual(want);
	});
	it('parses and formats timestamps', () => {
		expect(parseTime('0:45')).toBe(45);
		expect(parseTime('1:30')).toBe(90);
		expect(parseTime('01:02:03')).toBe(3723);
		expect(parseTime('90')).toBe(90);
		expect(parseTime('1m30s')).toBe(90);
		expect(parseTime('2h')).toBe(7200);
		expect(parseTime(' 45s ')).toBe(45);
		expect(parseTime('1:75')).toBeNull();
		expect(parseTime('abc')).toBeNull();
		expect(parseTime('')).toBeNull();
		expect(formatTime(83)).toBe('1:23');
		expect(formatTime(3723)).toBe('1:02:03');
		expect(formatTime(5)).toBe('0:05');
	});
	it('validates clips', () => {
		expect(clipError(10, 70)).toBe('');
		expect(clipError(70, 10)).toMatch(/after/);
		expect(clipError(0, 400)).toMatch(/under/);
		expect(clipError(null, 10)).toMatch(/Start/);
		expect(cleanClip(10, 5)).toEqual({ start: 10, end: 100 });
	});
});

describe('music tokens', () => {
	it('encodes and decodes music tokens, old ones included', () => {
		expect(encodeMusic({ kind: 'none' })).toBeUndefined();
		expect(decodeMusic(undefined)).toEqual({ kind: 'none' });
		expect(decodeMusic('piano')).toEqual({ kind: 'tune', id: 'piano' });
		expect(decodeMusic('musicbox')).toEqual({ kind: 'tune', id: 'musicbox' });
		expect(decodeMusic('lofi')).toEqual({ kind: 'tune', id: 'lofi' });
		expect(decodeMusic('yt:abcdefghijk')).toEqual({ kind: 'youtube', id: 'abcdefghijk', start: 0, end: 90 });
		expect(decodeMusic('yt:abcdefghijk@8')).toEqual({ kind: 'youtube', id: 'abcdefghijk', start: 8, end: 98 });
		expect(decodeMusic('yt:abcdefghijk@8-30')).toEqual({ kind: 'youtube', id: 'abcdefghijk', start: 8, end: 30 });
		// end before start or a clip over 5 min is clamped, never rejected
		expect(decodeMusic('yt:abcdefghijk@50-20')).toEqual({ kind: 'youtube', id: 'abcdefghijk', start: 50, end: 140 });
		expect(decodeMusic('yt:abcdefghijk@0-900')).toEqual({ kind: 'youtube', id: 'abcdefghijk', start: 0, end: 300 });
		expect(decodeMusic('yt:bad')).toEqual({ kind: 'none' });
		expect(decodeMusic('yt:abcdefghijk@x')).toEqual({ kind: 'none' });
		expect(musicOf({ kind: 'youtube', id: 'abcdefghijk' })).toEqual({ kind: 'youtube', id: 'abcdefghijk', start: 0, end: 90 });
		expect(encodeMusic({ kind: 'youtube', id: 'abcdefghijk', start: 5, end: 65 })).toBe('yt:abcdefghijk@5-65');
	});
	it('every song has a self-hosted file and a loop length', () => {
		for (const id of TUNE_IDS) {
			expect(tuneUrl(id)).toMatch(new RegExp(`music/${id}\\.mp3$`));
			expect(tuneUrl(id)).not.toMatch(/youtu|http/);
			expect(TUNES[id].cycle).toBeGreaterThan(20);
		}
	});
});

describe('stem depth vs petals', () => {
	it('never lets a farther stem overwrite a closer petal, at any angle', () => {
		const poses = [0, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4, Math.PI, (5 * Math.PI) / 4, (3 * Math.PI) / 2, (7 * Math.PI) / 4];
		for (const yaw of poses) {
			const r = renderBouquet({
				flowers: DEFAULT_FLOWERS,
				complete: true,
				yaw,
				particles: false,
				sway: false,
				cols: 200,
				rows: 120,
				_depth: true,
			});
			expect(r.depth && r.flowerDepth).toBeTruthy();
			const cols = 200;
			const rows = 120;
			for (let y = 0; y < rows; y++) {
				for (let x = 0; x < cols; x++) {
					const i = y * cols + x;
					const flz = r.flowerDepth![i];
					const z = r.depth![i];
					if (flz === -Infinity) continue;
					const cell = r.grid[y][x];
					if (flz > z + 0.02 && cell && (cell.kind === 'stem' || cell.kind === 'leaf')) {
						expect.fail(`yaw=${yaw} cell ${x},${y}: flower depth ${flz} lost to ${cell.kind} at ${z}`);
					}
				}
			}
		}
	});
});

import { songMeta, cleanSongTitle } from './music';
describe('YouTube song naming', () => {
	it('splits Artist - Title and strips junk', () => {
		expect(songMeta('Rick Astley - Never Gonna Give You Up (Official Music Video)', 'Rick Astley')).toEqual({ artist: 'Rick Astley', title: 'Never Gonna Give You Up' });
		expect(songMeta('Hozier - Too Sweet (Official Audio) [4K]', 'HozierVEVO')).toEqual({ artist: 'Hozier', title: 'Too Sweet' });
		expect(songMeta('NewJeans (뉴진스) – Ditto | Official MV', 'HYBE LABELS')).toEqual({ artist: 'NewJeans (뉴진스)', title: 'Ditto' });
		expect(songMeta('Clair de Lune', 'Claude Debussy - Topic')).toEqual({ title: 'Clair de Lune', artist: 'Claude Debussy' });
		expect(songMeta('Blinding Lights (Lyrics)', 'TheWeekndVEVO')).toEqual({ title: 'Blinding Lights', artist: 'TheWeeknd' });
		expect(cleanSongTitle('Song Name - Lyrics #shorts')).toBe('Song Name');
	});
});

describe('little friends in links', () => {
	const rawPayload = (g: Gift) => JSON.parse(decompressFromEncodedURIComponent(encodeGift(g)));
	const withPayload = (g: Gift, edit: (p: Record<string, unknown>) => void) => {
		const p = rawPayload(g);
		edit(p);
		return decodeGift(compressToEncodedURIComponent(JSON.stringify(p)))!;
	};

	it('round-trips every preset', () => {
		for (const id of CRITTER_IDS) {
			const gift: Gift = { ...sampleGift(), critters: [{ id }] };
			expect(decodeGift(encodeGift(gift))!.critters).toEqual([{ id }]);
		}
	});

	it('round-trips a drawn friend through the pool', () => {
		const bird = presetFriend('bird');
		const bug = presetFriend('bug');
		const gift: Gift = {
			...sampleGift(),
			critters: [{ id: 'custom', custom: bird }, { id: 'bee' }, { id: 'custom', custom: bug }, { id: 'custom', custom: bird }],
		};
		const p = rawPayload(gift);
		expect(p.c).toEqual(['~0', 'bee', '~1', '~0']);
		expect(p.cd).toHaveLength(2);
		const back = decodeGift(encodeGift(gift))!;
		expect(back.critters).toEqual(gift.critters);
		expect(giftsEqual(gift, back)).toBe(true);
	});

	it('prunes unused pool entries and re-indexes', () => {
		const gift = withPayload({ ...sampleGift(), critters: [{ id: 'custom', custom: presetFriend('fish') }] }, (p) => {
			p.cd = [(p.cd as unknown[])[0], (p.cd as unknown[])[0]];
			p.c = ['~1'];
		});
		expect(gift.critters).toHaveLength(1);
		const p = rawPayload(gift);
		expect(p.c).toEqual(['~0']);
		expect(p.cd).toHaveLength(1);
		const none = decodeGift(encodeGift({ ...gift, critters: [{ id: 'bee' }] }))!;
		expect(rawPayload(none).cd).toBeUndefined();
	});

	it('drops unknown ids and invalid pool references', () => {
		const back = withPayload({ ...sampleGift(), critters: [{ id: 'bee' }, { id: 'custom', custom: presetFriend('ghost') }] }, (p) => {
			p.c = ['bee', 'dodo', '~0', '~5', '~x', 'ladybug'];
		});
		expect(back.critters.map((c) => c.id)).toEqual(['bee', 'custom', 'ladybug']);
		const junk = withPayload(sampleGift(), (p) => {
			p.cd = [['x', ['zzzzzz'], '!!', 'f'], 7, null];
			p.c = ['~0', '~1', '~2'];
		});
		expect(junk.critters).toEqual([]);
	});

	it('still enforces the critter cap with drawn friends, and two designs', () => {
		const d = (k: 'bug' | 'bird' | 'fish') => ({ id: 'custom' as const, custom: presetFriend(k) });
		const many: Gift = { ...sampleGift(), critters: Array.from({ length: 9 }, () => d('bug')) };
		expect(decodeGift(encodeGift(many))!.critters).toHaveLength(LIMITS.critters);
		const three: Gift = { ...sampleGift(), critters: [d('bug'), d('bird'), d('fish')] };
		const back = decodeGift(encodeGift(three))!;
		expect(back.critters.map((c) => friendKey(c.custom!))).toEqual([friendKey(presetFriend('bug')), friendKey(presetFriend('bird'))]);
	});

	it('keeps the legacy token byte-identical', () => {
		expect(encodeGift(decodeGift(legacyToken.token)!)).toBe(legacyToken.token);
	});
});
