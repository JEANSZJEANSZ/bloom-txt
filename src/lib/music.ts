/**
 * Built-in songs (original compositions rendered offline by
 * `scripts/render-music.py` into MP3 loops in public/music), or a looped clip
 * of a YouTube video played through the official IFrame Player (ytPlayer.ts).
 */

import type { IconName } from './icons';

export type TuneId = 'musicbox' | 'piano' | 'lofi' | 'stars' | 'guitar';

/** A clip of a YouTube video, looped from `start` to `end` (seconds). */
export type YouTubeMusic = { kind: 'youtube'; id: string; start: number; end: number };
export type Music = { kind: 'none' } | { kind: 'tune'; id: TuneId } | YouTubeMusic;

/** Longest clip a gift can loop (seconds). */
export const YT_MAX_CLIP = 300;
/** Latest start we accept (12 h, longer than any normal video). */
export const YT_MAX_START = 43200;
/** Clip length used when only a start is known (old links, a bare URL). */
export const YT_DEFAULT_CLIP = 90;

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

/** Parse '90', '1:30', '01:02:03', '1m30s', '2h', '45s'. Returns whole seconds or null. */
export function parseTime(raw: string | null | undefined): number | null {
	if (raw == null) return null;
	const v = String(raw).trim().toLowerCase();
	if (!v) return null;
	if (/^\d+(\.\d+)?$/.test(v)) return Math.floor(Number(v));
	if (/^\d{1,3}(:\d{1,2}){1,2}$/.test(v)) {
		const parts = v.split(':').map(Number);
		if (parts.slice(1).some((p) => p > 59)) return null;
		return parts.reduce((a, b) => a * 60 + b, 0);
	}
	const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(v);
	if (m && (m[1] || m[2] || m[3])) return (Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * 60 + Number(m[3] ?? 0);
	return null;
}

/** 83 → '1:23', 3723 → '1:02:03'. */
export function formatTime(sec: number): string {
	const t = Math.max(0, Math.floor(sec));
	const h = Math.floor(t / 3600);
	const m = Math.floor((t % 3600) / 60);
	const s = t % 60;
	return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Pull the video id (and a `t=` / `start=` timestamp) out of anything a person
 * might paste: watch, youtu.be, shorts, embed, live, music.youtube, m., the
 * nocookie domain, or a bare 11-character id.
 */
export function parseYouTubeUrl(raw: string): { id: string; start?: number } | null {
	const text = (raw ?? '').trim();
	if (!text) return null;
	if (YT_ID.test(text)) return { id: text };
	let u: URL;
	try {
		u = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
	} catch {
		return null;
	}
	const host = u.hostname.toLowerCase().replace(/^www\.|^m\.|^music\./, '');
	let id: string | null = null;
	if (host === 'youtu.be') id = u.pathname.split('/')[1] ?? null;
	else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
		const seg = u.pathname.split('/').filter(Boolean);
		if (seg[0] === 'watch') id = u.searchParams.get('v');
		else if (['shorts', 'embed', 'live', 'v', 'e'].includes(seg[0] ?? '')) id = seg[1] ?? null;
		else if (!seg.length) id = u.searchParams.get('v');
	}
	if (!id || !YT_ID.test(id)) return null;
	const hash = new URLSearchParams(u.hash.replace(/^#/, ''));
	const t = parseTime(u.searchParams.get('t') ?? u.searchParams.get('start') ?? hash.get('t'));
	return t != null && t > 0 && t <= YT_MAX_START ? { id, start: t } : { id };
}

/** Clamp a clip into the rules: 0 ≤ start, start < end ≤ start + YT_MAX_CLIP. */
export function cleanClip(start: number, end?: number): { start: number; end: number } {
	const s = Math.max(0, Math.min(YT_MAX_START, Math.floor(Number.isFinite(start) ? start : 0)));
	let e = end !== undefined && Number.isFinite(end) ? Math.floor(end) : s + YT_DEFAULT_CLIP;
	if (e <= s) e = s + YT_DEFAULT_CLIP;
	if (e - s > YT_MAX_CLIP) e = s + YT_MAX_CLIP;
	return { start: s, end: e };
}

/** Why a start/end pair is not allowed, or '' when it is fine. */
export function clipError(start: number | null, end: number | null): string {
	if (start == null) return 'Start needs mm:ss, like 0:45.';
	if (end == null) return 'End needs mm:ss, like 1:30.';
	if (end <= start) return 'End has to come after the start.';
	if (end - start > YT_MAX_CLIP) return `Keep the clip under ${YT_MAX_CLIP / 60} minutes.`;
	if (start > YT_MAX_START) return 'That start is too far in.';
	return '';
}

export const DEFAULT_MUSIC: Music = { kind: 'none' };

export const TUNE_IDS: TuneId[] = ['musicbox', 'piano', 'guitar', 'lofi', 'stars'];

export type TuneInfo = {
	name: string;
	blurb: string;
	/** A tiny glyph for chips and the player. */
	glyph: string;
	/** Drawn icon for the glyph (UI renders this when set). */
	icon?: IconName;
	/** Seconds in one seamless loop cycle (see render-music.py). */
	cycle: number;
	bpm: number;
};

export const TUNES: Record<TuneId, TuneInfo> = {
	musicbox: { name: 'Music box', blurb: 'A little waltz from a keepsake box.', glyph: '♫', icon: 'notes', cycle: 34.28571, bpm: 84 },
	piano: { name: 'Soft piano', blurb: 'Slow arpeggios, late at night.', glyph: '♩', icon: 'note', cycle: 53.33333, bpm: 72 },
	guitar: { name: 'Porch guitar', blurb: 'Fingerpicked, warm, unhurried.', glyph: '♪', icon: 'note', cycle: 41.73913, bpm: 92 },
	lofi: { name: 'Lo-fi night', blurb: 'Rhodes, brushed drums, vinyl dust.', glyph: '♬', icon: 'notes', cycle: 50.52632, bpm: 76 },
	stars: { name: 'Starlight', blurb: 'Pads and tiny bells, like a sky.', glyph: '✦', icon: 'sparkle', cycle: 58.18182, bpm: 66 },
};

/** Played instead when a YouTube clip can't play (removed, embedding off). */
export const YOUTUBE_FALLBACK: TuneId = 'piano';

export function isTuneId(v: unknown): v is TuneId {
	return typeof v === 'string' && Object.prototype.hasOwnProperty.call(TUNES, v);
}

export function musicOf(v: unknown): Music {
	if (!v) return { kind: 'none' };
	if (typeof v === 'string') return decodeMusic(v);
	if (typeof v === 'object' && v && 'kind' in (v as object)) {
		const m = v as { kind: string; id?: unknown };
		if (m.kind === 'tune' && isTuneId(m.id)) return { kind: 'tune', id: m.id };
		if (m.kind === 'youtube') {
			const y = v as { id?: unknown; start?: unknown; end?: unknown };
			if (typeof y.id === 'string' && YT_ID.test(y.id)) return { kind: 'youtube', id: y.id, ...cleanClip(Number(y.start ?? 0), y.end === undefined ? undefined : Number(y.end)) };
		}
	}
	return { kind: 'none' };
}

export function musicsEqual(a: Music | undefined, b: Music | undefined): boolean {
	const x = a ?? DEFAULT_MUSIC;
	const y = b ?? DEFAULT_MUSIC;
	if (x.kind !== y.kind) return false;
	if (x.kind === 'none' || y.kind === 'none') return true;
	if (x.kind === 'youtube' && y.kind === 'youtube') return x.id === y.id && x.start === y.start && x.end === y.end;
	return x.id === y.id;
}

export function encodeMusic(music: Music | undefined): string | undefined {
	if (!music || music.kind === 'none') return undefined;
	if (music.kind === 'youtube') {
		const c = cleanClip(music.start, music.end);
		return `yt:${music.id}@${c.start}-${c.end}`;
	}
	return music.id;
}

/**
 * `musicbox` … built-in songs; `yt:VIDEOID[@start[-end]]` a YouTube clip.
 * Older links carried `yt:VIDEOID[@start]` (no end) and play again from that
 * start for the default clip length.
 */
export function decodeMusic(raw: unknown): Music {
	if (typeof raw !== 'string' || !raw) return { kind: 'none' };
	if (isTuneId(raw)) return { kind: 'tune', id: raw };
	const m = /^yt:([A-Za-z0-9_-]{11})(?:@(\d{1,6})(?:-(\d{1,6}))?)?$/.exec(raw);
	if (m) return { kind: 'youtube', id: m[1], ...cleanClip(Number(m[2] ?? 0), m[3] === undefined ? undefined : Number(m[3])) };
	return { kind: 'none' };
}

export function musicLabel(music: Music | undefined): string {
	if (!music || music.kind === 'none') return 'No music';
	if (music.kind === 'youtube') return `YouTube · ${formatTime(music.start)}–${formatTime(music.end)}`;
	return TUNES[music.id].name;
}

export function tuneUrl(id: TuneId): string {
	const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? './';
	return `${base.endsWith('/') ? base : `${base}/`}music/${id}.mp3`;
}

/* ------------------------------------------------------------------ player */

let sharedCtx: AudioContext | null = null;
const buffers = new Map<TuneId, Promise<AudioBuffer>>();
const raw = new Map<TuneId, Promise<ArrayBuffer>>();

export function audioContext(): AudioContext | null {
	if (typeof window === 'undefined') return null;
	if (!sharedCtx) {
		const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
		if (!C) return null;
		sharedCtx = new C();
	}
	return sharedCtx;
}

/** Start downloading a song early (no audio context needed). */
export function prefetchTune(id: TuneId): Promise<ArrayBuffer> {
	let p = raw.get(id);
	if (!p) {
		p = fetch(tuneUrl(id)).then((r) => {
			if (!r.ok) throw new Error(`song ${id}: ${r.status}`);
			return r.arrayBuffer();
		});
		p.catch(() => raw.delete(id));
		raw.set(id, p);
	}
	return p;
}

function bufferFor(ctx: AudioContext, id: TuneId): Promise<AudioBuffer> {
	let p = buffers.get(id);
	if (!p) {
		p = prefetchTune(id).then(
			(ab) =>
				new Promise<AudioBuffer>((resolve, reject) => {
					// slice: decodeAudioData detaches the buffer it is given
					ctx.decodeAudioData(ab.slice(0), resolve, reject);
				}),
		);
		p.catch(() => buffers.delete(id));
		buffers.set(id, p);
	}
	return p;
}

/**
 * Call inside a tap/click handler: resumes the context and plays one silent
 * sample so iOS treats audio as unlocked for this page.
 */
export function unlockAudio(): AudioContext | null {
	const ctx = audioContext();
	if (!ctx) return null;
	try {
		if (ctx.state === 'suspended') void ctx.resume();
		const b = ctx.createBuffer(1, 1, 22050);
		const s = ctx.createBufferSource();
		s.buffer = b;
		s.connect(ctx.destination);
		s.start(0);
	} catch {
		/* ignore */
	}
	return ctx;
}

export type SongHandle = {
	stop: (fade?: number) => void;
	setMuted: (muted: boolean) => void;
	/** Fills `out` with 0..1 levels for a small character waveform. */
	levels: (out: Float32Array) => void;
	/** Seconds into the song, for beat-synced motion. */
	position: () => number;
	ready: Promise<boolean>;
};

/**
 * Play a song on the shared context, looping seamlessly from 0.5 s to
 * 0.5 s + cycle (the file carries one extra second for decoder offsets).
 */
export function playSong(id: TuneId, opts: { volume?: number; fadeIn?: number; dest?: AudioNode } = {}): SongHandle {
	const ctx = audioContext();
	const volume = opts.volume ?? 0.8;
	let src: AudioBufferSourceNode | null = null;
	let stopped = false;
	let muted = false;
	let startedAt = 0;
	const gain = ctx?.createGain() ?? null;
	const analyser = ctx?.createAnalyser() ?? null;
	let bins: Uint8Array<ArrayBuffer> | null = null;
	if (ctx && gain && analyser) {
		analyser.fftSize = 256;
		analyser.smoothingTimeConstant = 0.78;
		bins = new Uint8Array(analyser.frequencyBinCount);
		gain.gain.value = 0.0001;
		gain.connect(analyser);
		analyser.connect(opts.dest ?? ctx.destination);
	}
	const ready: Promise<boolean> = ctx
		? bufferFor(ctx, id)
				.then((buf) => {
					if (stopped || !gain) return false;
					src = ctx.createBufferSource();
					src.buffer = buf;
					src.loop = true;
					const cycle = TUNES[id].cycle;
					src.loopStart = Math.min(0.5, buf.duration / 4);
					src.loopEnd = Math.min(buf.duration, src.loopStart + cycle);
					src.connect(gain);
					const now = ctx.currentTime;
					src.start(now + 0.02);
					startedAt = now + 0.02;
					gain.gain.cancelScheduledValues(now);
					gain.gain.setValueAtTime(0.0001, now);
					gain.gain.exponentialRampToValueAtTime(muted ? 0.0001 : volume, now + (opts.fadeIn ?? 1.6));
					return true;
				})
				.catch(() => false)
		: Promise.resolve(false);

	return {
		ready,
		setMuted(m) {
			muted = m;
			if (!ctx || !gain) return;
			const now = ctx.currentTime;
			gain.gain.cancelScheduledValues(now);
			gain.gain.setTargetAtTime(m ? 0.0001 : volume, now, 0.12);
		},
		stop(fade = 0.6) {
			stopped = true;
			if (!ctx || !gain) return;
			const now = ctx.currentTime;
			try {
				gain.gain.cancelScheduledValues(now);
				gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
				gain.gain.exponentialRampToValueAtTime(0.0001, now + fade);
				src?.stop(now + fade + 0.05);
			} catch {
				/* already stopped */
			}
			setTimeout(() => {
				try {
					gain.disconnect();
					analyser?.disconnect();
				} catch {
					/* ignore */
				}
			}, (fade + 0.2) * 1000);
		},
		levels(out) {
			if (!analyser || !bins || !src) {
				out.fill(0);
				return;
			}
			analyser.getByteFrequencyData(bins);
			const n = out.length;
			// log-spaced bands across the useful range
			const usable = Math.floor(bins.length * 0.7);
			for (let i = 0; i < n; i++) {
				const a = Math.floor(Math.pow(usable, i / n));
				const b = Math.max(a + 1, Math.floor(Math.pow(usable, (i + 1) / n)));
				let s = 0;
				for (let k = a; k < b; k++) s += bins[k];
				out[i] = Math.min(1, s / (b - a) / 210);
			}
		},
		position() {
			if (!ctx || !src) return 0;
			return Math.max(0, ctx.currentTime - startedAt);
		},
	};
}

/* -------------------------------------------------- YouTube song naming */

const JUNK_TAG =
	/\s*[([【]\s*(?:official\s*)?(?:hd\s*|hq\s*|4k\s*)?(?:music\s*video|lyric\s*video|lyrics?|audio|video|visuali[sz]er|mv|m\/v|live|performance\s*video|color\s*coded\s*lyrics|full\s*album|remaster(?:ed)?(?:\s*\d{4})?|\d{4}\s*remaster(?:ed)?|explicit|clean|hd|hq|4k)[^)\]】]*[)\]】]/gi;

/** Strip "(Official Audio)", "[Lyrics]", "| Vevo", "#hashtags" and similar from a YouTube title. */
export function cleanSongTitle(t: string): string {
	let s = String(t ?? '').replace(/\s+/g, ' ').trim();
	s = s.replace(/\s+#\S+/g, '');
	s = s.replace(/\s*[|｜].*$/, '');
	for (let k = 0; k < 3; k++) s = s.replace(JUNK_TAG, '');
	s = s.replace(/\s*-\s*(?:official\s*)?(?:music\s*video|lyric\s*video|lyrics|audio|video)\s*$/i, '');
	return s.replace(/\s+/g, ' ').replace(/^["“]|["”]$/g, '').trim();
}

/** "TaylorSwiftVEVO" / "Adele - Topic" / "Official Hozier" → a readable artist name. */
export function cleanArtist(a: string): string {
	return String(a ?? '')
		.replace(/\s*-\s*Topic$/i, '')
		.replace(/VEVO$/i, '')
		.replace(/\s*(?:official|music)?\s*(?:channel)?$/i, '')
		.replace(/^official\s+/i, '')
		.trim();
}

/**
 * Split a YouTube video's title/author into what a music box should show.
 * "Artist - Title (Official Audio)" → { artist: "Artist", title: "Title" };
 * otherwise the channel name stands in for the artist.
 */
export function songMeta(title: string, author = ''): { title: string; artist: string } {
	const clean = cleanSongTitle(title);
	const m = /^(.{1,80}?)\s+[-–—~]\s+(.+)$/.exec(clean);
	if (m) return { artist: m[1].trim(), title: m[2].replace(/^["“]|["”]$/g, '').trim() };
	return { title: clean, artist: cleanArtist(author) };
}
