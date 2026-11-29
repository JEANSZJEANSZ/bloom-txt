import { describe, expect, it } from 'vitest';
import { extFor, pickMime, segmentAt, TIMELINE, totalDuration, videoSize } from './videoExport';

describe('video composition timeline', () => {
	it('runs 12–15 s with a letter and walks the chapters in order', () => {
		const T = totalDuration(true);
		expect(T).toBeGreaterThanOrEqual(12);
		expect(T).toBeLessThanOrEqual(15);
		const seen: string[] = [];
		for (let t = 0; t < T; t += 0.05) {
			const s = segmentAt(t, true);
			expect(s.u).toBeGreaterThanOrEqual(0);
			expect(s.u).toBeLessThanOrEqual(1);
			if (seen[seen.length - 1] !== s.name) seen.push(s.name);
		}
		expect(seen).toEqual(TIMELINE.map((s) => s.name));
	});
	it('skips the letter chapter when there is no message', () => {
		const T = totalDuration(false);
		expect(T).toBeLessThan(totalDuration(true));
		for (let t = 0; t < T; t += 0.1) expect(segmentAt(t, false).name).not.toBe('letter');
		expect(segmentAt(T + 5, false)).toEqual(expect.objectContaining({ name: 'outro', u: 1 }));
	});
});

describe('video format', () => {
	it('prefers MP4 (Safari / iOS) and falls back to WebM', () => {
		expect(pickMime((t) => t.startsWith('video/mp4'))).toBe('video/mp4;codecs=avc1.42E01E,mp4a.40.2');
		// Safari answering only the bare type still gets MP4.
		expect(pickMime((t) => t === 'video/mp4')).toBe('video/mp4');
		// A Chromium build without H.264: WebM beats a VP9-in-MP4 file.
		expect(pickMime((t) => t === 'video/mp4' || t.startsWith('video/webm'))).toBe('video/webm;codecs=vp9,opus');
		expect(pickMime((t) => t === 'video/webm;codecs=vp8,opus' || t === 'video/webm')).toBe('video/webm;codecs=vp8,opus');
		expect(pickMime(() => false)).toBeNull();
		expect(
			pickMime(() => {
				throw new Error('nope');
			}),
		).toBeNull();
		expect(extFor('video/mp4;codecs=avc1')).toBe('mp4');
		expect(extFor('video/webm')).toBe('webm');
	});
	it('uses 1080×1920 on desktop and 720×1280 on phones; square too', () => {
		expect(videoSize('vertical', false)).toEqual({ w: 1080, h: 1920 });
		expect(videoSize('vertical', true)).toEqual({ w: 720, h: 1280 });
		expect(videoSize('square', true)).toEqual({ w: 720, h: 720 });
	});
});
