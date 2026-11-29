/**
 * Tiny WebAudio sound kit for the studio. Everything is synthesised (no
 * assets), quiet, and silent until the first user gesture. Mute persists.
 */
export type Sfx = 'pop' | 'pluck' | 'whoosh' | 'chime' | 'tick' | 'thud' | 'blip';

const MUTE_KEY = 'bloom-txt:mute';
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let muted = readMute();
const listeners = new Set<(m: boolean) => void>();

function readMute(): boolean {
	try {
		return typeof localStorage !== 'undefined' && localStorage.getItem(MUTE_KEY) === '1';
	} catch {
		return false;
	}
}

export function isMuted(): boolean {
	return muted;
}

export function setMuted(m: boolean): void {
	muted = m;
	try {
		localStorage.setItem(MUTE_KEY, m ? '1' : '0');
	} catch {
		/* private mode */
	}
	for (const l of listeners) l(m);
}

export function onMuteChange(fn: (m: boolean) => void): () => void {
	listeners.add(fn);
	return () => listeners.delete(fn);
}

function audio(): { ctx: AudioContext; out: GainNode } | null {
	if (typeof window === 'undefined') return null;
	const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
	if (!AC) return null;
	if (!ctx) {
		try {
			ctx = new AC();
			master = ctx.createGain();
			master.gain.value = 0.32;
			master.connect(ctx.destination);
		} catch {
			return null;
		}
	}
	if (ctx.state === 'suspended') void ctx.resume();
	return { ctx, out: master! };
}

function tone(
	a: { ctx: AudioContext; out: GainNode },
	type: OscillatorType,
	f0: number,
	f1: number,
	dur: number,
	vol: number,
	delay = 0,
) {
	const t = a.ctx.currentTime + delay;
	const o = a.ctx.createOscillator();
	const g = a.ctx.createGain();
	o.type = type;
	o.frequency.setValueAtTime(f0, t);
	o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
	g.gain.setValueAtTime(0.0001, t);
	g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
	g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
	o.connect(g).connect(a.out);
	o.start(t);
	o.stop(t + dur + 0.02);
}

function noise(a: { ctx: AudioContext; out: GainNode }, dur: number, vol: number, from: number, to: number) {
	const n = Math.floor(a.ctx.sampleRate * dur);
	const buf = a.ctx.createBuffer(1, n, a.ctx.sampleRate);
	const d = buf.getChannelData(0);
	for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
	const src = a.ctx.createBufferSource();
	src.buffer = buf;
	const f = a.ctx.createBiquadFilter();
	f.type = 'bandpass';
	f.Q.value = 1.4;
	const t = a.ctx.currentTime;
	f.frequency.setValueAtTime(from, t);
	f.frequency.exponentialRampToValueAtTime(to, t + dur);
	const g = a.ctx.createGain();
	g.gain.setValueAtTime(0.0001, t);
	g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.35);
	g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
	src.connect(f).connect(g).connect(a.out);
	src.start(t);
}

/**
 * Create / resume the audio context inside a user gesture (iOS Safari only
 * lets audio start from a tap). Safe to call repeatedly.
 */
export function unlockSfx(): void {
	const a = audio();
	if (!a) return;
	try {
		// A silent one-sample buffer fully unlocks older iOS WebKit.
		const b = a.ctx.createBuffer(1, 1, a.ctx.sampleRate);
		const src = a.ctx.createBufferSource();
		src.buffer = b;
		src.connect(a.out);
		src.start(0);
	} catch {
		/* ignore */
	}
}

/** Pentatonic steps for the 8-bit letter blips (semitones over E5). */
const BLIP_STEPS = [0, 2, 4, 7, 9, 12, 14];

/** Play a studio sound (no-op when muted or audio is unavailable). */
export function sfx(kind: Sfx, pitch = 1): void {
	if (muted) return;
	const a = audio();
	if (!a) return;
	play(a, kind, pitch);
}

/** The shared audio context (created on demand), for routing sounds elsewhere. */
export function sfxContext(): AudioContext | null {
	return audio()?.ctx ?? null;
}

/**
 * Play a sound into another node (e.g. a MediaStreamDestination for a video),
 * not the speakers. Ignores the studio mute.
 */
export function sfxInto(out: GainNode, kind: Sfx, pitch = 1): void {
	const a = audio();
	if (!a || out.context !== a.ctx) return;
	play({ ctx: a.ctx, out }, kind, pitch);
}

function play(a: { ctx: AudioContext; out: GainNode }, kind: Sfx, pitch: number): void {
	switch (kind) {
		case 'pop':
			tone(a, 'sine', 380 * pitch, 900 * pitch, 0.16, 0.5);
			tone(a, 'triangle', 1200 * pitch, 1800 * pitch, 0.08, 0.12, 0.04);
			break;
		case 'pluck':
			tone(a, 'triangle', 660 * pitch, 640 * pitch, 0.22, 0.28);
			break;
		case 'whoosh':
			noise(a, 0.32, 0.35, 400, 2600);
			break;
		case 'chime':
			[523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(a, 'sine', f * pitch, f * pitch, 0.7, 0.16, i * 0.07));
			break;
		case 'tick':
			tone(a, 'square', 1800 * pitch, 1500 * pitch, 0.03, 0.05);
			break;
		case 'thud':
			tone(a, 'sine', 180, 60, 0.18, 0.4);
			break;
		case 'blip': {
			// A tiny 8-bit tick: square + triangle an octave down, very quiet.
			// `pitch` picks a pentatonic step (0–1), so runs sound like a tune.
			const step = BLIP_STEPS[Math.max(0, Math.min(BLIP_STEPS.length - 1, Math.floor(pitch * BLIP_STEPS.length)))];
			const f = 659.25 * Math.pow(2, step / 12);
			tone(a, 'square', f, f * 1.015, 0.045, 0.03);
			tone(a, 'triangle', f / 2, f / 2, 0.07, 0.035);
			break;
		}
	}
}
