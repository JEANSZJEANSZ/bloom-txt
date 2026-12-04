/**
 * Gift-page FX layer: one fixed, pointer-transparent canvas above the page
 * that draws every moving glyph — the paper envelope and its wax seal, the
 * burst of tiles when the seal breaks, the swirl that assembles into the
 * bouquet, the letter's characters floating into place (and breathing /
 * rippling once settled), and the closing petal rain.
 *
 * Positions that belong to page elements are stored relative to an
 * "anchor" (a function returning that element's viewport rect), so things
 * stay glued to the layout while the page scrolls or resizes.
 */
import { hexRgb, PETALS, SCRAMBLE } from './glyphs';
import type { EnvelopeSpec } from './envelopeArt';

export type AnchorFn = () => DOMRect | null;
export type Target = { x: number; y: number; ch: string; color: string };
export type LetterChar = { x: number; y: number; ch: string };
export type Source = { x: number; y: number; color?: string };

const MONO = '"IBM Plex Mono", ui-monospace, monospace';

const enum M {
	Rest = 0,
	Free = 1,
	Seek = 2,
	Landed = 3,
	Fade = 4,
}

type P = {
	x: number;
	y: number;
	vx: number;
	vy: number;
	ch: string;
	fg: string;
	r: number;
	g: number;
	b: number;
	bg: string;
	tileA: number;
	tw: number;
	th: number;
	size: number;
	a: number;
	mode: M;
	anchor: string;
	hx: number;
	hy: number;
	col: number;
	seal: boolean;
	// seek
	sx: number;
	sy: number;
	cx: number;
	cy: number;
	t0: number;
	dur: number;
	started: boolean;
	fch: string;
	fr: number;
	fg2: number;
	fb: number;
	fsize: number;
	sr: number;
	sg: number;
	sb: number;
	ssize: number;
	sa: number;
	scrT: number;
	spawnFade: boolean;
	fadeT: number;
};

type LC = {
	tx: number;
	ty: number;
	ch: string;
	i: number;
	t0: number;
	dur: number;
	launched: boolean;
	sx: number;
	sy: number;
	cx: number;
	cy: number;
	sr: number;
	sg: number;
	sb: number;
	scr: string;
	scrT: number;
	done: boolean;
};

type Petal = { x: number; y: number; vx: number; vy: number; ch: string; color: string; size: number; rot: number; vr: number; t: number; loop?: boolean };

type Wave = { x: number; y: number; t0: number };

function blank(): P {
	return {
		x: 0, y: 0, vx: 0, vy: 0, ch: ' ', fg: '#fff', r: 255, g: 255, b: 255, bg: '', tileA: 0, tw: 0, th: 0, size: 12, a: 1,
		mode: M.Free, anchor: '', hx: 0, hy: 0, col: 0, seal: false,
		sx: 0, sy: 0, cx: 0, cy: 0, t0: 0, dur: 1, started: false, fch: ' ', fr: 0, fg2: 0, fb: 0, fsize: 12,
		sr: 0, sg: 0, sb: 0, ssize: 12, sa: 1, scrT: 0, spawnFade: false, fadeT: 0,
	};
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOutBack = (t: number) => {
	const c1 = 1.4;
	const c3 = c1 + 1;
	return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};
const smooth = (a: number, b: number, t: number) => {
	const x = Math.max(0, Math.min(1, (t - a) / (b - a)));
	return x * x * (3 - 2 * x);
};

export type FxHandle = ReturnType<typeof createFx>;

export function createFx(
	canvas: HTMLCanvasElement,
	opts: {
		reduced?: boolean;
		level?: () => number;
		/** Offscreen use (video export): fixed size, no rAF — the caller drives `step(dt)`. */
		manual?: { w: number; h: number; dpr: number };
	} = {},
) {
	const manual = opts.manual ?? null;
	const ctx = canvas.getContext('2d')!;
	const reduced = !!opts.reduced;
	const anchors = new Map<string, AnchorFn>();
	const rects = new Map<string, DOMRect | null>();
	let ps: P[] = [];
	let letters: LC[] = [];
	let letterFont = '';
	let letterColor: [number, number, number] = [20, 17, 15];
	let letterResolve: (() => void) | null = null;
	let petals: Petal[] = [];
	const waves: Wave[] = [];
	let env: { cw: number; ch: number; spec: EnvelopeSpec } | null = null;
	let envHover = false;
	let crackT = -1;
	let attractor: (() => { x: number; y: number }) | null = null;
	let assembleResolve: (() => void) | null = null;
	let pointer = { x: -9999, y: -9999, on: false };
	let clipTop: () => number = () => 0;
	let w = 0;
	let h = 0;
	let dpr = 1;
	let raf = 0;
	let last = 0;
	let now = 0;
	let destroyed = false;
	const sizeBuckets = new Map<number, P[]>();

	function resize() {
		if (manual) {
			w = manual.w;
			h = manual.h;
			dpr = manual.dpr;
			canvas.width = Math.round(w * dpr);
			canvas.height = Math.round(h * dpr);
			return;
		}
		w = window.innerWidth;
		h = window.innerHeight;
		dpr = Math.min(2, window.devicePixelRatio || 1);
		canvas.width = Math.round(w * dpr);
		canvas.height = Math.round(h * dpr);
		canvas.style.width = `${w}px`;
		canvas.style.height = `${h}px`;
		wake();
	}

	function busy() {
		return ps.length > 0 || letters.length > 0 || petals.length > 0;
	}

	function wake() {
		if (manual) return;
		if (!raf && !destroyed) {
			last = 0;
			raf = requestAnimationFrame(frame);
		}
	}

	function rectOf(name: string): DOMRect | null {
		if (rects.has(name)) return rects.get(name)!;
		const r = anchors.get(name)?.() ?? null;
		rects.set(name, r);
		return r;
	}

	/* ---------------------------------------------------------- envelope */

	function envelope(spec: EnvelopeSpec, cw: number, chh: number) {
		env = { cw, ch: chh, spec };
		ps = ps.filter((p) => p.anchor !== 'env');
		const fsz = chh * 0.78;
		for (const t of spec.tiles) {
			const p = blank();
			p.mode = M.Rest;
			p.anchor = 'env';
			p.hx = t.c * cw + cw / 2;
			p.hy = t.r * chh + chh / 2;
			p.col = t.c;
			p.ch = t.ch;
			p.fg = t.fg;
			[p.r, p.g, p.b] = hexRgb(t.fg);
			p.bg = t.bg;
			p.tileA = t.bg ? 1 : 0;
			p.tw = cw;
			p.th = chh;
			p.size = fsz;
			p.seal = t.kind === 'seal';
			ps.push(p);
		}
		wake();
	}

	function clearEnvelope() {
		ps = ps.filter((p) => p.anchor !== 'env');
		env = null;
	}

	function hoverSeal(on: boolean) {
		envHover = on;
	}

	/** A short shiver and crack lines across the seal before it bursts. */
	function crack(): Promise<void> {
		crackT = now;
		for (const p of ps) if (p.seal && p.ch !== ' ') p.ch = Math.random() < 0.5 ? '╱' : '╲';
		return new Promise((r) => setTimeout(r, reduced || manual ? 0 : 320));
	}

	function sealPoint(): { x: number; y: number } {
		const rr = rectOf('env');
		if (!rr || !env) return { x: w / 2, y: h / 2 };
		return { x: rr.left + env.spec.seal.c * env.cw + env.cw / 2, y: rr.top + env.spec.seal.r * env.ch + env.ch / 2 };
	}

	function burst(origin?: { x: number; y: number }) {
		const o = origin ?? sealPoint();
		const maxD = Math.hypot(w, h) * 0.5;
		for (const p of ps) {
			if (p.mode === M.Rest || p.mode === M.Landed) {
				const rr = rectOf(p.anchor);
				if (rr) {
					p.x = rr.left + p.hx;
					p.y = rr.top + p.hy;
				}
			}
			const dx = p.x - o.x;
			const dy = p.y - o.y;
			const d = Math.max(1, Math.hypot(dx, dy));
			const k = 1 - Math.min(1, d / maxD) * 0.55;
			const sp = (240 + Math.random() * 980) * k;
			const sw = (Math.random() < 0.5 ? -1 : 1) * sp * 0.35;
			p.vx = (dx / d) * sp + (-dy / d) * sw + (Math.random() - 0.5) * 120;
			p.vy = (dy / d) * sp + (dx / d) * sw - 160 - Math.random() * 200;
			p.mode = M.Free;
			p.anchor = '';
			// dark ink would vanish against the night: confetti takes the paper's colour
			if ((p.r * 0.3 + p.g * 0.59 + p.b * 0.11) / 255 < 0.35) [p.r, p.g, p.b] = hexRgb(p.bg || '#f1e9dc');
		}
		wake();
	}

	/* ---------------------------------------------------------- assemble */

	/**
	 * Fly particles into `targets` (positions relative to `anchor`). Existing
	 * free particles are reused; extras are spawned from the edges of the swirl.
	 */
	function assemble(
		targets: Target[],
		o: { anchor: string; size: number; spread?: number; flight?: number; maxParticles?: number; from?: 'swirl' | 'field' },
	): Promise<void> {
		const max = o.maxParticles ?? 2600;
		let tg = targets;
		if (tg.length > max) {
			const keep: Target[] = [];
			const step = tg.length / max;
			for (let i = 0; i < max; i++) keep.push(tg[Math.floor(i * step)]);
			tg = keep;
		}
		// bottom first, so the bunch builds up from the tie like it is growing
		const order = tg
			.map((t, i) => ({ t, k: -t.y + (Math.random() - 0.5) * 40, i }))
			.sort((a, b) => a.k - b.k)
			.map((e) => e.t);
		const free = ps.filter((p) => p.mode === M.Free);
		// shuffle the pool so paper tiles land all over the bunch
		for (let i = free.length - 1; i > 0; i--) {
			const j = (Math.random() * (i + 1)) | 0;
			[free[i], free[j]] = [free[j], free[i]];
		}
		const spread = reduced ? 0 : (o.spread ?? 1.3);
		const flight = o.flight ?? 1.15;
		const a = attractor?.() ?? { x: w / 2, y: h / 2 };
		const n = order.length;
		const used = new Set<P>();
		for (let i = 0; i < n; i++) {
			const t = order[i];
			let p = free[i];
			if (!p) {
				p = blank();
				const ang = Math.random() * Math.PI * 2;
				const rad = (o.from === 'field' ? 0.9 : 0.45) * Math.max(w, h) * (0.6 + Math.random() * 0.5);
				p.x = a.x + Math.cos(ang) * rad;
				p.y = a.y + Math.sin(ang) * rad * 0.7;
				p.size = o.size;
				p.ch = SCRAMBLE[(Math.random() * SCRAMBLE.length) | 0];
				p.spawnFade = true;
				p.a = 0;
				const pal = PAL[(Math.random() * PAL.length) | 0];
				[p.r, p.g, p.b] = pal;
				ps.push(p);
			}
			used.add(p);
			p.mode = M.Seek;
			p.anchor = o.anchor;
			p.hx = t.x;
			p.hy = t.y;
			p.t0 = now + (i / Math.max(1, n)) * spread + Math.random() * 0.08;
			p.dur = flight * (0.8 + Math.random() * 0.45);
			p.started = false;
			p.fch = t.ch;
			[p.fr, p.fg2, p.fb] = hexRgb(t.color);
			p.fsize = o.size;
		}
		// leftovers drift away as dust
		for (const p of free) {
			if (used.has(p)) continue;
			p.mode = M.Fade;
			p.fadeT = now;
			p.sa = p.a;
			p.dur = 0.9;
		}
		wake();
		return new Promise((res) => {
			assembleResolve = res;
		});
	}

	/** Particles that already sit on the stage (for a replay): start landed. */
	function fromCells(targets: Target[], o: { anchor: string; size: number; max?: number }) {
		const max = o.max ?? 2200;
		const step = Math.max(1, targets.length / max);
		for (let i = 0; i < targets.length; i += step) {
			const t = targets[Math.floor(i)];
			const p = blank();
			p.mode = M.Landed;
			p.anchor = o.anchor;
			p.hx = t.x;
			p.hy = t.y;
			p.ch = t.ch;
			[p.r, p.g, p.b] = hexRgb(t.color);
			p.size = o.size;
			ps.push(p);
		}
		wake();
	}

	function setAttractor(fn: (() => { x: number; y: number }) | null) {
		attractor = fn;
	}

	function fadeAll(ms = 350) {
		for (const p of ps) {
			if (p.mode === M.Rest) continue;
			if (p.mode === M.Landed || p.mode === M.Seek) {
				const rr = rectOf(p.anchor);
				if (p.mode === M.Seek) {
					p.ch = p.fch;
					p.size = p.fsize;
					[p.r, p.g, p.b] = [p.fr, p.fg2, p.fb];
				}
				if (rr) {
					p.x = rr.left + p.hx;
					p.y = rr.top + p.hy;
				}
				p.vx = p.vy = 0;
			}
			p.mode = M.Fade;
			p.fadeT = now;
			p.sa = p.a;
			p.dur = ms / 1000;
		}
		wake();
	}

	/** Jump every flight to its end (tap to skip). */
	function finish() {
		for (const p of ps) {
			if (p.mode === M.Seek) {
				p.mode = M.Landed;
				p.ch = p.fch;
				p.size = p.fsize;
				p.r = p.fr;
				p.g = p.fg2;
				p.b = p.fb;
				p.a = 1;
				p.tileA = 0;
			}
		}
		for (const l of letters) {
			l.launched = true;
			l.done = true;
		}
		checkDone();
	}

	/* ------------------------------------------------------------ letter */

	function letter(
		chars: LetterChar[],
		o: { anchor: string; font: string; color: string; sources: () => Source; spread?: number; instant?: boolean; onland?: (i: number, ch: string) => void },
	): Promise<void> {
		letterFont = o.font;
		onLand = o.onland ?? null;
		letterColor = hexRgb(o.color);
		const n = chars.length;
		const spread = o.spread ?? Math.min(3.6, Math.max(1.4, n * 0.016));
		letters = chars.map((c, i) => {
			const s = o.sources();
			const [sr, sg, sb] = hexRgb(s.color ?? '#ff5b2e');
			return {
				tx: c.x,
				ty: c.y,
				ch: c.ch,
				i,
				t0: now + 0.15 + (i / Math.max(1, n)) * spread + Math.random() * 0.12,
				dur: 1.05 + Math.random() * 0.5,
				launched: !!o.instant,
				sx: s.x,
				sy: s.y,
				cx: 0,
				cy: 0,
				sr,
				sg,
				sb,
				scr: SCRAMBLE[(Math.random() * SCRAMBLE.length) | 0],
				scrT: 0,
				done: !!o.instant || reduced,
			};
		});
		// fresh sources are sampled at launch so they follow the layout
		letterSources = o.sources;
		wake();
		if (o.instant || reduced) return Promise.resolve();
		return new Promise((res) => {
			letterResolve = res;
		});
	}
	let letterSources: (() => Source) | null = null;
	let onLand: ((i: number, ch: string) => void) | null = null;

	/** New layout positions for the same characters (resize / font load). */
	function relayoutLetter(chars: LetterChar[]) {
		if (!letters.length) return false;
		if (chars.length !== letters.length) {
			// The text reflowed into a different set of glyph boxes: snap every
			// character straight to its new home rather than keep stale spots.
			const tmpl = letters[0];
			letters = chars.map((c, i) => ({ ...tmpl, tx: c.x, ty: c.y, ch: c.ch, i, launched: true, done: true }));
			checkDone();
			wake();
			return true;
		}
		for (let i = 0; i < chars.length; i++) {
			letters[i].tx = chars[i].x;
			letters[i].ty = chars[i].y;
			letters[i].ch = chars[i].ch;
		}
		wake();
		return true;
	}

	function clearLetter() {
		letters = [];
		letterResolve?.();
		letterResolve = null;
	}

	/* -------------------------------------------------------------- rain */

	/** Petal rain; `loop` keeps it falling forever (each petal respawns at the top). */
	function rain(colors: string[], count = 70, seconds = 4, loop = false) {
		if (reduced) return;
		if (loop && petals.some((p) => p.loop)) return;
		const cols = colors.length ? colors : ['#ff5b2e', '#d7ff3d', '#f1e9dc', '#ff8ad4'];
		for (let i = 0; i < count; i++) {
			petals.push({
				x: Math.random() * w,
				y: -20 - Math.random() * 60,
				vx: (Math.random() - 0.5) * 40,
				vy: 40 + Math.random() * 70,
				ch: PETALS[(Math.random() * PETALS.length) | 0],
				color: cols[(Math.random() * cols.length) | 0],
				size: 12 + Math.random() * 18,
				rot: Math.random() * 6.28,
				vr: (Math.random() - 0.5) * 2,
				t: now + Math.random() * seconds,
				loop,
			});
		}
		wake();
	}

	function ripple(x: number, y: number) {
		waves.push({ x, y, t0: now });
		if (waves.length > 6) waves.shift();
		wake();
	}

	function setPointer(x: number, y: number, on: boolean) {
		pointer = { x, y, on };
	}

	/* ------------------------------------------------------------- frame */

	function checkDone() {
		if (assembleResolve && !ps.some((p) => p.mode === M.Seek)) {
			const r = assembleResolve;
			assembleResolve = null;
			r();
		}
		if (letterResolve && letters.every((l) => l.done)) {
			const r = letterResolve;
			letterResolve = null;
			r();
		}
	}

	function frame(ts: number) {
		raf = 0;
		if (destroyed) return;
		const dt = last ? Math.min(0.05, (ts - last) / 1000) : 1 / 60;
		last = ts;
		render(dt);
		if (busy() || waves.length) raf = requestAnimationFrame(frame);
	}

	/** One fixed time step (manual mode). */
	function step(dt: number) {
		if (!destroyed) render(dt);
	}

	function render(dt: number) {
		now += dt;
		rects.clear();
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, w, h);
		const lvl = opts.level?.() ?? 0;

		stepParticles(dt);
		drawParticles(lvl);
		drawLetters(lvl);
		drawPetals(dt);
		checkDone();
	}

	function stepParticles(dt: number) {
		const drag = Math.pow(0.16, dt);
		const at = attractor?.() ?? null;
		let alive = 0;
		for (let i = 0; i < ps.length; i++) {
			const p = ps[i];
			if (p.mode === M.Free) {
				if (at) {
					const dx = at.x - p.x;
					const dy = at.y - p.y;
					const d = Math.max(30, Math.hypot(dx, dy));
					// pull in + orbit: a vortex around the stage
					p.vx += (dx / d) * 900 * dt + (-dy / d) * 700 * dt;
					p.vy += (dy / d) * 900 * dt + (dx / d) * 700 * dt;
				} else {
					p.vy += 260 * dt;
				}
				p.vx *= drag;
				p.vy *= drag;
				p.x += p.vx * dt;
				p.y += p.vy * dt;
				p.tileA = Math.max(0, p.tileA - dt * 0.9);
				p.tw *= Math.pow(0.6, dt);
				p.th *= Math.pow(0.6, dt);
				if (Math.random() < dt * 6 && p.ch !== ' ') p.ch = SCRAMBLE[(Math.random() * SCRAMBLE.length) | 0];
				if (p.ch === ' ' && p.tileA < 0.5) p.ch = Math.random() < 0.3 ? '·' : ' ';
			} else if (p.mode === M.Seek) {
				if (now < p.t0) {
					// still swirling until its turn
					if (at) {
						const dx = at.x - p.x;
						const dy = at.y - p.y;
						const d = Math.max(30, Math.hypot(dx, dy));
						p.vx += (dx / d) * 700 * dt + (-dy / d) * 650 * dt;
						p.vy += (dy / d) * 700 * dt + (dx / d) * 650 * dt;
					}
					p.vx *= drag;
					p.vy *= drag;
					p.x += p.vx * dt;
					p.y += p.vy * dt;
					p.tileA = Math.max(0, p.tileA - dt * 0.9);
					if (p.spawnFade) p.a = Math.min(0.7, p.a + dt * 2);
				} else {
					const rr = rectOf(p.anchor);
					const tx = (rr?.left ?? 0) + p.hx;
					const ty = (rr?.top ?? 0) + p.hy;
					if (!p.started) {
						p.started = true;
						p.sx = p.x;
						p.sy = p.y;
						p.sr = p.r;
						p.sg = p.g;
						p.sb = p.b;
						p.ssize = p.size;
						p.sa = p.a;
						const mx = (p.sx + tx) / 2;
						const my = (p.sy + ty) / 2;
						const dx = tx - p.sx;
						const dy = ty - p.sy;
						const k = (Math.random() - 0.5) * 0.9;
						p.cx = mx - dy * k;
						p.cy = my + dx * k;
					}
					const u = Math.min(1, (now - p.t0) / p.dur);
					const e = ease(u);
					const iu = 1 - e;
					p.x = iu * iu * p.sx + 2 * iu * e * p.cx + e * e * tx;
					p.y = iu * iu * p.sy + 2 * iu * e * p.cy + e * e * ty;
					const c = smooth(0.45, 1, u);
					p.r = p.sr + (p.fr - p.sr) * c;
					p.g = p.sg + (p.fg2 - p.sg) * c;
					p.b = p.sb + (p.fb - p.sb) * c;
					p.size = p.ssize + (p.fsize - p.ssize) * e;
					p.a = p.sa + (1 - p.sa) * smooth(0, 0.4, u);
					p.tileA = Math.max(0, p.tileA - dt * 2.5);
					if (u < 0.8) {
						if (now > p.scrT) {
							p.ch = SCRAMBLE[(Math.random() * SCRAMBLE.length) | 0];
							p.scrT = now + 0.06 + Math.random() * 0.05;
						}
					} else p.ch = p.fch;
					if (u >= 1) {
						p.mode = M.Landed;
						p.r = p.fr;
						p.g = p.fg2;
						p.b = p.fb;
						p.a = 1;
					}
				}
			} else if (p.mode === M.Fade) {
				const k = Math.min(1, (now - p.fadeT) / (p.dur || 0.5));
				p.vx *= drag;
				p.vy *= drag;
				p.vy -= 20 * dt;
				p.x += p.vx * dt;
				p.y += p.vy * dt;
				p.a = p.sa * (1 - k);
				p.tileA = Math.max(0, p.tileA - dt * 3);
				if (k >= 1) continue;
			}
			ps[alive++] = p;
		}
		ps.length = alive;
	}

	function drawParticles(lvl: number) {
		if (!ps.length) return;
		const envR = rectOf('env');
		const crackK = crackT >= 0 ? Math.max(0, 1 - (now - crackT) / 0.32) : 0;
		// pass 1: paper tiles
		let lastFill = '';
		for (const p of ps) {
			let x = p.x;
			let y = p.y;
			if (p.mode === M.Rest || p.mode === M.Landed) {
				const rr = rectOf(p.anchor);
				if (!rr) continue;
				x = rr.left + p.hx;
				y = rr.top + p.hy;
				if (p.mode === M.Rest && p.anchor === 'env' && !reduced) {
					y += Math.sin(now * 1.8 + p.col * 0.22) * 1.6;
					if (pointer.on) {
						const d = Math.hypot(pointer.x - x, pointer.y - y);
						if (d < 120) y -= (1 - d / 120) * (1 - d / 120) * 7;
					}
					if (p.seal) {
						const pulse = envHover ? Math.sin(now * 10) * 1.2 : Math.sin(now * 3) * 0.5;
						y += pulse;
						if (crackK > 0) {
							x += (Math.random() - 0.5) * 5 * crackK;
							y += (Math.random() - 0.5) * 5 * crackK;
						}
					}
				}
				p.x = x;
				p.y = y;
			}
			if (p.tileA > 0.01 && p.bg && p.tw > 0.5) {
				if (p.bg !== lastFill) {
					ctx.fillStyle = p.bg;
					lastFill = p.bg;
				}
				ctx.globalAlpha = p.tileA * p.a;
				ctx.fillRect(x - p.tw / 2, y - p.th / 2, p.tw + 0.6, p.th + 0.6);
			}
		}
		void envR;
		// pass 2: glyphs, bucketed by font size
		sizeBuckets.forEach((b) => (b.length = 0));
		for (const p of ps) {
			if (p.ch === ' ' || p.a <= 0.01) continue;
			const s = Math.max(4, Math.round(p.size * 2) / 2);
			let b = sizeBuckets.get(s);
			if (!b) {
				b = [];
				sizeBuckets.set(s, b);
			}
			b.push(p);
		}
		ctx.textBaseline = 'middle';
		ctx.textAlign = 'center';
		let lastStyle = '';
		sizeBuckets.forEach((b, s) => {
			if (!b.length) return;
			ctx.font = `600 ${s}px ${MONO}`;
			for (const p of b) {
				const glowing = p.mode === M.Seek || p.mode === M.Free;
				const r = glowing ? Math.min(255, p.r + lvl * 40) : p.r;
				const style = p.mode === M.Rest ? p.fg : `rgb(${r | 0},${p.g | 0},${p.b | 0})`;
				if (style !== lastStyle) {
					ctx.fillStyle = style;
					lastStyle = style;
				}
				ctx.globalAlpha = p.a;
				ctx.fillText(p.ch, p.x, p.y);
			}
		});
		ctx.globalAlpha = 1;
	}

	function drawLetters(lvl: number) {
		if (!letters.length) return;
		const rr = rectOf('letter');
		if (!rr) return;
		const top = clipTop();
		ctx.save();
		if (top > 0) {
			ctx.beginPath();
			ctx.rect(0, top, w, h - top);
			ctx.clip();
		}
		ctx.font = letterFont;
		ctx.textBaseline = 'middle';
		ctx.textAlign = 'left';
		const [lr, lg, lb] = letterColor;
		const ink = `rgb(${lr},${lg},${lb})`;
		const breathe = reduced ? 0 : 0.55 + lvl * 1.6;
		const R = 120;
		// active waves
		for (let i = waves.length - 1; i >= 0; i--) if (now - waves[i].t0 > 1.4) waves.splice(i, 1);
		let lastStyle = '';
		for (const l of letters) {
			const tx = rr.left + l.tx;
			const ty = rr.top + l.ty;
			if (!l.done) {
				if (now < l.t0) continue;
				if (!l.launched) {
					l.launched = true;
					const s = letterSources?.();
					if (s) {
						l.sx = s.x;
						l.sy = s.y;
						if (s.color) [l.sr, l.sg, l.sb] = hexRgb(s.color);
					}
					const dx = tx - l.sx;
					const dy = ty - l.sy;
					const k = (Math.random() - 0.5) * 1.1;
					l.cx = (l.sx + tx) / 2 - dy * k;
					l.cy = (l.sy + ty) / 2 + dx * k - 80;
				}
				const u = Math.min(1, (now - l.t0) / l.dur);
				const e = u < 0.75 ? ease(u / 0.75) * 0.96 : 0.96 + 0.04 * easeOutBack((u - 0.75) / 0.25);
				const iu = 1 - Math.min(1, e);
				const ee = Math.min(1, e);
				// a little drift so they float rather than fly
				const wob = (1 - u) * Math.sin(now * 3 + l.i) * 14;
				const x = iu * iu * l.sx + 2 * iu * ee * l.cx + ee * ee * tx + wob;
				const y = iu * iu * l.sy + 2 * iu * ee * l.cy + ee * ee * ty + (e > 1 ? (e - 1) * -30 : 0);
				const c = smooth(0.5, 0.95, u);
				const style = `rgb(${(l.sr + (lr - l.sr) * c) | 0},${(l.sg + (lg - l.sg) * c) | 0},${(l.sb + (lb - l.sb) * c) | 0})`;
				if (u < 0.7 && now > l.scrT) {
					l.scr = SCRAMBLE[(Math.random() * SCRAMBLE.length) | 0];
					l.scrT = now + 0.07;
				}
				ctx.globalAlpha = Math.min(1, u * 3);
				ctx.fillStyle = style;
				lastStyle = style;
				ctx.fillText(u < 0.7 ? l.scr : l.ch, x, y);
				if (u >= 1) {
					l.done = true;
					onLand?.(l.i, l.ch);
				}
				continue;
			}
			let x = tx;
			let y = ty + Math.sin(now * 1.7 + l.i * 0.42) * breathe;
			let tint = 0;
			if (pointer.on && !reduced) {
				const dx = x - pointer.x;
				const dy = y - pointer.y;
				const d = Math.hypot(dx, dy);
				if (d < R && d > 0.01) {
					const f = (1 - d / R) * (1 - d / R);
					x += (dx / d) * f * 9;
					y += (dy / d) * f * 9;
					tint = f;
				}
			}
			for (const wv of waves) {
				const age = now - wv.t0;
				const rad = age * 650;
				const d = Math.hypot(x - wv.x, y - wv.y);
				const band = Math.abs(d - rad);
				if (band < 46) {
					const f = (1 - band / 46) * (1 - age / 1.4);
					y -= f * 7;
					tint = Math.max(tint, f * 0.8);
				}
			}
			let style = ink;
			if (tint > 0.02) {
				style = `rgb(${(lr + (255 - lr) * tint) | 0},${(lg + (91 - lg) * tint) | 0},${(lb + (46 - lb) * tint) | 0})`;
			}
			if (style !== lastStyle) {
				ctx.fillStyle = style;
				lastStyle = style;
			}
			ctx.globalAlpha = 1;
			ctx.fillText(l.ch, x, y);
		}
		ctx.restore();
		ctx.globalAlpha = 1;
	}

	function drawPetals(dt: number) {
		if (!petals.length) return;
		ctx.textBaseline = 'middle';
		ctx.textAlign = 'center';
		let alive = 0;
		for (const p of petals) {
			if (now < p.t) {
				petals[alive++] = p;
				continue;
			}
			p.vx += Math.sin(now * 1.3 + p.rot) * 30 * dt;
			p.x += p.vx * dt;
			p.y += p.vy * dt;
			p.rot += p.vr * dt;
			if (p.y > h + 40) {
				if (!p.loop) continue;
				p.x = Math.random() * w;
				p.y = -20 - Math.random() * 40;
				p.vx = (Math.random() - 0.5) * 40;
			}
			ctx.setTransform(dpr * Math.cos(p.rot), dpr * Math.sin(p.rot), -dpr * Math.sin(p.rot), dpr * Math.cos(p.rot), p.x * dpr, p.y * dpr);
			ctx.font = `${Math.round(p.size)}px ${MONO}`;
			ctx.fillStyle = p.color;
			ctx.globalAlpha = 0.9;
			ctx.fillText(p.ch, 0, 0);
			petals[alive++] = p;
		}
		petals.length = alive;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.globalAlpha = 1;
	}

	function onResize() {
		resize();
	}
	if (!manual) window.addEventListener('resize', onResize);
	resize();

	return {
		step,
		setAnchor(name: string, fn: AnchorFn) {
			anchors.set(name, fn);
		},
		envelope,
		hoverSeal,
		clearEnvelope,
		setClipTop(fn: () => number) {
			clipTop = fn;
		},
		crack,
		burst,
		assemble,
		fromCells,
		setAttractor,
		fadeAll,
		finish,
		letter,
		relayoutLetter,
		clearLetter,
		rain,
		ripple,
		setPointer,
		sealPoint,
		hasEnvelope: () => ps.some((p) => p.anchor === 'env' && p.mode === M.Rest),
		wake,
		destroy() {
			destroyed = true;
			if (raf) cancelAnimationFrame(raf);
			window.removeEventListener('resize', onResize);
			assembleResolve?.();
			letterResolve?.();
		},
	};
}

const PAL: [number, number, number][] = [
	[255, 91, 46],
	[215, 255, 61],
	[241, 233, 220],
	[255, 138, 212],
];
