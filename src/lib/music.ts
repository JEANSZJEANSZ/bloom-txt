/**
 * Built-in songs. All are original compositions rendered offline by
 * `scripts/render-music.py` into small MP3 loops that ship with the site
 * (public/music). Nothing is streamed from a third party, so no foreign
 * player UI can ever appear on a gift.
 */

export type TuneId = 'musicbox' | 'piano' | 'lofi' | 'stars' | 'guitar';

export type Music = { kind: 'none' } | { kind: 'tune'; id: TuneId };

export const DEFAULT_MUSIC: Music = { kind: 'none' };

export const TUNE_IDS: TuneId[] = ['musicbox', 'piano', 'guitar', 'lofi', 'stars'];

export type TuneInfo = {
	name: string;
	blurb: string;
	/** A tiny glyph for chips and the player. */
	glyph: string;
	/** Seconds in one seamless loop cycle (see render-music.py). */
	cycle: number;
	bpm: number;
};

export const TUNES: Record<TuneId, TuneInfo> = {
	musicbox: { name: 'Music box', blurb: 'A little waltz from a keepsake box.', glyph: '♫', cycle: 34.28571, bpm: 84 },
	piano: { name: 'Soft piano', blurb: 'Slow arpeggios, late at night.', glyph: '♩', cycle: 53.33333, bpm: 72 },
	guitar: { name: 'Porch guitar', blurb: 'Fingerpicked, warm, unhurried.', glyph: '♪', cycle: 41.73913, bpm: 92 },
	lofi: { name: 'Lo-fi night', blurb: 'Rhodes, brushed drums, vinyl dust.', glyph: '♬', cycle: 50.52632, bpm: 76 },
	stars: { name: 'Starlight', blurb: 'Pads and tiny bells, like a sky.', glyph: '✦', cycle: 58.18182, bpm: 66 },
};

/** Gift links made when a song could come from YouTube now get this one. */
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
		if (m.kind === 'youtube') return { kind: 'tune', id: YOUTUBE_FALLBACK };
	}
	return { kind: 'none' };
}

export function musicsEqual(a: Music | undefined, b: Music | undefined): boolean {
	const x = a ?? DEFAULT_MUSIC;
	const y = b ?? DEFAULT_MUSIC;
	if (x.kind === 'none' || y.kind === 'none') return x.kind === y.kind;
	return x.id === y.id;
}

export function encodeMusic(music: Music | undefined): string | undefined {
	if (!music || music.kind === 'none') return undefined;
	return music.id;
}

/** Old links may carry `yt:VIDEOID[@sec]`; those map to a built-in song. */
export function decodeMusic(raw: unknown): Music {
	if (typeof raw !== 'string' || !raw) return { kind: 'none' };
	if (isTuneId(raw)) return { kind: 'tune', id: raw };
	if (/^yt:[A-Za-z0-9_-]{11}(?:@\d+)?$/.test(raw)) return { kind: 'tune', id: YOUTUBE_FALLBACK };
	return { kind: 'none' };
}

export function musicLabel(music: Music | undefined): string {
	if (!music || music.kind === 'none') return 'No music';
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
export function playSong(id: TuneId, opts: { volume?: number; fadeIn?: number } = {}): SongHandle {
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
		analyser.connect(ctx.destination);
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
