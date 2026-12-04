/**
 * The living backdrop of the gift page: sparse glyph "pollen" on three depth
 * layers. It drifts, parallaxes with the pointer and scroll, blooms into
 * flower glyphs around the cursor, flips in rings where you tap, and
 * breathes with the song. A few hundred fillText calls per frame.
 */
const DUST = '·.:\'`,';
const BLOOM = '✿❀*✾+❁';

type G = { x: number; y: number; z: number; ch: string; seed: number; heat: number };

export type FieldHandle = ReturnType<typeof createField>;

export function createField(
	canvas: HTMLCanvasElement,
	opts: {
		reduced?: boolean;
		level?: () => number;
		accent?: string;
		/** Live glyph colours (page theme): dim glyphs, hot glyphs. */
		colors?: () => { ink: string; hot: string; hot2: string } | null;
		/** Offscreen use (video export): fixed size and scroll, the caller drives `step(dt)`. */
		manual?: { w: number; h: number; dpr: number; scrollY: () => number };
	} = {},
) {
	const manual = opts.manual ?? null;
	const ctx = canvas.getContext('2d')!;
	const reduced = !!opts.reduced;
	let w = 0;
	let h = 0;
	let dpr = 1;
	let gs: G[] = [];
	let raf = 0;
	let last = 0;
	let t = 0;
	let px = -9999;
	let py = -9999;
	let pOn = false;
	let ppx = 0;
	let ppy = 0;
	let running = true;
	let intensity = 0.55;
	let targetIntensity = 0.55;
	const rings: { x: number; y: number; t0: number }[] = [];

	function seed() {
		const n = Math.round(Math.min(420, Math.max(110, (w * h) / 7000)));
		gs = [];
		for (let i = 0; i < n; i++) {
			const z = Math.random() < 0.5 ? 0.35 : Math.random() < 0.6 ? 0.65 : 1;
			gs.push({ x: Math.random() * w, y: Math.random() * h, z, ch: DUST[(Math.random() * DUST.length) | 0], seed: Math.random() * 100, heat: 0 });
		}
		// group by depth so the font changes only a few times per frame
		gs.sort((a, b) => a.z - b.z);
	}

	function resize() {
		w = manual ? manual.w : window.innerWidth;
		h = manual ? manual.h : window.innerHeight;
		dpr = manual ? manual.dpr : Math.min(1.5, window.devicePixelRatio || 1);
		canvas.width = Math.round(w * dpr);
		canvas.height = Math.round(h * dpr);
		if (!manual) {
			canvas.style.width = `${w}px`;
			canvas.style.height = `${h}px`;
		}
		seed();
		if (reduced) draw(0);
	}

	function draw(dt: number) {
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, w, h);
		intensity += (targetIntensity - intensity) * Math.min(1, dt * 2);
		const lvl = opts.level?.() ?? 0;
		const sy = manual ? manual.scrollY() : window.scrollY || 0;
		// eased pointer for parallax
		const cx = pOn ? px : w / 2;
		const cy = pOn ? py : h / 2;
		ppx += (cx - ppx) * Math.min(1, dt * 3);
		ppy += (cy - ppy) * Math.min(1, dt * 3);
		const offX = (ppx - w / 2) / w;
		const offY = (ppy - h / 2) / h;
		for (let i = rings.length - 1; i >= 0; i--) if (t - rings[i].t0 > 1.6) rings.splice(i, 1);
		ctx.textBaseline = 'middle';
		ctx.textAlign = 'center';
		let font = '';
		for (const g of gs) {
			if (!reduced) {
				g.y -= (6 + g.z * 10) * dt;
				g.x += Math.sin(t * 0.3 + g.seed) * 4 * g.z * dt;
			}
			let x = g.x - offX * 36 * g.z;
			let y = g.y - offY * 26 * g.z - sy * 0.12 * g.z;
			y = ((y % (h + 40)) + (h + 40)) % (h + 40) - 20;
			x = ((x % (w + 40)) + (w + 40)) % (w + 40) - 20;
			let heat = 0;
			if (pOn && !reduced) {
				const d = Math.hypot(x - px, y - py);
				if (d < 170) heat = (1 - d / 170) ** 1.5;
				if (d < 170 && d > 1) {
					const f = (1 - d / 170) * 16 * g.z;
					x += ((x - px) / d) * f;
					y += ((y - py) / d) * f;
				}
			}
			for (const r of rings) {
				const age = t - r.t0;
				const d = Math.hypot(x - r.x, y - r.y);
				const band = Math.abs(d - age * 520);
				if (band < 40) heat = Math.max(heat, (1 - band / 40) * (1 - age / 1.6));
			}
			g.heat += (heat - g.heat) * Math.min(1, dt * 8);
			const hot = g.heat > 0.12;
			const size = Math.round((9 + g.z * 7) * (1 + g.heat * 0.6));
			const f = `${size}px "IBM Plex Mono", monospace`;
			if (f !== font) {
				ctx.font = f;
				font = f;
			}
			const tw = 0.5 + 0.5 * Math.sin(t * (0.8 + g.z) + g.seed * 3);
			const base = (0.05 + 0.13 * g.z * tw) * intensity * (1 + lvl * 1.4);
			const pal = opts.colors?.() ?? null;
			if (hot) {
				ctx.globalAlpha = Math.min(1, base + g.heat * 0.85);
				ctx.fillStyle = g.seed % 2 > 1 ? (pal?.hot2 ?? '#d7ff3d') : (pal?.hot ?? opts.accent ?? '#ff5b2e');
				ctx.fillText(BLOOM[(g.seed | 0) % BLOOM.length], x, y);
			} else {
				ctx.globalAlpha = pal ? Math.min(1, base * 1.6) : base;
				ctx.fillStyle = pal?.ink ?? '#f1e9dc';
				ctx.fillText(g.ch, x, y);
			}
		}
		ctx.globalAlpha = 1;
	}

	function frame(ts: number) {
		raf = 0;
		if (!running) return;
		const dt = last ? Math.min(0.05, (ts - last) / 1000) : 1 / 60;
		last = ts;
		t += dt;
		draw(dt);
		raf = requestAnimationFrame(frame);
	}

	function start() {
		running = true;
		if (!raf && !reduced && !manual) {
			last = 0;
			raf = requestAnimationFrame(frame);
		}
	}
	function stop() {
		running = false;
		if (raf) cancelAnimationFrame(raf);
		raf = 0;
	}

	const onResize = () => resize();
	if (!manual) window.addEventListener('resize', onResize);
	resize();
	start();

	return {
		/** One fixed time step (manual mode). */
		step(dt: number) {
			t += dt;
			draw(dt);
		},
		pointer(x: number, y: number, on: boolean) {
			px = x;
			py = y;
			pOn = on;
		},
		ring(x: number, y: number) {
			rings.push({ x, y, t0: t });
			if (rings.length > 5) rings.shift();
		},
		/** 0 = barely there, 1 = vivid. */
		setIntensity(v: number) {
			targetIntensity = v;
			if (reduced) {
				intensity = v;
				draw(0);
			}
		},
		start,
		stop,
		destroy() {
			stop();
			window.removeEventListener('resize', onResize);
		},
	};
}
