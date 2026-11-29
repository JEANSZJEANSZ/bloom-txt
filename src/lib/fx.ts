/** Canvas motion for the landing field, the night sky, and bloom charms. */

export function lerp(a: number, b: number, t: number): number {
	return a + (b - a) * t;
}

export function clamp(n: number, a: number, b: number): number {
	return Math.max(a, Math.min(b, n));
}

export function easeOutCubic(t: number): number {
	const x = clamp(t, 0, 1);
	return 1 - (1 - x) ** 3;
}

export function easeOutExpo(t: number): number {
	const x = clamp(t, 0, 1);
	return x >= 1 ? 1 : 1 - 2 ** (-10 * x);
}

export function easeInOut(t: number): number {
	const x = clamp(t, 0, 1);
	return x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2;
}

export function resizeCanvas(
	canvas: HTMLCanvasElement,
	maxDpr = 2,
): { w: number; h: number; dpr: number; cssW: number; cssH: number } {
	const dpr = Math.min(maxDpr, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
	const r = canvas.getBoundingClientRect();
	const cssW = Math.max(1, r.width);
	const cssH = Math.max(1, r.height);
	const w = Math.max(1, Math.round(cssW * dpr));
	const h = Math.max(1, Math.round(cssH * dpr));
	if (canvas.width !== w || canvas.height !== h) {
		canvas.width = w;
		canvas.height = h;
	}
	return { w, h, dpr, cssW, cssH };
}

function rand(a: number, b: number): number {
	return a + Math.random() * (b - a);
}

function pick<T>(xs: T[]): T {
	return xs[Math.floor(Math.random() * xs.length)]!;
}

export type SkyHandle = {
	/** Draw one frame. Cheap: one blit of the static star layer plus a few sprites. */
	draw: (now: number, parallax: { x: number; y: number }) => void;
	resize: () => void;
	destroy: () => void;
};

type Twinkle = { x: number; y: number; r: number; a: number; tw: number; ph: number };
type Fly = { x: number; y: number; vx: number; vy: number; phase: number };
type Petal = { x: number; y: number; vx: number; vy: number; ch: string; size: number; color: string; z: number; ph: number };

/** Backing-store cap for ambient canvases: soft dots do not need retina pixels. */
export const SKY_MAX_DPR = 1.25;

/**
 * Calm night sky on one canvas. Most stars are painted once into an offscreen
 * layer; per frame we blit that layer and draw a handful of twinkles, a few
 * pre-rendered firefly glows and a few drifting petal glyphs. No shadowBlur,
 * no filters, no per-frame gradients.
 */
export function createSky(
	canvas: HTMLCanvasElement,
	opts: { reduced?: boolean; fireflies?: boolean; petals?: boolean },
): SkyHandle {
	let dim = resizeCanvas(canvas, SKY_MAX_DPR);
	const reduced = Boolean(opts.reduced);
	let layer: HTMLCanvasElement | null = null;
	let glow: HTMLCanvasElement | null = null;
	let twinkles: Twinkle[] = [];
	let flies: Fly[] = [];
	let petals: Petal[] = [];
	let last = 0;

	function makeGlow(color: string): HTMLCanvasElement {
		const c = document.createElement('canvas');
		c.width = c.height = 24;
		const g = c.getContext('2d')!;
		const grad = g.createRadialGradient(12, 12, 0, 12, 12, 12);
		grad.addColorStop(0, color);
		grad.addColorStop(0.25, 'rgba(255, 233, 168, 0.55)');
		grad.addColorStop(1, 'rgba(255, 233, 168, 0)');
		g.fillStyle = grad;
		g.fillRect(0, 0, 24, 24);
		return c;
	}

	function layout() {
		dim = resizeCanvas(canvas, SKY_MAX_DPR);
		const { cssW, cssH, dpr } = dim;
		const mobile = cssW < 700;
		// Static stars, baked once per size.
		layer = document.createElement('canvas');
		layer.width = Math.max(1, Math.round(cssW * dpr));
		layer.height = Math.max(1, Math.round(cssH * dpr));
		const lc = layer.getContext('2d');
		if (lc) {
			lc.setTransform(dpr, 0, 0, dpr, 0, 0);
			const n = mobile ? 45 : 80;
			for (let i = 0; i < n; i++) {
				lc.fillStyle = `rgba(247, 239, 230, ${rand(0.18, 0.7).toFixed(2)})`;
				lc.beginPath();
				lc.arc(rand(0, cssW), rand(0, cssH * 0.92), rand(0.35, 1.2), 0, Math.PI * 2);
				lc.fill();
			}
		}
		twinkles = reduced
			? []
			: Array.from({ length: mobile ? 6 : 10 }, () => ({
					x: rand(0, cssW),
					y: rand(0, cssH * 0.7),
					r: rand(0.8, 1.5),
					a: rand(0.5, 0.9),
					tw: rand(0.6, 1.4),
					ph: rand(0, Math.PI * 2),
				}));
		flies = [];
		petals = [];
		if (opts.fireflies && !reduced) {
			glow = glow ?? makeGlow('rgba(255, 245, 210, 1)');
			const n = mobile ? 4 : 7;
			for (let i = 0; i < n; i++)
				flies.push({ x: rand(0, cssW), y: rand(cssH * 0.35, cssH * 0.92), vx: rand(-6, 6), vy: rand(-4, 4), phase: rand(0, Math.PI * 2) });
		}
		if (opts.petals && !reduced) {
			const n = mobile ? 4 : 7;
			for (let i = 0; i < n; i++)
				petals.push({
					x: rand(0, cssW),
					y: rand(0, cssH),
					vx: rand(-5, 5),
					vy: rand(5, 11),
					ch: pick(['*', '+', '❀', '·', "'"]),
					size: rand(11, 16),
					color: pick(['#ffd0e0', '#f7efe6', '#e8c988', '#e6b3ff']),
					z: rand(0.4, 1),
					ph: rand(0, Math.PI * 2),
				});
		}
		last = 0;
	}

	layout();

	function draw(now: number, parallax: { x: number; y: number }) {
		const { dpr, cssW, cssH } = dim;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 30;
		last = now;
		const px = parallax.x;
		const py = parallax.y;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		if (layer) ctx.drawImage(layer, Math.round(px * 6 * dpr), Math.round(py * 4 * dpr));
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.fillStyle = '#f7efe6';
		for (const s of twinkles) {
			ctx.globalAlpha = s.a * (0.35 + 0.65 * (0.5 + 0.5 * Math.sin((now / 1000) * s.tw + s.ph)));
			ctx.fillRect(s.x - s.r, s.y - s.r, s.r * 2, s.r * 2);
		}
		if (glow) {
			for (const f of flies) {
				f.x += f.vx * dt;
				f.y += f.vy * dt + Math.cos(now / 1400 + f.phase) * 4 * dt;
				if (f.x < -12) f.x = cssW + 12;
				if (f.x > cssW + 12) f.x = -12;
				if (f.y < cssH * 0.25) f.vy = Math.abs(f.vy);
				if (f.y > cssH) f.vy = -Math.abs(f.vy);
				ctx.globalAlpha = 0.25 + 0.6 * (0.5 + 0.5 * Math.sin(now / 900 + f.phase));
				ctx.drawImage(glow, f.x + px * 12 - 12, f.y + py * 9 - 12);
			}
		}
		if (petals.length) {
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';
			let font = '';
			for (const p of petals) {
				p.x += (p.vx + Math.sin(now / 1600 + p.ph) * 6) * dt;
				p.y += p.vy * dt;
				if (p.y > cssH + 20) {
					p.y = -20;
					p.x = rand(0, cssW);
				}
				const f = `${p.size | 0}px "IBM Plex Mono", ui-monospace, monospace`;
				if (f !== font) ctx.font = font = f;
				ctx.globalAlpha = 0.2 + 0.2 * p.z;
				ctx.fillStyle = p.color;
				ctx.fillText(p.ch, p.x + px * 16 * p.z, p.y + py * 10 * p.z);
			}
		}
		ctx.globalAlpha = 1;
	}

	return {
		draw,
		resize: layout,
		destroy() {
			layer = null;
			twinkles = [];
			flies = [];
			petals = [];
		},
	};
}

export type CharmHandle = {
	draw: (now: number) => void;
	resize: () => void;
	restart: () => void;
	destroy: () => void;
};

type Charm = {
	born: number;
	life: number;
	cx: number;
	turns: number;
	r0: number;
	phase: number;
	ch: string;
	color: string;
	size: number;
};

export function createCharms(canvas: HTMLCanvasElement, opts: { reduced?: boolean }): CharmHandle {
	let dim = resizeCanvas(canvas, 1.5);
	let charms: Charm[] = [];
	let origin = performance.now();
	const reduced = Boolean(opts.reduced);

	function spawn(now: number, burst = false) {
		const { cssW, cssH } = dim;
		const n = burst ? (cssW < 700 ? 28 : 48) : 1;
		for (let i = 0; i < n; i++) {
			charms.push({
				born: now + i * 20,
				life: rand(1800, 3200),
				cx: cssW * 0.5 + rand(-cssW * 0.08, cssW * 0.08),
				turns: rand(1.2, 2.6),
				r0: rand(cssW * 0.04, cssW * 0.16),
				phase: rand(0, Math.PI * 2),
				ch: pick(['*', '+', '.', '·', '✦', "'", 'o']),
				color: pick(['#ffe9a8', '#ffd0e6', '#e8f4ff', '#f7efe6', '#c9f5d4']),
				size: rand(9, 16),
			});
		}
	}

	function resize() {
		dim = resizeCanvas(canvas, 1.5);
	}

	function restart() {
		charms = [];
		origin = performance.now();
		if (!reduced) spawn(origin, true);
	}

	restart();

	function draw(now: number) {
		const { dpr, cssW, cssH } = dim;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, cssW, cssH);
		if (reduced) return;
		const elapsed = now - origin;
		if (elapsed < 4200 && Math.random() < 0.35) spawn(now, false);
		if (elapsed < 5200 && charms.length < 80 && Math.random() < 0.2) spawn(now, false);
		const baseY = cssH * 0.82;
		const topY = cssH * 0.18;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		const live: Charm[] = [];
		for (const c of charms) {
			const t = (now - c.born) / c.life;
			if (t < 0) {
				live.push(c);
				continue;
			}
			if (t > 1) continue;
			const rise = easeOutCubic(t);
			const y = lerp(baseY, topY, rise);
			const rad = c.r0 * (1 - rise * 0.55) * (0.7 + 0.3 * Math.sin(t * Math.PI));
			const ang = c.phase + t * c.turns * Math.PI * 2;
			const x = c.cx + Math.cos(ang) * rad;
			ctx.save();
			ctx.translate(x, y);
			ctx.globalAlpha = Math.sin(t * Math.PI) * 0.9;
			ctx.fillStyle = c.color;
			ctx.font = `${c.size}px "IBM Plex Mono", ui-monospace, monospace`;
			ctx.fillText(c.ch, 0, 0);
			ctx.restore();
			live.push(c);
		}
		charms = live;
	}

	return {
		draw,
		resize,
		restart,
		destroy() {
			charms = [];
		},
	};
}
