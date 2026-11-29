import { describe, expect, it } from 'vitest';
import { extFor, pickMime, planVideo, videoDuration, videoSize } from './videoExport';

describe('video timeline (the receiver sequence)', () => {
	it('walks seal → assemble → bloom → letter → signature → end in order', () => {
		const p = planVideo(220, true, true);
		const order = [p.crack, p.burst, p.assemble, p.stageShown, p.release, p.bloom, p.bloomDone, p.letterShown, p.dear, p.letterFly, p.letterDone, p.sign, p.finale, p.total];
		for (let i = 1; i < order.length; i++) expect(order[i]).toBeGreaterThanOrEqual(order[i - 1]);
		// every glyph has landed and the signature finished before the end
		expect(p.letterDone).toBeGreaterThanOrEqual(p.letterFly + p.letterSpread);
		expect(p.total - (p.sign + 0.8)).toBeGreaterThan(1.5);
		expect(p.total).toBeGreaterThan(14);
		expect(p.total).toBeLessThan(22);
	});
	it('paces the letter by its length, within the page limits', () => {
		expect(planVideo(10, true, false).letterSpread).toBe(1.4);
		expect(planVideo(1000, true, false).letterSpread).toBe(3.6);
		expect(planVideo(400, true, false).total).toBeGreaterThan(planVideo(40, true, false).total);
	});
	it('ends soon after the bloom with no letter card', () => {
		const p = planVideo(0, false, false);
		expect(p.finale).toBeCloseTo(p.bloomDone + 0.5, 5);
		expect(p.total).toBeLessThan(12);
	});
	it('estimates from the gift', () => {
		const t = videoDuration({ letter: { to: 'Mai', from: 'Ben', message: 'hello there', occasion: 'love', note: '' } as never });
		expect(t).toBeCloseTo(planVideo(10, true, true).total, 5);
	});
});

describe('video format', () => {
	it('prefers H.264 MP4 and falls back to WebM', () => {
		expect(pickMime((t) => t.startsWith('video/mp4'))).toBe('video/mp4;codecs=avc1.42E01E,mp4a.40.2');
		expect(pickMime((t) => t === 'video/mp4')).toBe('video/mp4');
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
	it('is 9:16: 1080×1920 on desktop, 720×1280 on phones', () => {
		expect(videoSize(false)).toEqual({ w: 1080, h: 1920 });
		expect(videoSize(true)).toEqual({ w: 720, h: 1280 });
	});
});
