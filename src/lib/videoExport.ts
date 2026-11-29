/**
 * "Save as video": a dedicated offscreen composition of the gift (seal →
 * bouquet assembling glyph by glyph and blooming → letter characters floating
 * into place → title + credit), recorded client-side with
 * canvas.captureStream + MediaRecorder, with the song and little letter blips
 * mixed in through WebAudio. Nothing leaves the device.
 */
import { drawGridFast, measureGrid, stageBg } from './draw';
import { DEFAULT_RIBBON } from './ribbon';
import { renderBouquet as render3d } from './render';
import { renderBouquet as renderRetro } from './renderRetro';
import { audioContext, playSong, YOUTUBE_FALLBACK, type TuneId } from './music';
import { OCCASION_BY_ID } from './occasions';
import type { Gift, Grid } from './types';

/* ------------------------------------------------------------ timeline */

export type Segment = 'seal' | 'build' | 'bloom' | 'letter' | 'outro';
export const TIMELINE: { name: Segment; dur: number }[] = [
	{ name: 'seal', dur: 1.8 },
	{ name: 'build', dur: 2.6 },
	{ name: 'bloom', dur: 3 },
	{ name: 'letter', dur: 5 },
	{ name: 'outro', dur: 1.6 },
];

/** Total length; the letter chapter is skipped when there is no message. */
export function totalDuration(hasLetter: boolean): number {
	return TIMELINE.reduce((a, s) => a + (s.name === 'letter' && !hasLetter ? 0 : s.dur), 0);
}

/** Which chapter a moment falls in, and how far through it (0–1). */
export function segmentAt(t: number, hasLetter = true): { name: Segment; u: number; t0: number } {
	let t0 = 0;
	for (const s of TIMELINE) {
		if (s.name === 'letter' && !hasLetter) continue;
		if (t < t0 + s.dur) return { name: s.name, u: Math.max(0, (t - t0) / s.dur), t0 };
		t0 += s.dur;
	}
	return { name: 'outro', u: 1, t0 };
}

/* ---------------------------------------------------------------- mime */

const MIME_PREFS = [
	'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
	'video/mp4;codecs=avc1,mp4a',
	'video/mp4;codecs=avc1',
	'video/webm;codecs=vp9,opus',
	'video/webm;codecs=vp8,opus',
	'video/webm',
	// Last: an MP4 of unknown codecs (Chromium without H.264 writes VP9 in MP4).
	'video/mp4',
];

/** First recordable type: H.264 MP4 where possible (Safari / iOS, Chrome), else WebM. */
export function pickMime(isSupported: (t: string) => boolean): string | null {
	for (const t of MIME_PREFS) {
		try {
			if (isSupported(t)) return t;
		} catch {
			/* keep looking */
		}
	}
	return null;
}

export function extFor(mime: string): 'mp4' | 'webm' {
	return mime.startsWith('video/mp4') ? 'mp4' : 'webm';
}

export type VideoSupport = { ok: true; mime: string } | { ok: false; reason: string };

export function videoSupport(): VideoSupport {
	if (typeof window === 'undefined') return { ok: false, reason: 'no browser' };
	const MR = (window as unknown as { MediaRecorder?: typeof MediaRecorder }).MediaRecorder;
	const c = document.createElement('canvas') as HTMLCanvasElement & { captureStream?: unknown };
	if (!MR || typeof c.captureStream !== 'function') return { ok: false, reason: 'This browser can’t record video. Try Safari or Chrome, or save the PNG.' };
	const mime = pickMime((t) => MR.isTypeSupported(t));
	if (!mime) return { ok: false, reason: 'This browser can’t record video in a format we can share.' };
	return { ok: true, mime };
}

/** Output size: full 1080p on desktops, 720p on phones / tablets to keep it smooth. */
export function videoSize(format: 'vertical' | 'square', light: boolean): { w: number; h: number } {
	const base = light ? 720 : 1080;
	return format === 'square' ? { w: base, h: base } : { w: base, h: Math.round((base * 16) / 9) };
}

/* ---------------------------------------------------------- composition */

const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : 1 - Math.pow(1 - x, 3));
const MONO = '"IBM Plex Mono", ui-monospace, monospace';
const SERIF = '"Fraunces", Georgia, serif';

function hash(i: number): number {
	let x = (i * 2654435761) >>> 0;
	x ^= x >>> 15;
	x = Math.imul(x, 2246822519) >>> 0;
	x ^= x >>> 13;
	return (x >>> 0) / 4294967296;
}

type LetterLayout = { chars: { ch: string; x: number; y: number }[]; dear: string; sign: string; lh: number; font: string };

function layoutLetter(ctx: CanvasRenderingContext2D, msg: string, w: number, size: number): LetterLayout['chars'] {
	ctx.font = `${size}px ${SERIF}`;
	const out: { ch: string; x: number; y: number }[] = [];
	const lh = size * 1.5;
	let y = 0;
	for (const para of msg.split('\n')) {
		const words = para.split(/(\s+)/);
		let line = '';
		const flush = () => {
			let x = 0;
			for (const ch of line) {
				if (ch.trim()) out.push({ ch, x, y });
				x += ctx.measureText(ch).width;
			}
			y += lh;
			line = '';
		};
		for (const wd of words) {
			if (ctx.measureText(line + wd).width > w && line.trim()) flush();
			line += line || wd.trim() ? wd : '';
		}
		flush();
		if (out.length > 520) break;
	}
	return out;
}

export type RecordHandle = { done: Promise<Blob>; cancel: () => void; mime: string; songNote: string };

/**
 * Record the composition in real time (MediaRecorder runs on the wall clock).
 * `onprogress` gets 0–1.
 */
export function recordGiftVideo(
	gift: Gift,
	o: { format?: 'vertical' | 'square'; light?: boolean; mime: string; onprogress?: (u: number) => void },
): RecordHandle {
	const { w: W, h: H } = videoSize(o.format ?? 'vertical', !!o.light);
	const canvas = document.createElement('canvas');
	canvas.width = W;
	canvas.height = H;
	const ctx = canvas.getContext('2d')!;
	const tone = stageBg(gift.bg);
	const isRetro = gift.style === 'retro';
	const hasLetter = !!gift.letter.message?.trim();
	const T = totalDuration(hasLetter);
	const occ = OCCASION_BY_ID[gift.letter.occasion] ?? OCCASION_BY_ID.love;
	const toName = gift.letter.to?.trim();
	const title = toName ? `For ${toName}` : 'A bouquet for you';

	// Bouquet panel: grid size scaled to the frame.
	const cols = o.light ? 84 : 104;
	const rows = Math.round(cols * 0.56);
	const gridCanvas = document.createElement('canvas');
	const gctx = gridCanvas.getContext('2d')!;
	const panelW = W * 0.9;
	const m = measureGrid(gctx, cols, rows, panelW, '');
	gridCanvas.width = m.width;
	gridCanvas.height = m.height;

	// Letter layout.
	const cardW = W * 0.84;
	const fs = Math.round(W * 0.034);
	const chars = hasLetter ? layoutLetter(ctx, gift.letter.message.trim(), cardW - fs * 2.4, fs) : [];
	const lettersH = chars.length ? chars[chars.length - 1].y + fs * 1.5 : 0;

	// Audio: the chosen built-in song (YouTube can't be captured → Soft piano).
	const actx = audioContext();
	const dest = actx?.createMediaStreamDestination() ?? null;
	const music = gift.music;
	const tune: TuneId | null = music?.kind === 'tune' ? music.id : music?.kind === 'youtube' ? YOUTUBE_FALLBACK : null;
	const songNote = music?.kind === 'youtube' ? 'YouTube audio can’t be recorded — the video uses Soft piano.' : '';
	if (actx?.state === 'suspended') void actx.resume();
	const song = tune && actx && dest ? playSong(tune, { volume: 0.7, fadeIn: 0.8, dest }) : null;
	const blip = (step: number) => {
		if (!actx || !dest) return;
		const f = 659.25 * Math.pow(2, [0, 2, 4, 7, 9, 12][step % 6] / 12);
		const t = actx.currentTime;
		const osc = actx.createOscillator();
		const g = actx.createGain();
		osc.type = 'square';
		osc.frequency.value = f;
		g.gain.setValueAtTime(0.0001, t);
		g.gain.exponentialRampToValueAtTime(0.025, t + 0.006);
		g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
		osc.connect(g).connect(dest);
		osc.start(t);
		osc.stop(t + 0.07);
	};

	const stream = (canvas as HTMLCanvasElement & { captureStream(fps?: number): MediaStream }).captureStream(30);
	if (dest) for (const tr of dest.stream.getAudioTracks()) stream.addTrack(tr);
	const rec = new MediaRecorder(stream, { mimeType: o.mime, videoBitsPerSecond: o.light ? 4_000_000 : 8_000_000 });
	const parts: BlobPart[] = [];
	rec.ondataavailable = (e) => e.data.size && parts.push(e.data);

	let cancelled = false;
	let raf = 0;
	let t0 = 0;
	let lastBlip = 0;
	let landed = 0;
	let gridCache: { key: string; grid: Grid } | null = null;

	const bouquet = (growth: number, yaw: number): Grid => {
		const key = `${growth.toFixed(3)}|${yaw.toFixed(3)}`;
		if (gridCache?.key === key) return gridCache.grid;
		const opts = {
			flowers: gift.flowers,
			critters: gift.critters,
			critterIntro: growth >= 1 ? 1 : 0,
			animateCritters: false,
			growth,
			complete: growth >= 1,
			yaw,
			sway: false,
			particles: false,
			pick: false,
			cols,
			rows,
			ribbon: gift.ribbon ?? DEFAULT_RIBBON,
			dress: gift.dress,
		};
		const grid = (isRetro ? renderRetro(opts as never) : render3d(opts as never)).grid;
		gridCache = { key, grid };
		return grid;
	};

	const drawBouquet = (grid: Grid, reveal: number, cy: number, scale: number, alpha: number) => {
		let g = grid;
		if (reveal < 1) {
			g = grid.map((row, r) => row.map((c, x) => (c && hash(r * 997 + x) < reveal ? c : null)));
		}
		drawGridFast(gctx, g, '', m, 1, 1, tone);
		const dw = m.width * scale;
		const dh = m.height * scale;
		ctx.globalAlpha = alpha;
		ctx.drawImage(gridCanvas, (W - dw) / 2, cy - dh / 2, dw, dh);
		ctx.globalAlpha = 1;
	};

	const frame = (now: number) => {
		if (cancelled) return;
		if (!t0) t0 = now;
		const t = (now - t0) / 1000;
		const seg = segmentAt(t, hasLetter);
		o.onprogress?.(Math.min(1, t / T));

		ctx.fillStyle = tone.css;
		ctx.fillRect(0, 0, W, H);
		// soft vignette
		const vg = ctx.createRadialGradient(W / 2, H * 0.45, W * 0.2, W / 2, H * 0.5, H * 0.75);
		vg.addColorStop(0, 'rgba(0,0,0,0)');
		vg.addColorStop(1, tone.light ? 'rgba(0,0,0,0.1)' : 'rgba(0,0,0,0.35)');
		ctx.fillStyle = vg;
		ctx.fillRect(0, 0, W, H);

		const ink = tone.ink.mode === 'darken' ? '#14110f' : '#f1e9dc';
		const yaw = 0.35 + t * 0.18;
		const letterMode = hasLetter && (seg.name === 'letter' || seg.name === 'outro');
		const bqY = letterMode ? H * (o.format === 'square' ? 0.33 : 0.3) : H * 0.47;
		const bqS = letterMode ? 0.72 : 1;

		// Title
		const titleA = seg.name === 'seal' ? ease((seg.u - 0.3) / 0.5) : 1;
		ctx.globalAlpha = titleA;
		ctx.fillStyle = ink;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'alphabetic';
		ctx.font = `italic ${Math.round(W * 0.07)}px ${SERIF}`;
		ctx.fillText(title, W / 2, H * (o.format === 'square' ? 0.1 : 0.095));
		ctx.font = `${Math.round(W * 0.022)}px ${MONO}`;
		ctx.fillStyle = occ.hue;
		ctx.fillText(occ.greeting.toUpperCase(), W / 2, H * (o.format === 'square' ? 0.14 : 0.125));
		ctx.globalAlpha = 1;

		if (seg.name === 'seal') {
			// An envelope with a wax seal that cracks open.
			const ew = W * 0.66;
			const eh = ew * 0.62;
			const ex = (W - ew) / 2;
			const ey = H * 0.47 - eh / 2;
			const crack = ease((seg.u - 0.55) / 0.45);
			ctx.globalAlpha = 1 - crack;
			ctx.fillStyle = '#f1e9dc';
			ctx.fillRect(ex, ey, ew, eh);
			ctx.strokeStyle = '#14110f';
			ctx.lineWidth = Math.max(3, W * 0.004);
			ctx.strokeRect(ex, ey, ew, eh);
			ctx.beginPath();
			ctx.moveTo(ex, ey);
			ctx.lineTo(W / 2, ey + eh * (0.55 - crack * 0.5));
			ctx.lineTo(ex + ew, ey);
			ctx.stroke();
			const sr = ew * 0.09 * (1 + crack * 0.6);
			ctx.fillStyle = '#ff5b2e';
			ctx.beginPath();
			ctx.arc(W / 2, ey + eh * 0.55, sr, 0, Math.PI * 2);
			ctx.fill();
			ctx.fillStyle = '#14110f';
			ctx.font = `${Math.round(sr * 1.1)}px ${MONO}`;
			ctx.textBaseline = 'middle';
			ctx.fillText('✿', W / 2, ey + eh * 0.55);
			ctx.globalAlpha = 1;
		} else {
			const G0 = 0.32;
			let growth = 1;
			let reveal = 1;
			if (seg.name === 'build') {
				growth = G0;
				reveal = ease(seg.u * 1.1);
			} else if (seg.name === 'bloom') growth = G0 + (1 - G0) * ease(seg.u);
			const moveU = seg.name === 'letter' ? ease(seg.u / 0.25) : 1;
			const cy = letterMode ? H * 0.47 + (bqY - H * 0.47) * moveU : bqY;
			const sc = letterMode ? 1 + (bqS - 1) * moveU : 1;
			drawBouquet(bouquet(Math.round(growth * 300) / 300, Math.round(yaw * 200) / 200), reveal, cy, sc, 1);
		}

		if (letterMode) {
			const u = seg.name === 'letter' ? seg.u : 1;
			const cardH = Math.min(H * 0.5, lettersH + fs * 5.2);
			const cx = (W - cardW) / 2;
			const cyTop = H * (o.format === 'square' ? 0.6 : 0.56);
			const cardA = ease(u / 0.15);
			ctx.globalAlpha = cardA;
			ctx.fillStyle = occ.hue;
			ctx.fillRect(cx + 10, cyTop + 10, cardW, cardH);
			ctx.fillStyle = '#f6efe2';
			ctx.fillRect(cx, cyTop, cardW, cardH);
			ctx.strokeStyle = '#14110f';
			ctx.lineWidth = Math.max(3, W * 0.004);
			ctx.strokeRect(cx, cyTop, cardW, cardH);
			ctx.fillStyle = '#14110f';
			ctx.textAlign = 'left';
			ctx.textBaseline = 'alphabetic';
			ctx.font = `italic ${Math.round(fs * 1.15)}px ${SERIF}`;
			ctx.fillText(toName ? `Dear ${toName},` : 'Hello you,', cx + fs * 1.2, cyTop + fs * 2);
			ctx.globalAlpha = 1;
			// Characters float from the bouquet into their places.
			ctx.font = `${fs}px ${SERIF}`;
			ctx.textBaseline = 'middle';
			const n = chars.length;
			const clipBottom = cyTop + cardH - fs * 1.8;
			let nowLanded = 0;
			for (let i = 0; i < n; i++) {
				const c = chars[i];
				const tx = cx + fs * 1.2 + c.x;
				const ty = cyTop + fs * 3.3 + c.y;
				if (ty > clipBottom) break;
				const start = 0.12 + (i / Math.max(1, n)) * 0.6;
				const k = ease((u - start) / 0.22);
				if (k <= 0) continue;
				if (k >= 1) nowLanded++;
				const sx = W / 2 + (hash(i) - 0.5) * W * 0.5;
				const sy = bqY + (hash(i + 7) - 0.5) * H * 0.12;
				const x = sx + (tx - sx) * k;
				const y = sy + (ty - sy) * k - Math.sin(k * Math.PI) * H * 0.05;
				ctx.globalAlpha = Math.min(1, k * 3);
				ctx.fillStyle = k >= 1 ? '#14110f' : occ.hue;
				ctx.fillText(c.ch, x, y);
			}
			ctx.globalAlpha = 1;
			if (nowLanded > landed && now - lastBlip > 90) {
				lastBlip = now;
				blip(nowLanded);
			}
			landed = nowLanded;
			if (gift.letter.from) {
				ctx.globalAlpha = ease((u - 0.8) / 0.2);
				ctx.textAlign = 'right';
				ctx.font = `italic ${Math.round(fs * 1.05)}px ${SERIF}`;
				ctx.fillStyle = '#14110f';
				ctx.fillText(`— ${gift.letter.from}`, cx + cardW - fs * 1.2, cyTop + cardH - fs * 0.9);
				ctx.globalAlpha = 1;
			}
		}

		// Credit
		ctx.textAlign = 'center';
		ctx.textBaseline = 'alphabetic';
		ctx.font = `${Math.round(W * 0.02)}px ${MONO}`;
		ctx.fillStyle = ink;
		ctx.globalAlpha = 0.7;
		ctx.fillText('grown in BLOOM.TXT', W / 2, H - H * 0.035);
		ctx.globalAlpha = 1;
		if (seg.name === 'outro') {
			ctx.globalAlpha = ease((seg.u - 0.6) / 0.4);
			ctx.fillStyle = tone.css;
			ctx.fillRect(0, 0, W, H);
			ctx.globalAlpha = 1;
		}

		if (t >= T) {
			rec.stop();
			return;
		}
		raf = requestAnimationFrame(frame);
	};

	const done = new Promise<Blob>((resolve, reject) => {
		rec.onstop = () => {
			song?.stop(0.1);
			for (const tr of stream.getTracks()) tr.stop();
			if (cancelled) return reject(new Error('cancelled'));
			const blob = new Blob(parts, { type: o.mime.split(';')[0] });
			if (!blob.size) reject(new Error('empty recording'));
			else resolve(blob);
		};
		rec.onerror = () => reject(new Error('recording failed'));
	});
	// Give the song a moment to decode so the video doesn't open in silence.
	const go = () => {
		if (cancelled) return;
		rec.start(500);
		raf = requestAnimationFrame(frame);
	};
	if (song) Promise.race([song.ready, new Promise((r) => setTimeout(r, 2500))]).then(go);
	else go();

	return {
		done,
		mime: o.mime,
		songNote,
		cancel() {
			cancelled = true;
			cancelAnimationFrame(raf);
			try {
				if (rec.state !== 'inactive') rec.stop();
			} catch {
				/* ignore */
			}
			song?.stop(0.1);
		},
	};
}
