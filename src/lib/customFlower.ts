/**
 * Hand-drawn flowers: a freehand sketch (one petal mirrored radially, or a
 * freeform outline) becomes a 3D point mesh for the shaded renderer and a
 * sprite for the retro renderer. Sketches travel in the gift link as a short,
 * quantised polyline string.
 */
import { disc, OPEN_KEYS, SLOT_CENTER, SLOT_COUNT, SLOT_PETAL, SLOT_THROAT, SLOT_TIP, type FlowerMesh } from './flora3d';
import { COLOR_ORDER, PETAL } from './palette';
import { hashString } from './rng';
import type { ColorId, ColorRole } from './types';

/** Pad coordinates are integers 0..PAD_MAX on both axes; the flower centre is the pad centre. */
export const PAD_MAX = 63;
export const MAX_CUSTOM_POINTS = 200;
export const MAX_CUSTOM_FLOWERS = 3;
export const MAX_STROKES = 12;
export const SYM_MIN = 3;
export const SYM_MAX = 12;

export type CustomFlower = {
	/** 0 = freeform outline, 3–12 = one petal mirrored around the centre. */
	sym: number;
	/** Petal and centre colours, 6-digit hex without '#'. */
	petal: string;
	center: string;
	/** Strokes as flat [x0, y0, x1, y1, …] integer pad coordinates. */
	strokes: number[][];
};

/** Base flower used for layout tables (size, packing, bloom timing) and retro frame count. */
export const CUSTOM_BASE = 'daisy' as const;

const ALPHA = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_';
const HEX = /^[0-9a-f]{6}$/;

export function isHex6(v: unknown): v is string {
	return typeof v === 'string' && HEX.test(v);
}

/* ------------------------------------------------------------ simplify */

type Pt = [number, number];

function rdp(pts: Pt[], eps: number): Pt[] {
	if (pts.length < 3) return pts.slice();
	const keep = new Uint8Array(pts.length);
	keep[0] = keep[pts.length - 1] = 1;
	const stack: [number, number][] = [[0, pts.length - 1]];
	while (stack.length) {
		const [a, b] = stack.pop()!;
		const [ax, ay] = pts[a];
		const [bx, by] = pts[b];
		const dx = bx - ax;
		const dy = by - ay;
		const L = Math.hypot(dx, dy);
		let best = -1;
		let bi = -1;
		for (let i = a + 1; i < b; i++) {
			// Closed loops start and end on the same point: fall back to plain distance.
			const d =
				L < 1e-6
					? Math.hypot(pts[i][0] - ax, pts[i][1] - ay)
					: Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / L;
			if (d > best) {
				best = d;
				bi = i;
			}
		}
		if (best > eps && bi > 0) {
			keep[bi] = 1;
			stack.push([a, bi], [bi, b]);
		}
	}
	return pts.filter((_, i) => keep[i]);
}

/**
 * Turn raw pointer strokes (pad units, floats) into compact integer strokes:
 * quantised to the pad grid, deduplicated, and simplified until the whole
 * sketch fits in `maxPoints`.
 */
export function compactStrokes(raw: Pt[][], maxPoints = MAX_CUSTOM_POINTS): number[][] {
	const q = (v: number) => Math.max(0, Math.min(PAD_MAX, Math.round(v)));
	let strokes = raw
		.slice(-MAX_STROKES)
		.map((s) => {
			const out: Pt[] = [];
			for (const [x, y] of s) {
				const p: Pt = [q(x), q(y)];
				const last = out[out.length - 1];
				if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
			}
			return out;
		})
		.filter((s) => s.length >= 1);
	let eps = 0.6;
	let total = Infinity;
	let simplified = strokes;
	for (let iter = 0; iter < 40; iter++) {
		simplified = strokes.map((s) => rdp(s, eps));
		total = simplified.reduce((n, s) => n + s.length, 0);
		if (total <= maxPoints) break;
		eps *= 1.35;
	}
	// Still too many (lots of tiny strokes): drop the oldest strokes.
	while (total > maxPoints && simplified.length > 1) {
		total -= simplified[0].length;
		simplified = simplified.slice(1);
	}
	strokes = simplified;
	return strokes.map((s) => s.flatMap(([x, y]) => [x, y]).slice(0, maxPoints * 2));
}

/* --------------------------------------------------------------- codec */

/** Compact tuple for the share payload: [sym, petal, center, strokes]. */
export type CustomTuple = [number, string, string, string];

export function encodeCustom(c: CustomFlower): CustomTuple {
	const s = c.strokes
		.map((st) => {
			let out = '';
			for (let i = 0; i + 1 < st.length; i += 2) out += ALPHA[st[i] & 63] + ALPHA[st[i + 1] & 63];
			return out;
		})
		.filter(Boolean)
		.join('.');
	return [c.sym, c.petal, c.center, s];
}

export function decodeCustom(t: unknown): CustomFlower | null {
	if (!Array.isArray(t) || t.length < 4) return null;
	const [sym, petal, center, s] = t as unknown[];
	if (typeof sym !== 'number' || !isHex6(petal) || !isHex6(center) || typeof s !== 'string') return null;
	const symOk = sym === 0 ? 0 : Math.round(sym);
	if (symOk !== 0 && (symOk < SYM_MIN || symOk > SYM_MAX)) return null;
	const strokes: number[][] = [];
	let total = 0;
	for (const part of s.split('.').slice(0, MAX_STROKES)) {
		const st: number[] = [];
		for (let i = 0; i + 1 < part.length; i += 2) {
			const x = ALPHA.indexOf(part[i]);
			const y = ALPHA.indexOf(part[i + 1]);
			if (x < 0 || y < 0) return null;
			if (total >= MAX_CUSTOM_POINTS) break;
			st.push(x, y);
			total++;
		}
		if (st.length) strokes.push(st);
	}
	if (!strokes.length) return null;
	return { sym: symOk, petal, center, strokes };
}

export function customKey(c: CustomFlower): string {
	return encodeCustom(c).join('|');
}

export function customsEqual(a: CustomFlower | undefined, b: CustomFlower | undefined): boolean {
	if (!a || !b) return a === b;
	return customKey(a) === customKey(b);
}

/* ---------------------------------------------------------------- mask */

export const MASK_N = 96;

export type CustomMask = {
	n: number;
	/** 1 = petal, row-major, y down. */
	m: Uint8Array;
	/** Outer radius of the sketch in normalised pad units (0..√2). */
	rmax: number;
	/** Angle of the first petal's axis (sym mode), radians, atan2(x, -y). */
	axis: number;
};

/** Pad integer → normalised [-1, 1]. */
function norm(v: number): number {
	return (v / PAD_MAX) * 2 - 1;
}

function rotated(c: CustomFlower): Pt[][] {
	const base: Pt[][] = c.strokes.map((st) => {
		const out: Pt[] = [];
		for (let i = 0; i + 1 < st.length; i += 2) out.push([norm(st[i]), norm(st[i + 1])]);
		return out;
	});
	if (!c.sym) return base;
	const all: Pt[][] = [];
	for (let k = 0; k < c.sym; k++) {
		const a = (k / c.sym) * Math.PI * 2;
		const ca = Math.cos(a);
		const sa = Math.sin(a);
		for (const s of base) all.push(s.map(([x, y]) => [x * ca - y * sa, x * sa + y * ca] as Pt));
	}
	return all;
}

/** Ghost replicas of the sketch for the drawing pad guides (normalised coords). */
export function symmetryStrokes(c: CustomFlower): Pt[][] {
	return rotated(c);
}

const maskCache = new Map<string, CustomMask>();

/** Rasterise: each stroke is filled as a closed shape and also inked with a brush. */
export function customMask(c: CustomFlower): CustomMask {
	const key = customKey(c);
	const hit = maskCache.get(key);
	if (hit) return hit;
	const N = MASK_N;
	const m = new Uint8Array(N * N);
	const toCell = (v: number) => ((v + 1) / 2) * N;
	const shapes = rotated(c);
	// Even-odd scanline fill per shape, OR-ed together.
	for (const s of shapes) {
		if (s.length >= 3) {
			for (let row = 0; row < N; row++) {
				const y = row + 0.5;
				const xs: number[] = [];
				for (let i = 0; i < s.length; i++) {
					const a = s[i];
					const b = s[(i + 1) % s.length];
					const ay = toCell(a[1]);
					const by = toCell(b[1]);
					if ((ay <= y && by > y) || (by <= y && ay > y)) {
						const t = (y - ay) / (by - ay);
						xs.push(toCell(a[0]) + t * (toCell(b[0]) - toCell(a[0])));
					}
				}
				xs.sort((p, q) => p - q);
				for (let i = 0; i + 1 < xs.length; i += 2) {
					const x0 = Math.max(0, Math.ceil(xs[i] - 0.5));
					const x1 = Math.min(N - 1, Math.floor(xs[i + 1] - 0.5));
					for (let x = x0; x <= x1; x++) m[row * N + x] = 1;
				}
			}
		}
		// Brush along the stroke, so lines and squiggles count too.
		const R = 2.2;
		for (let i = 0; i < s.length; i++) {
			const a = s[i];
			const b = s[Math.min(s.length - 1, i + 1)];
			const steps = Math.max(1, Math.ceil(Math.hypot(toCell(b[0]) - toCell(a[0]), toCell(b[1]) - toCell(a[1]))));
			for (let k = 0; k <= steps; k++) {
				const cx = toCell(a[0] + ((b[0] - a[0]) * k) / steps);
				const cy = toCell(a[1] + ((b[1] - a[1]) * k) / steps);
				for (let yy = Math.floor(cy - R); yy <= Math.ceil(cy + R); yy++) {
					if (yy < 0 || yy >= N) continue;
					for (let xx = Math.floor(cx - R); xx <= Math.ceil(cx + R); xx++) {
						if (xx < 0 || xx >= N) continue;
						if ((xx + 0.5 - cx) ** 2 + (yy + 0.5 - cy) ** 2 <= R * R) m[yy * N + xx] = 1;
					}
				}
			}
		}
	}
	let rmax = 0;
	for (let row = 0; row < N; row++) {
		for (let x = 0; x < N; x++) {
			if (!m[row * N + x]) continue;
			const r = Math.hypot(((x + 0.5) / N) * 2 - 1, ((row + 0.5) / N) * 2 - 1);
			if (r > rmax) rmax = r;
		}
	}
	// Petal axis: direction of the first sketch's centroid.
	let sx = 0;
	let sy = 0;
	let k = 0;
	for (const st of c.strokes) {
		for (let i = 0; i + 1 < st.length; i += 2) {
			sx += norm(st[i]);
			sy += norm(st[i + 1]);
			k++;
		}
	}
	const axis = k ? Math.atan2(sx / k, -sy / k) : 0;
	const out: CustomMask = { n: N, m, rmax: Math.max(0.25, rmax), axis };
	if (maskCache.size > 24) maskCache.clear();
	maskCache.set(key, out);
	return out;
}

function maskAt(mk: CustomMask, nx: number, ny: number): number {
	const N = mk.n;
	const x = Math.floor(((nx + 1) / 2) * N);
	const y = Math.floor(((ny + 1) / 2) * N);
	if (x < 0 || y < 0 || x >= N || y >= N) return 0;
	return mk.m[y * N + x];
}

/* ---------------------------------------------------------------- mesh */

/** Local radius of an open hand-drawn head (comparable to a daisy). */
const LOCAL_R = 0.27;
/** Centre-disc radius as a fraction of the sketch radius. */
export const CENTER_FRAC = 0.15;
const meshCache = new Map<string, FlowerMesh>();

function smooth(e0: number, e1: number, x: number): number {
	const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
	return t * t * (3 - 2 * t);
}

/**
 * Build a bloomable point mesh. The sketch is read in polar form around the
 * centre: distance from the centre runs along each petal, which is swept up
 * from a closed bud (upright) to an open cup with a slight recurve, cupped
 * across each petal in symmetric mode, with a domed seed disc in the middle.
 */
export function customMesh(c: CustomFlower, sp: number): FlowerMesh {
	const key = `${customKey(c)}|${sp}`;
	const hit = meshCache.get(key);
	if (hit) return hit;
	const mk = customMask(c);
	const R = mk.rmax;
	const rc = CENTER_FRAC;
	// Pad-space sampling step for roughly `sp` spacing on the open flower.
	let step = (sp * R) / LOCAL_R;
	type S = { r: number; th: number; edge: number; dn: number };
	let samples: S[] = [];
	for (let attempt = 0; attempt < 6; attempt++) {
		samples = [];
		for (let y = -R; y <= R; y += step) {
			for (let x = -R; x <= R; x += step) {
				if (!maskAt(mk, x, y)) continue;
				const rad = Math.hypot(x, y);
				const r = rad / R;
				if (r < rc * 0.92 || r > 1) continue;
				const th = Math.atan2(x, -y);
				const e = step * 1.1;
				const edge =
					maskAt(mk, x + e, y) && maskAt(mk, x - e, y) && maskAt(mk, x, y + e) && maskAt(mk, x, y - e) ? 0 : 1;
				let dn = 0;
				if (c.sym) {
					const seg = (Math.PI * 2) / c.sym;
					let d = (th - mk.axis) % seg;
					if (d < -seg / 2) d += seg;
					if (d > seg / 2) d -= seg;
					dn = d / (seg / 2);
				}
				samples.push({ r, th, edge, dn });
			}
		}
		if (samples.length <= 5000) break;
		step *= 1.25;
	}
	const pos: Float32Array[] = [];
	const nor: Float32Array[] = [];
	const discP: number[][] = [];
	const discN: number[][] = [];
	const discS: number[] = [];
	const discT: number[] = [];
	const BINS = 64;
	const count0 = samples.length;
	for (let k = 0; k < OPEN_KEYS; k++) {
		const o = k / (OPEN_KEYS - 1);
		const L = LOCAL_R * (0.62 + 0.38 * o);
		const th0 = 0.12 + 1.16 * o;
		const bend = 0.5 * o - 0.55 * (1 - o);
		const cr = new Float32Array(BINS + 1);
		const cy = new Float32Array(BINS + 1);
		const ang = new Float32Array(BINS + 1);
		cr[0] = rc * LOCAL_R * 0.92;
		cy[0] = 0.004;
		ang[0] = th0;
		for (let b = 1; b <= BINS; b++) {
			const u0 = (b - 0.5) / BINS;
			const thm = th0 + bend * u0 * u0;
			const ds = L / BINS;
			cr[b] = cr[b - 1] + Math.sin(thm) * ds;
			cy[b] = cy[b - 1] + Math.cos(thm) * ds;
			ang[b] = th0 + bend * (b / BINS) ** 2;
		}
		const P = new Float32Array((count0 + 0) * 3);
		const Nn = new Float32Array((count0 + 0) * 3);
		for (let i = 0; i < count0; i++) {
			const s = samples[i];
			const f = Math.max(0, Math.min(BINS, ((s.r - rc) / (1 - rc)) * BINS));
			const b0 = Math.min(BINS - 1, Math.floor(f));
			const t = f - b0;
			const rr0 = cr[b0] + (cr[b0 + 1] - cr[b0]) * t;
			const yy0 = cy[b0] + (cy[b0 + 1] - cy[b0]) * t;
			const a = ang[b0] + (ang[b0 + 1] - ang[b0]) * t;
			const inR = -Math.cos(a);
			const inY = Math.sin(a);
			let off: number;
			if (c.sym) {
				const half = Math.max(0.02, rr0 * Math.sin(Math.PI / c.sym));
				off = 0.32 * s.dn * s.dn * half * (0.4 + 0.6 * o);
			} else {
				off = 0.014 * Math.sin(s.th * 6 + s.r * 5) * s.r;
			}
			const rr = rr0 + inR * off;
			const yy = yy0 + inY * off;
			const sx = Math.sin(s.th);
			const sz = Math.cos(s.th);
			P[i * 3] = rr * sx;
			P[i * 3 + 1] = yy;
			P[i * 3 + 2] = rr * sz;
			// Face normal of the swept sheet, tilted across the petal by the cup.
			let nx = inR * sx;
			let ny = inY;
			let nz = inR * sz;
			if (c.sym) {
				const tilt = 0.55 * s.dn * (0.4 + 0.6 * o);
				nx += Math.cos(s.th) * tilt;
				nz -= Math.sin(s.th) * tilt;
			}
			const nl = Math.hypot(nx, ny, nz) || 1;
			Nn[i * 3] = nx / nl;
			Nn[i * 3 + 1] = ny / nl;
			Nn[i * 3 + 2] = nz / nl;
		}
		const dp: number[] = [];
		const dnn: number[] = [];
		const ds: number[] = [];
		const dt: number[] = [];
		disc(rc * LOCAL_R, 0.02 + 0.012 * o, 0.006, sp, 'seeds', (x, y, z, nx, ny, nz, slot, tone) => {
			dp.push(x, y, z);
			dnn.push(nx, ny, nz);
			ds.push(slot);
			dt.push(tone ?? 1);
		}, 0, 0, 0.8, 1.05);
		discP.push(dp);
		discN.push(dnn);
		if (k === 0) {
			discS.push(...ds);
			discT.push(...dt);
		}
		const all = new Float32Array(P.length + dp.length);
		all.set(P);
		all.set(dp, P.length);
		const alln = new Float32Array(Nn.length + dnn.length);
		alln.set(Nn);
		alln.set(dnn, Nn.length);
		pos.push(all);
		nor.push(alln);
	}
	const count = count0 + discS.length;
	const slot = new Uint8Array(count);
	const tone = new Float32Array(count);
	for (let i = 0; i < count0; i++) {
		const s = samples[i];
		slot[i] = s.r < rc + 0.1 ? SLOT_THROAT : s.r > 0.86 ? SLOT_TIP : SLOT_PETAL;
		const heart = 1 - 0.32 * (1 - smooth(rc, 0.55, s.r));
		const rib = c.sym ? 1 - 0.16 * Math.exp(-((s.dn / 0.16) ** 2)) : 1;
		const edge = s.edge ? 0.78 : 1;
		tone[i] = heart * rib * edge;
	}
	for (let i = 0; i < discS.length; i++) {
		slot[count0 + i] = discS[i] ?? SLOT_CENTER;
		tone[count0 + i] = discT[i] ?? 1;
	}
	const mesh: FlowerMesh = { count, pos, nor, slot, tone };
	if (meshCache.size > 24) meshCache.clear();
	meshCache.set(key, mesh);
	return mesh;
}

/* -------------------------------------------------------------- colours */

export function hexInt(h: string): number {
	return parseInt(h.replace('#', ''), 16) | 0;
}

export function mixHex(a: string, b: string, t: number): string {
	const pa = hexInt(a);
	const pb = hexInt(b);
	const ch = (s: number) => Math.round(((pa >> s) & 255) + (((pb >> s) & 255) - ((pa >> s) & 255)) * t);
	return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`;
}

/** Slot colours: throat, petal, tip, center, centerHot, filament, anther, sepal, speck. */
export function customColors(c: CustomFlower): string[] {
	const p = `#${c.petal}`;
	const ce = `#${c.center}`;
	const out = [
		mixHex(p, '#140810', 0.32),
		p,
		mixHex(p, '#ffffff', 0.22),
		ce,
		mixHex(ce, '#ffffff', 0.3),
		'#e4efc0',
		'#ffc53d',
		'#3fae55',
		mixHex(p, '#140810', 0.55),
	];
	if (out.length !== SLOT_COUNT) throw new Error('slot palette mismatch');
	return out;
}

export function customRoles(c: CustomFlower): Record<ColorRole, string> {
	const p = `#${c.petal}`;
	const ce = `#${c.center}`;
	return {
		petal: p,
		petalDim: mixHex(p, '#140810', 0.35),
		center: ce,
		centerHot: mixHex(ce, '#ffffff', 0.3),
		stamen: '#ffe14a',
		leaf: '#3ee66b',
		accent: mixHex(p, '#ffffff', 0.4),
	};
}

/** Closest named colour, so older readers still get a sensible petal colour. */
export function nearestColorId(hex: string): ColorId {
	const v = hexInt(hex);
	let best: ColorId = 'pink';
	let bd = Infinity;
	for (const id of COLOR_ORDER) {
		const w = hexInt(PETAL[id].mid);
		const d =
			(((v >> 16) & 255) - ((w >> 16) & 255)) ** 2 +
			(((v >> 8) & 255) - ((w >> 8) & 255)) ** 2 +
			((v & 255) - (w & 255)) ** 2;
		if (d < bd) {
			bd = d;
			best = id;
		}
	}
	return best;
}

/* --------------------------------------------------------------- retro */

/** Sprite frames (bud → bloom) from the sketch silhouette, for the retro look. */
export function customRetroFrames(c: CustomFlower, frames: number): { art: string[] }[] {
	const mk = customMask(c);
	const R = mk.rmax;
	const out: { art: string[] }[] = [];
	for (let f = 0; f < frames; f++) {
		const g = (f + 1) / frames;
		const w = Math.max(3, Math.round(3 + 12 * g)) | 1;
		const h = Math.max(3, Math.round(w * 0.55)) | 1;
		const art: string[] = [];
		for (let row = 0; row < h; row++) {
			let line = '';
			for (let col = 0; col < w; col++) {
				const nx = (((col + 0.5) / w) * 2 - 1) * R;
				const ny = (((row + 0.5) / h) * 2 - 1) * R;
				const r = Math.hypot(nx, ny) / R;
				if (r < CENTER_FRAC * 1.6 && f >= frames - 3) line += r < CENTER_FRAC * 0.8 ? '0' : 'C';
				else if (maskAt(mk, nx, ny)) {
					const e = R * 0.12;
					const edge = !(maskAt(mk, nx + e, ny) && maskAt(mk, nx - e, ny) && maskAt(mk, nx, ny + e) && maskAt(mk, nx, ny - e));
					line += f < 2 ? (edge ? ',' : '%') : edge ? '%' : '@';
				} else line += ' ';
			}
			art.push(line);
		}
		// Trim empty rows so the sprite sits on its stem.
		while (art.length > 1 && !art[art.length - 1].trim()) art.pop();
		while (art.length > 1 && !art[0].trim()) art.shift();
		out.push({ art });
	}
	return out;
}

/** Stable small hash for seeding layout jitter. */
export function customSeed(c: CustomFlower): number {
	return hashString(customKey(c));
}
