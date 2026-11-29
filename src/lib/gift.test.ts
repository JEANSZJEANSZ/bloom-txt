import { describe, expect, it } from 'vitest';
import { envelopeArt } from './envelopeArt';
import { decodeFrame, graphemes, wordTokens } from './glyphs';
import { TUNES, TUNE_IDS } from './music';

describe('gift page: envelope art', () => {
	it('builds a sealed paper envelope with names, seal, stamp and hard shadow', () => {
		const e = envelopeArt("N'Focus", "P'Mark", 44, 19);
		expect(e.cols).toBe(44);
		expect(e.rows).toBe(19);
		const kinds = new Set(e.tiles.map((t) => t.kind));
		for (const k of ['paper', 'edge', 'flap', 'seal', 'text', 'stamp', 'shadow']) expect(kinds.has(k as never)).toBe(true);
		const text = e.tiles
			.filter((t) => t.kind === 'text')
			.sort((a, b) => a.r - b.r || a.c - b.c)
			.map((t) => t.ch)
			.join('');
		expect(text).toContain("N'Focus");
		expect(text).toContain("P'Mark");
		// every cell of the card is covered exactly once (plus the shadow strip)
		const card = e.tiles.filter((t) => t.kind !== 'shadow');
		expect(new Set(card.map((t) => `${t.c},${t.r}`)).size).toBe(44 * 19);
		expect(e.tiles.filter((t) => t.kind === 'shadow').length).toBe(19 + 43);
	});
	it('keeps Thai names as whole characters and fits small screens', () => {
		const e = envelopeArt('น้องโฟกัส', '', 32, 16);
		const name = e.tiles.filter((t) => t.kind === 'text' && t.fg === '#14110f').map((t) => t.ch);
		expect(name.join('')).toContain('น้องโฟกัส');
		expect(name).toContain('น้');
		expect(Math.max(...e.tiles.map((t) => t.c))).toBeLessThanOrEqual(32);
	});
});

describe('gift page: glyph text', () => {
	it('splits text into user-perceived characters', () => {
		expect(graphemes('ที่')).toEqual(['ที่']);
		expect(graphemes('a👍🏽b')).toEqual(['a', '👍🏽', 'b']);
	});
	it('wraps Thai between words and keeps spaces as tokens', () => {
		const t = wordTokens('hi there ขอบคุณที่อยู่');
		expect(t.some((x) => x.space)).toBe(true);
		expect(t.filter((x) => !x.space).length).toBeGreaterThanOrEqual(4);
	});
	it('decodes from scramble to the real text', () => {
		const g = graphemes("For N'Focus");
		expect(decodeFrame(g, 1)).toBe("For N'Focus");
		const mid = decodeFrame(g, 0.5);
		expect(graphemes(mid).length).toBe(g.length);
		expect(mid).not.toBe("For N'Focus");
	});
});

describe('gift page: self-hosted songs', () => {
	it('ships a small MP3 for every song, longer than one loop', async () => {
		const mod = 'node:fs';
		const { readFileSync, statSync } = (await import(/* @vite-ignore */ mod)) as {
			readFileSync: (p: URL) => Uint8Array;
			statSync: (p: URL) => { size: number };
		};
		for (const id of TUNE_IDS) {
			const p = new URL(`../../public/music/${id}.mp3`, import.meta.url);
			const size = statSync(p).size;
			expect(size).toBeGreaterThan(100_000);
			expect(size).toBeLessThan(900_000);
			const head = readFileSync(p).subarray(0, 3);
			// ID3 tag or an MPEG frame sync
			expect(String.fromCharCode(...head) === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)).toBe(true);
			// 80 kbps → bytes per second ≈ 10 000; the file holds cycle + 1 s
			expect(size / 10_000).toBeGreaterThan(TUNES[id].cycle * 0.9);
		}
	});
});
