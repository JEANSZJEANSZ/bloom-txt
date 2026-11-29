/**
 * Hand-drawn flowers: a freehand sketch (one petal mirrored radially, or a
 * freeform outline) becomes a 3D point mesh for the shaded renderer and a
 * sprite for the retro renderer. Sketches travel in the gift link as a short,
 * quantised polyline string.
 */
import { disc, OPEN_KEYS, SLOT_CENTER, SLOT_COUNT, SLOT_PETAL, SLOT_SEPAL, SLOT_THROAT, SLOT_TIP, type FlowerMesh } from './flora3d';
import { COLOR_ORDER, PETAL } from './palette';
import { hashString } from './rng';
import { hexHsl, hslHex } from './backdrop';
import type { ColorId, ColorRole } from './types';

/** Pad coordinates are integers 0..PAD_MAX on both axes; the flower centre is the pad centre. */
export const PAD_MAX = 63;
export const MAX_CUSTOM_POINTS = 200;
export const MAX_CUSTOM_FLOWERS = 3;
export const MAX_STROKES = 12;
export const MAX_CORE_POINTS = 90;
export const MAX_CORE_STROKES = 8;
/** Distinct colours in one drawn flower. */
export const MAX_INKS = 10;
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
	/** Per-stroke colour (hex); missing = every stroke uses `petal`. */
	ink?: string[];
	/** Hand-drawn centre: strokes in core-pad coordinates (pad centre = flower centre). */
	core?: number[][];
	/** Per-core-stroke colour (hex), aligned with `core`. */
	coreInk?: string[];
	/** How petals are assembled: flat (default), rose, cup (tulip), spike (lavender). */
	form?: FormId;
	/** Rings (flat / rose / cup) or tiers (spike); missing = the form's default. */
	layers?: number;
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
 * sketch fits in `maxPoints`. `keep` (if given) receives the index of the raw
 * stroke each output stroke came from, so per-stroke colours stay aligned.
 */
export function compactStrokes(raw: Pt[][], maxPoints = MAX_CUSTOM_POINTS, keep?: number[], maxStrokes = MAX_STROKES): number[][] {
	const q = (v: number) => Math.max(0, Math.min(PAD_MAX, Math.round(v)));
	const first = Math.max(0, raw.length - maxStrokes);
	let idx: number[] = [];
	let strokes: Pt[][] = [];
	raw.slice(first).forEach((s, j) => {
		const out: Pt[] = [];
		for (const [x, y] of s) {
			const p: Pt = [q(x), q(y)];
			const last = out[out.length - 1];
			if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
		}
		if (out.length >= 1) {
			strokes.push(out);
			idx.push(first + j);
		}
	});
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
		idx = idx.slice(1);
	}
	strokes = simplified;
	if (keep) keep.push(...idx);
	return strokes.map((s) => s.flatMap(([x, y]) => [x, y]).slice(0, maxPoints * 2));
}

/* ---------------------------------------------------------------- forms */

/** How the drawn petal is assembled into a head. */
export type FormId = 'flat' | 'rose' | 'cup' | 'spike';
export const FORMS: FormId[] = ['flat', 'rose', 'cup', 'spike'];
export const FORM_LABEL: Record<FormId, string> = { flat: 'Flat', rose: 'Rose', cup: 'Tulip', spike: 'Lavender' };
/** Default rings (flat / rose / cup) or tiers (spike). */
export const FORM_LAYERS: Record<FormId, number> = { flat: 1, rose: 4, cup: 2, spike: 4 };
export const LAYERS_MIN = 1;
export const LAYERS_MAX = 6;
const FORM_CODE: Record<FormId, string> = { flat: '', rose: 'r', cup: 'c', spike: 's' };

export function formOf(c: CustomFlower): FormId {
	return c.form && FORMS.includes(c.form) ? c.form : 'flat';
}
export function layersOf(c: CustomFlower): number {
	const f = formOf(c);
	const l = c.layers ?? FORM_LAYERS[f];
	return Math.max(LAYERS_MIN, Math.min(LAYERS_MAX, Math.round(l)));
}

/**
 * Canonical form: per-stroke colours dropped when they all match the petal
 * colour, empty cores dropped, default form / layer counts omitted.
 */
export function normalizeCustom(c: CustomFlower): CustomFlower {
	const out: CustomFlower = { sym: c.sym, petal: c.petal, center: c.center, strokes: c.strokes };
	if (c.ink && c.ink.length) {
		const ink = c.strokes.map((_, i) => (isHex6(c.ink![i]) ? c.ink![i] : c.petal));
		if (ink.some((h) => h !== c.petal)) out.ink = ink;
	}
	if (c.core && c.core.some((s) => s.length >= 2)) {
		const core = c.core.filter((s) => s.length >= 2).slice(0, MAX_CORE_STROKES);
		out.core = core;
		const src = c.coreInk ?? [];
		const kept: string[] = [];
		for (let i = 0; i < c.core.length && kept.length < core.length; i++) {
			if (c.core[i].length >= 2) kept.push(isHex6(src[i]) ? src[i] : c.center);
		}
		out.coreInk = kept;
	}
	const f = formOf(c);
	if (f !== 'flat') out.form = f;
	const l = layersOf(c);
	if (l !== FORM_LAYERS[f]) out.layers = l;
	return out;
}

/** Every distinct colour used by strokes and the drawn core, in first-use order. */
export function inkPalette(c: CustomFlower): string[] {
	const pal: string[] = [];
	const push = (h: string) => {
		if (!pal.includes(h) && pal.length < MAX_INKS) pal.push(h);
	};
	if (c.ink) for (const h of c.ink) push(h);
	if (c.core) for (let i = 0; i < c.core.length; i++) push(c.coreInk?.[i] ?? c.center);
	return pal;
}

/** Shift every colour in the sketch around the hue wheel (keeps lightness). */
export function mapCustomColors(c: CustomFlower, fn: (hex: string) => string): CustomFlower {
	const out: CustomFlower = { ...c, petal: fn(c.petal) };
	if (c.ink) out.ink = c.ink.map(fn);
	if (c.coreInk) out.coreInk = c.coreInk.map(fn);
	return out;
}

/* --------------------------------------------------------------- codec */

/**
 * Compact tuple for the share payload: [sym, petal, center, strokes, ext?].
 * Older readers only look at the first four entries, so `ext` is safe to add.
 */
export type CustomExt = {
	/** Colour palette (hex) for strokes and core. */
	p?: string[];
	/** One palette index char per petal stroke. */
	i?: string;
	/** Core strokes, same encoding as the petal strokes. */
	k?: string;
	/** One palette index char per core stroke. */
	j?: string;
	/** Form code: r = rose, c = cup/tulip, s = spike/lavender. */
	f?: string;
	/** Rings / tiers. */
	l?: number;
};
export type CustomTuple = [number, string, string, string] | [number, string, string, string, CustomExt];

function encStrokes(strokes: number[][]): string {
	return strokes
		.map((st) => {
			let out = '';
			for (let i = 0; i + 1 < st.length; i += 2) out += ALPHA[st[i] & 63] + ALPHA[st[i + 1] & 63];
			return out;
		})
		.filter(Boolean)
		.join('.');
}

function decStrokes(s: string, maxStrokes: number, maxPoints: number): number[][] | null {
	const strokes: number[][] = [];
	let total = 0;
	for (const part of s.split('.').slice(0, maxStrokes)) {
		const st: number[] = [];
		for (let i = 0; i + 1 < part.length; i += 2) {
			const x = ALPHA.indexOf(part[i]);
			const y = ALPHA.indexOf(part[i + 1]);
			if (x < 0 || y < 0) return null;
			if (total >= maxPoints) break;
			st.push(x, y);
			total++;
		}
		if (st.length) strokes.push(st);
	}
	return strokes;
}

export function encodeCustom(c0: CustomFlower): CustomTuple {
	const c = normalizeCustom(c0);
	const s = encStrokes(c.strokes);
	const ext: CustomExt = {};
	const pal = inkPalette(c);
	const ix = (h: string) => ALPHA[Math.max(0, pal.indexOf(h))];
	if (c.ink) ext.i = c.ink.map(ix).join('');
	if (c.core) {
		ext.k = encStrokes(c.core);
		ext.j = (c.coreInk ?? []).map(ix).join('');
	}
	if (pal.length) ext.p = pal;
	if (c.form) ext.f = FORM_CODE[c.form];
	if (c.layers !== undefined) ext.l = c.layers;
	return Object.keys(ext).length ? [c.sym, c.petal, c.center, s, ext] : [c.sym, c.petal, c.center, s];
}

export function decodeCustom(t: unknown): CustomFlower | null {
	if (!Array.isArray(t) || t.length < 4) return null;
	const [sym, petal, center, s, ext] = t as unknown[];
	if (typeof sym !== 'number' || !isHex6(petal) || !isHex6(center) || typeof s !== 'string') return null;
	const symOk = sym === 0 ? 0 : Math.round(sym);
	if (symOk !== 0 && (symOk < SYM_MIN || symOk > SYM_MAX)) return null;
	const strokes = decStrokes(s, MAX_STROKES, MAX_CUSTOM_POINTS);
	if (!strokes || !strokes.length) return null;
	const out: CustomFlower = { sym: symOk, petal, center, strokes };
	if (ext && typeof ext === 'object' && !Array.isArray(ext)) {
		const e = ext as CustomExt;
		const pal = Array.isArray(e.p) ? e.p.filter(isHex6).slice(0, MAX_INKS) : [];
		const at = (ch: string, d: string) => pal[ALPHA.indexOf(ch)] ?? d;
		if (typeof e.i === 'string' && pal.length) out.ink = strokes.map((_, k) => at(e.i![k] ?? '', petal));
		if (typeof e.k === 'string') {
			const core = decStrokes(e.k, MAX_CORE_STROKES, MAX_CORE_POINTS);
			if (core && core.length) {
				out.core = core;
				out.coreInk = core.map((_, k) => at(typeof e.j === 'string' ? (e.j[k] ?? '') : '', center));
			}
		}
		const form = (Object.keys(FORM_CODE) as FormId[]).find((f) => FORM_CODE[f] && FORM_CODE[f] === e.f);
		if (form) out.form = form;
		if (typeof e.l === 'number' && Number.isFinite(e.l)) out.layers = Math.max(LAYERS_MIN, Math.min(LAYERS_MAX, Math.round(e.l)));
	}
	return normalizeCustom(out);
}

export function customKey(c: CustomFlower): string {
	return JSON.stringify(encodeCustom(c));
}

export function customsEqual(a: CustomFlower | undefined, b: CustomFlower | undefined): boolean {
	if (!a || !b) return a === b;
	return customKey(a) === customKey(b);
}

/* ---------------------------------------------------------------- mask */

export const MASK_N = 96;

export type CustomMask = {
	n: number;
	/** 0 = empty, k = covered by stroke k-1 (later strokes on top), row-major, y down. */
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

function rotatedIdx(sym: number, strokes: number[][]): { pts: Pt[]; si: number }[] {
	const base = strokes.map((st, si) => {
		const pts: Pt[] = [];
		for (let i = 0; i + 1 < st.length; i += 2) pts.push([norm(st[i]), norm(st[i + 1])]);
		return { pts, si };
	});
	if (!sym) return base;
	const all: { pts: Pt[]; si: number }[] = [];
	// Stroke-major so a later stroke covers an earlier one in every petal.
	for (const s of base) {
		for (let k = 0; k < sym; k++) {
			const a = (k / sym) * Math.PI * 2;
			const ca = Math.cos(a);
			const sa = Math.sin(a);
			all.push({ pts: s.pts.map(([x, y]) => [x * ca - y * sa, x * sa + y * ca] as Pt), si: s.si });
		}
	}
	return all;
}

/** Ghost replicas of the sketch for the drawing pad guides (normalised coords). */
export function symmetryStrokes(c: CustomFlower): Pt[][] {
	return rotatedIdx(c.sym, c.strokes).map((s) => s.pts);
}

const maskCache = new Map<string, CustomMask>();

/** Rasterise: each stroke is filled as a closed shape and also inked with a brush. */
export function customMask(c: CustomFlower): CustomMask {
	return maskFor(c.sym, c.strokes);
}

/** Mask of any pad sketch (bows reuse it); values are stroke index + 1. */
export function sketchMask(sym: number, strokes: number[][]): CustomMask {
	return maskFor(sym, strokes);
}

export function sketchMaskAt(mk: CustomMask, nx: number, ny: number): number {
	return maskAt(mk, nx, ny);
}

function maskFor(sym: number, strokes: number[][]): CustomMask {
	const key = `${sym}|${encStrokes(strokes)}`;
	const hit = maskCache.get(key);
	if (hit) return hit;
	const N = MASK_N;
	const m = new Uint8Array(N * N);
	const toCell = (v: number) => ((v + 1) / 2) * N;
	const shapes = rotatedIdx(sym, strokes);
	// Even-odd scanline fill per shape; later strokes paint over earlier ones.
	for (const { pts: s, si } of shapes) {
		const val = si + 1;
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
					for (let x = x0; x <= x1; x++) m[row * N + x] = val;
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
						if ((xx + 0.5 - cx) ** 2 + (yy + 0.5 - cy) ** 2 <= R * R) m[yy * N + xx] = val;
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
	for (const st of strokes) {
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
/** The core pad spans this fraction of the open flower's radius. */
export const CORE_EXT = 0.42;
/** Point budget for one hand-drawn head. */
const MESH_BUDGET = 6000;
const meshCache = new Map<string, FlowerMesh>();
const TAU = Math.PI * 2;

function smooth(e0: number, e1: number, x: number): number {
	const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
	return t * t * (3 - 2 * t);
}

/** First slot of a palette colour: throat, mid, tip, hot. */
export function inkSlot(pi: number): number {
	return SLOT_COUNT + pi * 4;
}

type Sample = { r: number; th: number; edge: number; dn: number; si: number };

function sampleMask(mk: CustomMask, sym: number, step: number, rc: number): Sample[] {
	const R = mk.rmax;
	const out: Sample[] = [];
	for (let y = -R; y <= R; y += step) {
		for (let x = -R; x <= R; x += step) {
			const v = maskAt(mk, x, y);
			if (!v) continue;
			const rad = Math.hypot(x, y);
			const r = rad / R;
			if (r < rc * 0.92 || r > 1) continue;
			const th = Math.atan2(x, -y);
			const e = step * 1.1;
			const edge = maskAt(mk, x + e, y) && maskAt(mk, x - e, y) && maskAt(mk, x, y + e) && maskAt(mk, x, y - e) ? 0 : 1;
			let dn = 0;
			if (sym) {
				const seg = TAU / sym;
				let d = (th - mk.axis) % seg;
				if (d < -seg / 2) d += seg;
				if (d > seg / 2) d -= seg;
				dn = d / (seg / 2);
			}
			out.push({ r, th, edge, dn, si: v - 1 });
		}
	}
	return out;
}

/** One ring of drawn petals: how it is scaled, turned, opened and placed. */
type Ring = {
	samples: Sample[];
	/** Petal length and base radius scale. */
	scale: number;
	/** Base radius scale (inner rose petals start nearer the middle). */
	base: number;
	rot: number;
	/** Openness remap for this ring. */
	open: (o: number) => number;
	bendAdd: number;
	cup: number;
	lift: number;
	toneMul: number;
	/** Optional placement of the ring (florets on a spike): columns X, Y, Z, then offset. */
	frame?: { m: number[]; t: [number, number, number]; s: number };
};

function ringPoints(c: CustomFlower, ring: Ring, o0: number, rc: number, P: Float32Array, Nn: Float32Array, at: number) {
	const BINS = 64;
	const o = Math.max(0, Math.min(1, ring.open(o0)));
	const L = LOCAL_R * (0.62 + 0.38 * o) * ring.scale;
	const th0 = 0.12 + 1.16 * o;
	const bend = 0.5 * o - 0.55 * (1 - o) + ring.bendAdd;
	const cr = new Float32Array(BINS + 1);
	const cy = new Float32Array(BINS + 1);
	const ang = new Float32Array(BINS + 1);
	cr[0] = rc * LOCAL_R * 0.92 * ring.base;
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
	const fr = ring.frame;
	const samples = ring.samples;
	for (let i = 0; i < samples.length; i++) {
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
			off = 0.32 * s.dn * s.dn * half * (0.4 + 0.6 * o) * ring.cup;
		} else {
			off = 0.014 * Math.sin(s.th * 6 + s.r * 5) * s.r * ring.cup;
		}
		const rr = rr0 + inR * off;
		const yy = yy0 + inY * off + ring.lift;
		const th = s.th + ring.rot;
		const sx = Math.sin(th);
		const sz = Math.cos(th);
		let px = rr * sx;
		let py = yy;
		let pz = rr * sz;
		// Face normal of the swept sheet, tilted across the petal by the cup.
		let nx = inR * sx;
		let ny = inY;
		let nz = inR * sz;
		if (c.sym) {
			const tilt = 0.55 * s.dn * (0.4 + 0.6 * o) * Math.min(1.6, ring.cup);
			nx += Math.cos(th) * tilt;
			nz -= Math.sin(th) * tilt;
		}
		if (fr) {
			const m = fr.m;
			const qx = px * fr.s;
			const qy = py * fr.s;
			const qz = pz * fr.s;
			px = fr.t[0] + m[0] * qx + m[3] * qy + m[6] * qz;
			py = fr.t[1] + m[1] * qx + m[4] * qy + m[7] * qz;
			pz = fr.t[2] + m[2] * qx + m[5] * qy + m[8] * qz;
			const ax = m[0] * nx + m[3] * ny + m[6] * nz;
			const ay = m[1] * nx + m[4] * ny + m[7] * nz;
			const az = m[2] * nx + m[5] * ny + m[8] * nz;
			nx = ax;
			ny = ay;
			nz = az;
		}
		const k = (at + i) * 3;
		P[k] = px;
		P[k + 1] = py;
		P[k + 2] = pz;
		const nl = Math.hypot(nx, ny, nz) || 1;
		Nn[k] = nx / nl;
		Nn[k + 1] = ny / nl;
		Nn[k + 2] = nz / nl;
	}
}

function frameAlong(dx: number, dy: number, dz: number): number[] {
	const l = Math.hypot(dx, dy, dz) || 1;
	const Y = [dx / l, dy / l, dz / l];
	const ref = Math.abs(Y[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
	let X = [Y[1] * ref[2] - Y[2] * ref[1], Y[2] * ref[0] - Y[0] * ref[2], Y[0] * ref[1] - Y[1] * ref[0]];
	const xl = Math.hypot(X[0], X[1], X[2]) || 1;
	X = X.map((v) => v / xl);
	const Z = [X[1] * Y[2] - X[2] * Y[1], X[2] * Y[0] - X[0] * Y[2], X[0] * Y[1] - X[1] * Y[0]];
	return [...X, ...Y, ...Z];
}

/** The rings that make up a head for the chosen form. */
function buildRings(c: CustomFlower, mk: CustomMask, step: number, rc: number): Ring[] {
	const form = formOf(c);
	const L = layersOf(c);
	const seg = c.sym ? TAU / c.sym : 0.7;
	const rings: Ring[] = [];
	const id = (o: number) => o;
	if (form === 'spike') {
		// Lavender-style: little florets spiral up a spike, lower ones open first.
		const tiers = L * 2;
		const per = 3;
		const total = tiers * per;
		for (let t = 0; t < tiers; t++) {
			const u = tiers <= 1 ? 0 : t / (tiers - 1);
			const fs = 0.34 * (1 - 0.45 * u);
			const samples = sampleMask(mk, c.sym, step / fs, rc);
			for (let j = 0; j < per; j++) {
				const a = t * 1.05 + (j / per) * TAU;
				const out = 0.85 - 0.55 * u;
				const rr = 0.03 * (1 - 0.5 * u);
				const m = frameAlong(Math.sin(a) * out, 0.55 + 0.45 * u, Math.cos(a) * out);
				rings.push({
					samples,
					scale: 1,
					base: 1,
					rot: a,
					open: (o) => o * 1.5 - u * 0.5,
					bendAdd: 0,
					cup: 1.2,
					lift: 0,
					toneMul: 1 - 0.12 * u,
					frame: { m, t: [Math.sin(a) * rr, 0.03 + u * 0.5, Math.cos(a) * rr], s: fs },
				});
			}
		}
		void total;
		return rings;
	}
	for (let i = 0; i < L; i++) {
		const q = L <= 1 ? 0 : i / L;
		let ring: Ring;
		if (form === 'rose') {
			// Spiral of rings, each smaller, more cupped, more closed.
			const scale = 1 - 0.62 * q;
			ring = {
				samples: [],
				scale,
				base: 1 - 0.6 * q,
				rot: i * 2.4,
				open: (o) => o * (0.8 - 0.75 * q),
				bendAdd: -0.25 * q,
				cup: 1 + 1.5 * q,
				lift: 0.004 * i,
				toneMul: 1 - 0.12 * q,
			};
		} else if (form === 'cup') {
			ring = {
				samples: [],
				scale: 1 - 0.1 * i,
				base: 1 - 0.2 * q,
				rot: (i * seg) / 2,
				open: (o) => o * 0.34 * (1 - 0.25 * q),
				bendAdd: -0.15,
				cup: 1.6,
				lift: 0,
				toneMul: 1 - 0.1 * q,
			};
		} else {
			ring = {
				samples: [],
				scale: 1 - 0.45 * q,
				base: 1,
				rot: (i * seg) / 2,
				open: i ? (o) => o * (1 - 0.25 * q) : id,
				bendAdd: 0,
				cup: 1,
				lift: 0.005 * i,
				toneMul: 1 - 0.08 * q,
			};
		}
		ring.samples = sampleMask(mk, c.sym, step / ring.scale, rc);
		rings.push(ring);
	}
	return rings;
}

/**
 * Build a bloomable point mesh. The sketch is read in polar form around the
 * centre: distance from the centre runs along each petal, which is swept up
 * from a closed bud (upright) to an open cup with a slight recurve, cupped
 * across each petal in symmetric mode. Forms stack several rings (rose,
 * tulip) or florets up a spike (lavender). The middle is either a domed seed
 * disc or the hand-drawn core.
 */
export function customMesh(c0: CustomFlower, sp: number): FlowerMesh {
	const c = normalizeCustom(c0);
	const key = `${customKey(c)}|${sp}`;
	const hit = meshCache.get(key);
	if (hit) return hit;
	const mk = customMask(c);
	const R = mk.rmax;
	const rc = CENTER_FRAC;
	const form = formOf(c);
	const pal = inkPalette(c);
	const inkIx = (h: string) => Math.max(0, pal.indexOf(h));
	// Pad-space sampling step for roughly `sp` spacing on the open flower.
	let step = (sp * R) / LOCAL_R;
	let rings: Ring[] = [];
	for (let attempt = 0; attempt < 8; attempt++) {
		rings = buildRings(c, mk, step, rc);
		const n = rings.reduce((s, r) => s + r.samples.length, 0);
		if (n <= (form === 'flat' && layersOf(c) === 1 ? 5000 : MESH_BUDGET)) break;
		step *= 1.25;
	}
	const count0 = rings.reduce((s, r) => s + r.samples.length, 0);

	// Core: hand-drawn (domed, per-stroke colours) or the classic seed disc.
	type CoreS = { x: number; z: number; r: number; si: number; edge: number };
	const coreS: CoreS[] = [];
	const coreMk = c.core && form !== 'spike' ? maskFor(0, c.core) : null;
	if (coreMk) {
		const ext = CORE_EXT * LOCAL_R;
		let cstep = sp / ext;
		for (let attempt = 0; attempt < 6; attempt++) {
			coreS.length = 0;
			for (let y = -1; y <= 1; y += cstep) {
				for (let x = -1; x <= 1; x += cstep) {
					const v = maskAt(coreMk, x, y);
					if (!v) continue;
					const e = cstep * 1.1;
					const edge = maskAt(coreMk, x + e, y) && maskAt(coreMk, x - e, y) && maskAt(coreMk, x, y + e) && maskAt(coreMk, x, y - e) ? 0 : 1;
					coreS.push({ x, z: y, r: Math.min(1, Math.hypot(x, y)), si: v - 1, edge });
				}
			}
			if (coreS.length <= 1500) break;
			cstep *= 1.25;
		}
	}

	const pos: Float32Array[] = [];
	const nor: Float32Array[] = [];
	const discS: number[] = [];
	const discT: number[] = [];
	// Spike: a slim green rachis through the florets.
	const rachis: number[] = [];
	if (form === 'spike') {
		const n = Math.max(6, Math.ceil(0.55 / Math.max(0.006, sp)));
		for (let i = 0; i <= n; i++) for (let k = 0; k < 4; k++) rachis.push(i / n, (k / 4) * TAU + i * 0.7);
	}
	const nR = rachis.length / 2;
	let extra = 0;
	for (let k = 0; k < OPEN_KEYS; k++) {
		const o = k / (OPEN_KEYS - 1);
		const dp: number[] = [];
		const dnn: number[] = [];
		const ds: number[] = [];
		const dt: number[] = [];
		if (coreMk) {
			const ext = CORE_EXT * LOCAL_R * (0.7 + 0.3 * o);
			const dome = 0.02 + 0.018 * o;
			for (const s of coreS) {
				const y = 0.008 + dome * (1 - s.r * s.r) + 0.003 * s.si;
				const g = 2 * dome * s.r;
				const sx = s.r > 1e-6 ? s.x / s.r : 0;
				const sz = s.r > 1e-6 ? s.z / s.r : 0;
				const len = Math.hypot(g, 1);
				// Pad y runs toward the back of the flower (−z), so the core reads the right way up from the front.
				dp.push(s.x * ext, y, -s.z * ext);
				dnn.push((g * sx) / len, 1 / len, (-g * sz) / len);
			}
			if (k === 0)
				coreS.forEach((s, i) => {
					const pi = inkIx(c.coreInk?.[s.si] ?? c.center);
					ds.push(inkSlot(pi) + (i % 3 === 0 ? 3 : 1));
					dt.push((s.edge ? 0.8 : 1) * (1 - 0.15 * s.r));
				});
		} else if (form !== 'spike') {
			const s0 = rings[rings.length - 1]?.base ?? 1;
			disc(rc * LOCAL_R * (form === 'rose' ? Math.max(0.5, s0) : 1), 0.02 + 0.012 * o, 0.006, sp, 'seeds', (x, y, z, nx, ny, nz, slot, tone) => {
				dp.push(x, y, z);
				dnn.push(nx, ny, nz);
				if (k === 0) {
					ds.push(slot);
					dt.push(tone ?? 1);
				}
			}, 0, 0, 0.8, 1.05);
		}
		for (let i = 0; i < nR; i++) {
			const u = rachis[i * 2];
			const a = rachis[i * 2 + 1];
			const r = 0.008 * (1 - 0.5 * u);
			const h = (0.03 + u * 0.52) * (0.6 + 0.4 * o);
			dp.push(Math.sin(a) * r, h, Math.cos(a) * r);
			dnn.push(Math.sin(a), 0.2, Math.cos(a));
			if (k === 0) {
				ds.push(SLOT_SEPAL);
				dt.push(0.9);
			}
		}
		if (k === 0) {
			discS.push(...ds);
			discT.push(...dt);
			extra = dp.length / 3;
		}
		const all = new Float32Array((count0 + extra) * 3);
		const alln = new Float32Array((count0 + extra) * 3);
		let at = 0;
		for (const ring of rings) {
			ringPoints(c, ring, o, rc, all, alln, at);
			at += ring.samples.length;
		}
		all.set(dp.slice(0, extra * 3), count0 * 3);
		alln.set(dnn.slice(0, extra * 3), count0 * 3);
		pos.push(all);
		nor.push(alln);
	}
	const count = count0 + extra;
	const slot = new Uint8Array(count);
	const tone = new Float32Array(count);
	let i = 0;
	for (const ring of rings) {
		for (const s of ring.samples) {
			const v = s.r < rc + 0.1 ? 0 : s.r > 0.86 ? 2 : 1;
			if (c.ink) slot[i] = inkSlot(inkIx(c.ink[s.si] ?? c.petal)) + v;
			else slot[i] = v === 0 ? SLOT_THROAT : v === 2 ? SLOT_TIP : SLOT_PETAL;
			const heart = 1 - 0.32 * (1 - smooth(rc, 0.55, s.r));
			const rib = c.sym ? 1 - 0.16 * Math.exp(-((s.dn / 0.16) ** 2)) : 1;
			const edge = s.edge ? 0.78 : 1;
			tone[i] = heart * rib * edge * ring.toneMul;
			i++;
		}
	}
	for (let j = 0; j < extra; j++) {
		slot[count0 + j] = discS[j] ?? SLOT_CENTER;
		tone[count0 + j] = discT[j] ?? 1;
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
	// Per-stroke / core colours: throat, mid, tip, hot for each palette entry.
	for (const h of inkPalette(normalizeCustom(c))) {
		const x = `#${h}`;
		out.push(mixHex(x, '#140810', 0.32), x, mixHex(x, '#ffffff', 0.22), mixHex(x, '#ffffff', 0.3));
	}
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

/**
 * Tint a drawn flower toward `hex` (6 hex, no '#'): the petal ink becomes
 * exactly `hex`; every other ink keeps its offset from the petal in hue,
 * saturation ratio and lightness, so the drawing's shading survives.
 */
export function tintCustom(c: CustomFlower, hex: string): CustomFlower {
	const target = hex.toLowerCase();
	const P = hexHsl(c.petal);
	const T = hexHsl(target);
	const dh = T.h - P.h;
	const sk = P.s > 0.04 ? T.s / P.s : 1;
	const dl = T.l - P.l;
	const cl = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
	return mapCustomColors(c, (h) => {
		if (h.toLowerCase() === c.petal.toLowerCase()) return target;
		const X = hexHsl(h);
		const s = P.s > 0.04 ? cl(X.s * sk, 0, 1) : cl(Math.max(X.s, T.s * 0.8), 0, 1);
		return hslHex((((X.h + dh) % 360) + 360) % 360, s, cl(X.l + dl, 0.06, 0.96));
	});
}
