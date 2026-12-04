import { bez, bezTangent, buildScene3, densityFor, KIND_DECO, KIND_FLOWER, KIND_LEAF, KIND_RIBBON, KIND_STEM, KIND_WRAP, SID_DRAWN_BOW, type Scene3 } from './bouquet3d';
import { cleanDress, dressKey, type Dress } from './dress';
import { buildDecos, DECO_SID, type DecoBuild } from './dress3d';
import { DEFAULT_RIBBON, ribbonOf, type RibbonId } from './ribbon';
import { customKey } from './customFlower';
import { crawlAlong, critterFrames, critterTraits, flapFrame, flyerPose, GLOW_HALO, GLOW_HALO_COLOR, glowLevel } from './critters';
import { OPEN_KEYS, SLOT_ANTHER, SLOT_FILAMENT } from './flora3d';
import { frameCount } from './flowers';
import { shadeHex, TERMINAL_BG } from './palette';
import { mulberry32 } from './rng';
import { buildParticles, type Particle } from './scene';
import { emptyGrid } from './stems';
import type { Cell, CritterPlacement, Grid, Letter, Placement } from './types';
import { COLS, ROWS } from './types';

export type Tip = { x: number; y: number; z: number };

export type BloomPlan = {
	start: number;
	frames: number;
};

export type RenderOptions = {
	flowers: Placement[];
	/** Frame the flower heads only (close-up stills, picker previews). */
	focus?: boolean;
	/** Legacy discrete bloom tick. Used only when `growth` is omitted. */
	tick?: number;
	/** Show the finished bouquet, ignoring tick/growth. */
	complete?: boolean;
	/** Continuous 0–1 growth: stems → buds → bloom. */
	growth?: number;
	twinkle?: number;
	cols?: number;
	rows?: number;
	/** Rotation around the vertical axis, in radians. */
	yaw?: number;
	/** Seconds, for sway, twinkle, stars, and drifting particles. */
	time?: number;
	/** Gentle wind bend. Default false so still frames stay deterministic. */
	sway?: boolean;
	/** Sparkles, hearts, and background stars. */
	particles?: boolean;
	/** Background star dust (defaults to `particles`). */
	stars?: boolean;
	/** Point density override (world units between samples). */
	fill?: number;
	critters?: CritterPlacement[];
	/** 0 = hidden, 1 = fully present. Bees fly in as this rises after the grow. */
	critterIntro?: number;
	animateCritters?: boolean;
	/** Tied bow colour. Default is the classic pink. */
	ribbon?: RibbonId;
	/** Bow style, drawn bow, wrapping paper and decorations. */
	dress?: Dress;
	/** Camera tilt in radians (positive looks down from above). Preview only. */
	pitch?: number;
	/** Zoom about the grid centre (1 = fitted). */
	zoom?: number;
	/** Shift of the zoomed picture, in grid cells (maker stage pan). Default none. */
	pan?: { x: number; y: number };
	/** World height to zoom in on (centred in the grid). */
	zoomAt?: number;
	/** Index of the selected flower: drawn brighter with an accent outline. */
	selected?: number;
	/** Record this frame for stage picking (default true; previews pass false). */
	pick?: boolean;
	/** Index of the selected decoration (outlined like a flower). */
	selectedDeco?: number;
	/** Keep the previous camera for this grid (no re-fit while dragging a flower). */
	holdCamera?: boolean;
	/**
	 * Flower being dragged / moved: drawn on top of everything with an accent
	 * outline, while the rest of the bouquet thins to ghost glyphs.
	 */
	lift?: number;
	/** Outline the selected flower through whatever covers it (default true). */
	xray?: boolean;
	/** Per-flower bloom override (0 = bud, 1 = open), e.g. a freshly added flower. */
	bloomIn?: { index: number; t: number }[];
	/** Test hook: draw only these layers ('flowers' = petals only, for depth checks). */
	_layers?: 'all' | 'flowers' | 'green';
	/** Test hook: copy the final per-cell depth into the result. */
	_depth?: boolean;
};

export type RenderResult = {
	grid: Grid;
	tips: Tip[];
	plan: BloomPlan[];
	totalTicks: number;
	done: boolean;
	/** Present when `opts._depth` is set: view-space depth per cell (or -Infinity). */
	depth?: Float32Array;
	/** Max flower-splat depth per cell, before gap fill (test hook). */
	flowerDepth?: Float32Array;
	/** Projected head centres (grid cells), in flower order. */
	heads: { cx: number; cy: number; depth: number }[];
	/** Projected decoration centres (grid cells), in dress.deco order. */
	decoHeads?: { cx: number; cy: number; depth: number }[];
	/** Cell box [c0, c1) × [r0, r1) covered by the selected flower / decoration. */
	selBox?: { c0: number; r0: number; c1: number; r1: number };
	/** Hand-offset world units per grid column near the bouquet centre (rows: divide by aspect). */
	cellWorld: number;
};

export function planBloom(flowers: Placement[]): BloomPlan[] {
	const mid = (flowers.length - 1) / 2;
	return flowers.map((f, i) => {
		const dist = Math.abs(i - mid);
		return { start: 1 + Math.round(dist * 1.2), frames: frameCount(f.id) };
	});
}

export function totalTicksFor(flowers: Placement[]): number {
	if (flowers.length === 0) return 0;
	const plan = planBloom(flowers);
	return Math.max(...plan.map((p) => p.start + p.frames));
}

/* ---------------------------------------------------------------- camera */

export type Camera = {
	scale: number;
	originX: number;
	originY: number;
	camZ: number;
	aspect: number;
};

export const CAM_Z = 4.6;
export const CAM_FOCAL = 3.8;
export const CAM_ASPECT = 0.55;

/**
 * Scale and center the bouquet so every point stays inside the grid (with
 * padding) at every yaw, including sway: the rest-pose bounds are projected
 * at 36 yaws and padded for wind sway and orbiting critters.
 */
export function fitCamera(points: { x: number; y: number; z: number }[], cols: number, rows: number, extraRadius = 0, tight = false): Camera {
	const padX = Math.max(2, cols * 0.035);
	const padY = Math.max(2, rows * 0.035);
	// Sample the full turn and take the true projected extents (plus a margin
	// for sway and critters), so the bouquet fills the frame at its widest
	// yaw without ever clipping.
	const swayR = 0.08 + extraRadius;
	let xExt = tight ? 0.05 : 0.35;
	let yUp = tight ? -1e9 : 0.2;
	let yDown = tight ? 1e9 : -0.05;
	const YAWS = tight ? 24 : 36;
	for (let k = 0; k < YAWS; k++) {
		const a = (k / YAWS) * Math.PI * 2;
		const ca = Math.cos(a);
		const sa = Math.sin(a);
		for (const p of points) {
			const rx = p.x * ca + p.z * sa;
			const rz = -p.x * sa + p.z * ca + swayR;
			const persp = CAM_FOCAL / Math.max(0.85, CAM_Z - rz);
			const ax = (Math.abs(rx) + swayR) * persp;
			if (ax > xExt) xExt = ax;
			const py = p.y * persp;
			if (py > yUp) yUp = py;
			if (py < yDown) yDown = py;
		}
	}
	yUp += swayR * 0.5;
	const usableW = Math.max(8, cols - padX * 2);
	const usableH = Math.max(8, rows - padY * 2);
	const scaleX = usableW / (2 * Math.max(0.2, xExt));
	const scaleY = usableH / (Math.max(0.2, yUp - yDown) * CAM_ASPECT);
	const scale = Math.max(0.4, Math.min(scaleX, scaleY));
	return {
		scale,
		originX: cols / 2,
		originY: rows / 2 + ((yUp + yDown) / 2) * scale * CAM_ASPECT,
		camZ: CAM_Z,
		aspect: CAM_ASPECT,
	};
}

function project(x: number, y: number, z: number, cam: Camera): { cx: number; cy: number; depth: number } | null {
	const zc = cam.camZ - z;
	if (zc < 0.55) return null;
	const persp = CAM_FOCAL / zc;
	return { cx: cam.originX + x * persp * cam.scale, cy: cam.originY - y * persp * cam.scale * cam.aspect, depth: z };
}

function rotateY(x: number, y: number, z: number, yaw: number): { x: number; y: number; z: number } {
	const c = Math.cos(yaw);
	const s = Math.sin(yaw);
	return { x: x * c + z * s, y, z: -x * s + z * c };
}

function windAt(y: number, time: number, strength: number): { dx: number; dz: number } {
	const k = Math.max(0, y) * 0.8 * strength;
	return {
		dx: (Math.sin(time * 1.15 + y * 1.1) * 0.05 + Math.sin(time * 0.62 + 1.7) * 0.025) * k,
		dz: Math.cos(time * 0.9 + y * 0.7) * 0.028 * k,
	};
}

/* -------------------------------------------------------------- timeline */

function clamp01(t: number): number {
	return t < 0 ? 0 : t > 1 ? 1 : t;
}

export function easeOutCubic(t: number): number {
	const x = clamp01(t);
	return 1 - (1 - x) ** 3;
}

function easeInOut(t: number): number {
	const x = clamp01(t);
	return x * x * (3 - 2 * x);
}

/** When stem `i` of `n` starts and finishes growing on the 0–1 clock. */
export function stemGrowWindow(i: number, n: number, _isMain = true): { start: number; end: number } {
	const t = n <= 1 ? 0 : i / (n - 1);
	const start = t * 0.12;
	return { start, end: start + 0.36 };
}

function stemProgress(i: number, n: number, g: number): number {
	if (g >= 1) return 1;
	const { start, end } = stemGrowWindow(i, n);
	return easeOutCubic((g - start) / (end - start));
}

function flowerPhase(i: number, n: number, g: number): { bud: number; open: number } {
	if (g >= 1) return { bud: 1, open: 1 };
	const { end } = stemGrowWindow(i, n);
	return { bud: easeOutCubic((g - end) / 0.08), open: easeInOut((g - end - 0.05) / 0.3) };
}

/* ---------------------------------------------------------------- caches */

const sceneCache = new Map<string, Scene3>();
const camCache = new Map<string, Camera>();
/** Last camera per grid, reused while a flower is being dragged. */
const heldCams = new Map<string, Camera>();

const SELECT_HEX = '#d7ff3d';
const SELECT_RGB = 0xd7ff3d;
/** Owner ids (flower index + 1, or 0) of the last 3D frame, for picking. */
const lastPick = { cols: 0, rows: 0, id: new Uint16Array(0) };

/**
 * Which flower is under grid cell (col, row) in the last 3D frame? Looks in a
 * small neighbourhood and returns the most common flower there, or -1.
 */
/** Which decoration is under grid cell (col, row) in the last 3D frame, or -1. */
export function pickDeco(col: number, row: number, radius = 1): number {
	const { cols, rows, id } = lastPick;
	if (!cols) return -1;
	const c0 = Math.round(col);
	const r0 = Math.round(row);
	const votes = new Map<number, number>();
	for (let dr = -radius; dr <= radius; dr++) {
		for (let dc = -radius * 2; dc <= radius * 2; dc++) {
			const c = c0 + dc;
			const r = r0 + dr;
			if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
			const v = id[r * cols + c];
			if (v >= 2000) votes.set(v, (votes.get(v) ?? 0) + 1 / (1 + Math.abs(dr) + Math.abs(dc) * 0.5));
		}
	}
	let best = -1;
	let bw = 0;
	for (const [v, w] of votes) {
		if (w > bw) {
			bw = w;
			best = v - 2000;
		}
	}
	return best;
}

export function pickFlower(col: number, row: number, radius = 2): number {
	const { cols, rows, id } = lastPick;
	if (!cols) return -1;
	const c0 = Math.round(col);
	const r0 = Math.round(row);
	const votes = new Map<number, number>();
	for (let dr = -radius; dr <= radius; dr++) {
		for (let dc = -radius * 2; dc <= radius * 2; dc++) {
			const c = c0 + dc;
			const r = r0 + dr;
			if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
			const v = id[r * cols + c];
			if (v > 0 && v < 1000) {
				const w = 1 / (1 + Math.abs(dr) + Math.abs(dc) * 0.5);
				votes.set(v, (votes.get(v) ?? 0) + w);
			}
		}
	}
	let best = -1;
	let bw = 0;
	for (const [v, w] of votes) {
		if (w > bw) {
			bw = w;
			best = v - 1;
		}
	}
	return best;
}
const particleCache = new Map<number, Particle[]>();

const sceneKeyByArray = new WeakMap<Placement[], { sp: number; gsp: number; ribbon: RibbonId; dk: string; key: string }>();

/** Everything about a placement that changes its geometry. */
export function flowerKey(f: Placement): string {
	let k = `${f.id}:${f.color}`;
	if (f.paint) k += `~${f.paint}`;
	if (f.custom) k += `:${customKey(f.custom)}`;
	if (f.t) k += `@${f.t.x ?? 0},${f.t.y ?? 0},${f.t.z ?? 0},${f.t.s ?? 1},${f.t.r ?? 0}${f.t.q ? `,${f.t.q.join('/')}` : ''}`;
	return k;
}

/** The parts of the dress that live in the cached scene (decorations are built separately). */
function bodyDress(d: Dress | undefined): Dress | undefined {
	if (!d) return undefined;
	const { deco: _deco, art: _art, ...rest } = d;
	void _deco;
	void _art;
	return cleanDress(rest);
}

const dressKeyCache = new WeakMap<object, { body: string; deco: string; clean: Dress | undefined }>();
function dressKeys(d: Dress | undefined): { body: string; deco: string; clean: Dress | undefined } {
	if (!d) return { body: '', deco: '', clean: undefined };
	let hit = dressKeyCache.get(d);
	if (!hit) {
		const clean = cleanDress(d);
		hit = { body: dressKey(bodyDress(clean)), deco: clean?.deco ? JSON.stringify([clean.deco, clean.art]) : '', clean };
		dressKeyCache.set(d, hit);
	}
	return hit;
}

/**
 * Finer point spacing for stems and leaves while zoomed in. They are thin, so
 * once magnified their samples land several cells apart and the stalks fall
 * into dotted lines. Stepped in halves and capped, so a zoom gesture rebuilds
 * the scene a few times at most. Below zoom 1.5 returns `sp` unchanged.
 */
export function greenSpacing(sp: number, baseSp: number, zoom: number): number {
	if (zoom < 1.5) return sp;
	const boost = Math.min(5, Math.floor(zoom * 3) / 2);
	return Math.round(Math.min(sp, baseSp / boost) * 1e5) / 1e5;
}

function sceneFor(flowers: Placement[], sp: number, ribbon: RibbonId = DEFAULT_RIBBON, dress?: Dress, gsp: number = sp): { scene: Scene3; key: string } {
	const bow = ribbonOf(ribbon);
	const dk = dressKeys(dress);
	const memo = sceneKeyByArray.get(flowers);
	let key: string;
	if (memo && memo.sp === sp && memo.gsp === gsp && memo.ribbon === bow && memo.dk === dk.body) key = memo.key;
	else {
		key = `${sp}|${bow}|${dk.body}|${flowers.map(flowerKey).join(',')}${gsp === sp ? '' : `~g${gsp}`}`;
		sceneKeyByArray.set(flowers, { sp, gsp, ribbon: bow, dk: dk.body, key });
	}
	let scene = sceneCache.get(key);
	if (!scene) {
		scene = buildScene3(flowers, sp, bow, bodyDress(dk.clean), gsp);
		if (sceneCache.size > 16) sceneCache.clear();
		sceneCache.set(key, scene);
	}
	return { scene, key };
}

const decoCache = new Map<string, DecoBuild>();
const NO_DECOS: DecoBuild = { groups: [], overlays: [], homes: [] };
function decosFor(scene: Scene3, sceneKey: string, sp: number, dress?: Dress): DecoBuild {
	const dk = dressKeys(dress);
	if (!dk.clean?.deco) return NO_DECOS;
	const key = `${sceneKey}#${dk.deco}`;
	let hit = decoCache.get(key);
	if (!hit) {
		hit = buildDecos(scene, dk.clean.deco, sp, dk.clean.art);
		if (decoCache.size > 12) decoCache.clear();
		decoCache.set(key, hit);
	}
	return hit;
}

/* ------------------------------------------------------- shading / glyphs */

/**
 * One fine, monotonic glyph ramp. Glyph and colour both come from the same
 * smoothed luminance, so a surface reads as an even gradient rather than
 * mixed punctuation.
 */
const RAMP = '.:-=+*#%@';
let selMaskBuf = new Uint8Array(0);
const SHADE_Q = 40;
/** Depth band (world units) treated as one surface when resolving a cell. */
const SURF_EPS = 0.015;
const colorCache = new Map<number, string>();
const rgbCache = new Map<number, number>();

function shadedRgb(rgb: number, q: number): number {
	const key = rgb * 64 + q;
	let v = rgbCache.get(key);
	if (v !== undefined) return v;
	if (rgbCache.size > 60000) rgbCache.clear();
	const f = q / SHADE_Q;
	const ch = (c: number) => {
		// Gamma lifts mid-tones so shaded yellows stay golden, not olive.
		let x = c * Math.pow(Math.min(1, f), 0.65);
		if (f > 1) x = x + (255 - x) * (f - 1) * 0.9;
		return Math.max(0, Math.min(255, Math.round(x)));
	};
	v = (ch((rgb >> 16) & 255) << 16) | (ch((rgb >> 8) & 255) << 8) | ch(rgb & 255);
	rgbCache.set(key, v);
	return v;
}

function shadeRgbStr(rgb: number, q: number): string {
	const key = rgb * 64 + q;
	let s = colorCache.get(key);
	if (s) return s;
	if (colorCache.size > 60000) colorCache.clear();
	s = `#${shadedRgb(rgb, q).toString(16).padStart(6, '0')}`;
	colorCache.set(key, s);
	return s;
}

// Light from the upper left, slightly in front of the viewer.
const LX = -0.4;
const LY = 0.55;
const LZ = 0.8;
const LL = Math.hypot(LX, LY, LZ);
const Lx = LX / LL;
const Ly = LY / LL;
const Lz = LZ / LL;
const HX0 = Lx;
const HY0 = Ly;
const HZ0 = Lz + 1;
const HL = Math.hypot(HX0, HY0, HZ0);
const Hx = HX0 / HL;
const Hy = HY0 / HL;
const Hz = HZ0 / HL;

const swayLutX = new Float32Array(512);
const swayLutZ = new Float32Array(512);

type Buffers = {
	z: Float32Array;
	lum: Float32Array;
	lum2: Float32Array;
	tone: Float32Array;
	rgb: Int32Array;
	kind: Uint8Array;
	id: Uint16Array;
	/** Per-cell sample weight and colour sums for the front surface. */
	cnt: Float32Array;
	/** Packed channel sums: r·2^28 + g·2^14 + b (exact in a double). */
	srgb: Float64Array;
	size: number;
};
let buffers: Buffers | null = null;

type Snap = { z: Float32Array; id: Uint16Array; kind: Uint8Array; lum: Float32Array; rgb: Int32Array; tone: Float32Array };
let snapBuf: Snap | null = null;
function getSnap(n: number): Snap {
	if (!snapBuf || snapBuf.z.length !== n)
		snapBuf = {
			z: new Float32Array(n),
			id: new Uint16Array(n),
			kind: new Uint8Array(n),
			lum: new Float32Array(n),
			rgb: new Int32Array(n),
			tone: new Float32Array(n),
		};
	return snapBuf;
}

function getBuffers(n: number): Buffers {
	if (!buffers || buffers.size !== n) {
		buffers = {
			z: new Float32Array(n),
			lum: new Float32Array(n),
			lum2: new Float32Array(n),
			tone: new Float32Array(n),
			rgb: new Int32Array(n),
			kind: new Uint8Array(n),
			id: new Uint16Array(n),
			cnt: new Float32Array(n),
			srgb: new Float64Array(n),
			size: n,
		};
	}
	buffers.z.fill(-Infinity);
	return buffers;
}

const KIND_NAMES: Cell['kind'][] = ['stem', 'leaf', 'flower', 'stem', 'leaf', 'leaf', 'flower'];

/* --------------------------------------------------------- 2D overlays */

function plot(
	grid: Grid,
	depths: Float32Array,
	cols: number,
	rows: number,
	cx: number,
	cy: number,
	depth: number,
	ch: string,
	color: string,
	kind: Cell['kind'],
) {
	const x = Math.round(cx);
	const y = Math.round(cy);
	if (x < 0 || y < 0 || x >= cols || y >= rows) return;
	const i = y * cols + x;
	if (depth < depths[i]) return;
	depths[i] = depth;
	grid[y][x] = { ch, color, kind };
}

function depthLight(depth: number): number {
	return 0.45 + 0.6 * clamp01((depth + 1.4) / 2.8);
}

function drawParticle(grid: Grid, depths: Float32Array, cols: number, rows: number, p: Particle, time: number, cam: Camera) {
	const ang = p.angle0 + time * p.speed;
	let y = p.height + Math.sin(time * p.drift + p.phase) * 0.15;
	if (p.kind === 'petal') y = ((p.height + time * p.drift * 0.35) % 2.4) - 0.1;
	const r = p.radius * 1.05 + Math.sin(time * 0.4 + p.phase) * 0.08;
	const pr = project(Math.sin(ang) * r, y, Math.cos(ang) * r, cam);
	if (!pr) return;
	const twinkle = 0.55 + 0.45 * Math.sin(time * (p.kind === 'sparkle' ? 6 : 2) + p.phase);
	if (p.kind === 'sparkle' && twinkle < 0.35) return;
	const color = shadeHex(p.color, depthLight(pr.depth) * (0.7 + 0.3 * twinkle));
	if (p.kind === 'heart') {
		plot(grid, depths, cols, rows, pr.cx, pr.cy, pr.depth, '<', color, 'heart');
		plot(grid, depths, cols, rows, pr.cx + 1, pr.cy, pr.depth, '3', color, 'heart');
		return;
	}
	const ch = p.kind === 'sparkle' && twinkle > 0.85 ? (p.ch === '.' ? '+' : '*') : p.ch;
	plot(grid, depths, cols, rows, pr.cx, pr.cy, pr.depth, ch, color, 'sparkle');
}

function drawStars(grid: Grid, depths: Float32Array, cols: number, rows: number, seed: number, time: number) {
	const rng = mulberry32(seed ^ 0x9e3779b9);
	const count = Math.round((cols * rows) / 95);
	for (let i = 0; i < count; i++) {
		const bx = rng();
		const by = rng();
		const sp = 0.004 + rng() * 0.01;
		const ph = rng() * 6.28;
		const tw = 0.6 + rng() * 2.2;
		const big = rng() < 0.07;
		const x = (((bx + time * sp * 0.6) % 1) + 1) % 1;
		const y = (((by - time * sp) % 1) + 1) % 1;
		const b = 0.18 + 0.32 * (0.5 + 0.5 * Math.sin(time * tw + ph));
		const cx = Math.floor(x * cols);
		const cy = Math.floor(y * rows);
		const idx = cy * cols + cx;
		if (depths[idx] !== -Infinity) continue;
		plot(grid, depths, cols, rows, cx, cy, -1e6, big ? '+' : '.', shadeHex('#dfe6f2', big ? b + 0.2 : b), 'sparkle');
	}
}

/**
 * Depth bias for crawlers. They sit on a stem in the middle of the bunch, where
 * leaves and neighbouring blooms are ~0.3 nearer the camera than the stem, so
 * the plain z-test hid them completely. This lifts them over foliage close in
 * front while anything clearly nearer (a head right at the camera) still wins.
 */
const CRAWL_BIAS = 0.55;

function drawCritters(
	grid: Grid,
	depths: Float32Array,
	cols: number,
	rows: number,
	scene: Scene3,
	critters: CritterPlacement[],
	intro: number,
	yaw: number,
	time: number,
	animate: boolean,
	sway: number,
	cam: Camera,
) {
	if (!critters.length || intro <= 0) return;
	// Sprites are a few glyphs; on dense grids draw them as CS×CS blocks so they stay visible.
	const CS = Math.max(1, Math.round(cols / 120));
	const fly = intro * intro * (3 - 2 * intro);
	const t = animate ? time : 8;
	const stems = scene.stems;
	let crawlers = 0;
	let flyers = 0;
	for (let i = 0; i < critters.length; i++) {
		const cp = critters[i];
		if (cp.id === 'custom' && !cp.custom) continue;
		const tr = critterTraits(cp);
		if (tr.motion === 'crawl') {
			if (!stems.length) continue;
			const curve = stems[(crawlers * 3 + 1) % stems.length];
			crawlers += 1;
			const crawl = animate ? crawlAlong(crawlers, t, tr.crawl) : { along: 0.62, sitting: true };
			const along = 0.35 + crawl.along * 0.55;
			const c = bez(curve, along);
			const tg = bezTangent(curve, along);
			// Sit on the side of the stem that faces outward.
			const hx = c.x;
			const hz = c.z;
			const hl = Math.hypot(hx, hz) || 1;
			let x = c.x + (hx / hl) * 0.03 - tg.z * 0.0;
			let y = c.y;
			let z = c.z + (hz / hl) * 0.03;
			if (sway > 0) {
				const w = windAt(y, t, sway);
				x += w.dx;
				z += w.dz;
			}
			const r = rotateY(x, y, z, yaw);
			const pr = project(r.x, r.y, r.z, cam);
			if (!pr) continue;
			const light = depthLight(pr.depth) * (0.65 + 0.35 * intro);
			const frame = critterFrames(cp)[flapFrame(cp, t, i, crawl.sitting || !animate)];
			for (const g of frame) {
				const col = shadeHex(g.color, light);
				for (let sx = 0; sx < CS; sx++)
					for (let sy = 0; sy < CS; sy++)
						plot(grid, depths, cols, rows, pr.cx + g.dx * CS + sx, pr.cy + g.dy * CS + sy, pr.depth + CRAWL_BIAS, g.ch, col, 'critter');
			}
			continue;
		}
		const fp = tr.fly!;
		const fi = flyers;
		flyers += 1;
		const S = 0.72;
		const pose = (tt: number) => {
			const p = flyerPose(fp, fi, tt);
			return { x: p.x * S, y: p.y * 1.05, z: p.z * S };
		};
		const pos = pose(t);
		const start = { x: pos.x * 1.75 + (fi % 2 ? 0.45 : -0.45), y: pos.y + 1.1, z: pos.z * 1.75 };
		const lerp = (a: { x: number; y: number; z: number }) => ({
			x: start.x + (a.x - start.x) * fly,
			y: start.y + (a.y - start.y) * fly,
			z: start.z + (a.z - start.z) * fly,
		});
		if (animate && fly > 0.12) {
			const trailN = fp.trail;
			const trailColor = fp.trailColor;
			for (let k = trailN; k >= 1; k--) {
				const q = lerp(pose(t - k * 0.05));
				const tr = project(q.x, q.y, q.z, cam);
				if (!tr) continue;
				const dim = 0.22 + 0.45 * (1 - k / trailN);
				plot(grid, depths, cols, rows, tr.cx, tr.cy, tr.depth - 0.03, k % 2 ? '.' : ':', shadeHex(trailColor, dim), 'critter');
			}
		}
		const q = lerp(pos);
		const pr = project(q.x, q.y, q.z, cam);
		if (!pr) continue;
		const light = depthLight(pr.depth);
		const frame = critterFrames(cp)[animate ? flapFrame(cp, t, i) : 0];
		// Glowing friends pulse (steady when motion is off): brighter body plus a faint halo.
		const glow = tr.glow ? glowLevel(t, i, animate) : -1;
		const lit = glow >= 0 ? 0.55 + 0.75 * glow : 1;
		if (glow > 0.3) {
			const hc = shadeHex(GLOW_HALO_COLOR, light * (0.2 + 0.45 * glow));
			for (const h of GLOW_HALO)
				for (let sx = 0; sx < CS; sx++)
					for (let sy = 0; sy < CS; sy++)
						plot(grid, depths, cols, rows, pr.cx + h.dx * CS + sx, pr.cy + h.dy * CS + sy, pr.depth + 0.01, h.ch, hc, 'critter');
		}
		for (const g of frame) {
			const col = shadeHex(g.color, light * lit);
			for (let sx = 0; sx < CS; sx++)
				for (let sy = 0; sy < CS; sy++)
					plot(grid, depths, cols, rows, pr.cx + g.dx * CS + sx, pr.cy + g.dy * CS + sy, pr.depth + 0.05, g.ch, col, 'critter');
		}
	}
}

/* ---------------------------------------------------------------- render */

export function renderBouquet(opts: RenderOptions): RenderResult {
	const cols = opts.cols ?? COLS;
	const rows = opts.rows ?? ROWS;
	const flowers = opts.flowers;
	const baseSp = densityFor(cols) * (opts.focus ? 0.46 : 1);
	const sp = opts.fill && opts.fill < 0.1 ? opts.fill : baseSp;
	const { scene, key } = sceneFor(flowers, sp, ribbonOf(opts.ribbon), opts.dress, greenSpacing(sp, baseSp, opts.zoom ?? 1));
	const decos = decosFor(scene, key, sp, opts.dress);
	const plan = planBloom(flowers);
	const total = totalTicksFor(flowers);
	const g = opts.complete ? 1 : opts.growth !== undefined ? clamp01(opts.growth) : total ? clamp01((opts.tick ?? 0) / total) : 0;
	const done = opts.complete ? true : opts.growth !== undefined ? g >= 1 : (opts.tick ?? 0) >= total;
	const yaw = opts.yaw ?? 0;
	const time = opts.time ?? 0;
	const swayAmt = opts.sway ? (g >= 1 ? 1 : Math.max(0, (g - 0.55) / 0.45)) : 0;
	const critters = opts.critters ?? [];
	const critterIntro = clamp01(opts.critterIntro ?? (critters.length ? 1 : 0));

	// The camera ignores the zoom-only green density, so it does not nudge at a step.
	const camKey = `${key.split('~g')[0]}|${cols}x${rows}|${critters.length ? 1 : 0}|${opts.focus ? 'f' : ''}`;
	let cam = camCache.get(camKey);
	const gridKey = `${cols}x${rows}|${opts.focus ? 'f' : ''}`;
	if (opts.holdCamera && heldCams.has(gridKey)) cam = heldCams.get(gridKey)!;
	if (!cam) {
		cam = opts.focus
			? fitCamera(scene.headBounds.length ? scene.headBounds : scene.bounds, cols, rows, 0, true)
			: fitCamera(scene.bounds, cols, rows, critters.length ? 0.12 : 0);
		if (camCache.size > 32) camCache.clear();
		camCache.set(camKey, cam);
	}
	if (!opts.holdCamera) heldCams.set(gridKey, cam);

	const N = cols * rows;
	const buf = getBuffers(N);
	const Z = buf.z;
	const LUM = buf.lum;
	const RGB = buf.rgb;
	const KIND = buf.kind;
	const cy = Math.cos(yaw);
	const sy = Math.sin(yaw);
	const zoom = opts.zoom && opts.zoom > 0 ? opts.zoom : 1;
	const scale = cam.scale * zoom;
	const sAsp = cam.scale * cam.aspect * zoom;
	// Zoom about the grid centre, or about a world height (`zoomAt`) brought to the centre.
	const zpx = opts.zoomAt !== undefined ? cam.originX : cols / 2;
	const zpy = opts.zoomAt !== undefined ? cam.originY - opts.zoomAt * (CAM_FOCAL / cam.camZ) * cam.scale * cam.aspect : rows / 2;
	const ox = cols / 2 + (cam.originX - zpx) * zoom + (opts.pan?.x ?? 0);
	const oy = rows / 2 + (cam.originY - zpy) * zoom + (opts.pan?.y ?? 0);
	// Optional camera tilt (preview only): rotate about the heads' mid height.
	const pitch = opts.pitch ?? 0;
	const pitchOn = pitch !== 0;
	const cpz = Math.cos(pitch);
	const spz = Math.sin(pitch);
	let pivotY = 0;
	if (pitchOn) {
		const hb = scene.headBounds.length ? scene.headBounds : scene.bounds;
		let lo = Infinity;
		let hi = -Infinity;
		for (const p of hb) {
			if (p.y < lo) lo = p.y;
			if (p.y > hi) hi = p.y;
		}
		pivotY = Number.isFinite(lo) ? (lo + hi) / 2 : 0;
	}
	const camZ = cam.camZ;
	const n = scene.flowers.length;
	const nStems = Math.max(1, n);

	const TONE = buf.tone;
	const ID = buf.id;
	const CNT = buf.cnt;
	const SRGB = buf.srgb;
	// Wind sway depends only on height: tabulate it once per frame.
	const SWAY_N = 512;
	const SWAY_MAX = 3;
	const swayX = swayLutX;
	const swayZ = swayLutZ;
	if (swayAmt > 0) {
		for (let i = 0; i < SWAY_N; i++) {
			const yy = (i / (SWAY_N - 1)) * SWAY_MAX;
			const k = yy * 0.8 * swayAmt;
			swayX[i] = (Math.sin(time * 1.15 + yy * 1.1) * 0.05 + Math.sin(time * 0.62 + 1.7) * 0.025) * k;
			swayZ[i] = Math.cos(time * 0.9 + yy * 0.7) * 0.028 * k;
		}
	}
	const swayScale = (SWAY_N - 1) / SWAY_MAX;
	// Each point covers two cells side by side: glyph cells are ~1.8× taller
	// than wide, so this keeps surfaces solid with half the points.
	const flowerZ = opts._depth ? new Float32Array(cols * rows).fill(-Infinity) : null;
	const liftI = opts.lift !== undefined && opts.lift >= 0 && opts.lift < n ? opts.lift : -1;
	const xrayI = liftI >= 0 ? liftI : opts.xray !== false && opts.selected !== undefined && opts.selected >= 0 && opts.selected < n ? opts.selected : -1;
	if (xrayI >= 0) {
		if (selMaskBuf.length < cols * rows) selMaskBuf = new Uint8Array(cols * rows);
		else selMaskBuf.fill(0, 0, cols * rows);
	}
	const SELM = selMaskBuf;
	let selMark = false;
	const splat = (
		wx: number,
		wy: number,
		wz: number,
		nx: number,
		ny: number,
		nz: number,
		rgb: number,
		kind: number,
		glow: number,
		tone: number,
		sid: number,
		bias = 0,
	) => {
		if (swayAmt > 0 && wy > 0) {
			const si = Math.min(SWAY_N - 1, (wy * swayScale) | 0);
			wx += swayX[si];
			wz += swayZ[si];
		}
		const vx = wx * cy + wz * sy;
		let vz = -wx * sy + wz * cy;
		if (pitchOn) {
			const dy = wy - pivotY;
			wy = pivotY + dy * cpz - vz * spz;
			vz = dy * spz + vz * cpz;
		}
		const zc = camZ - vz;
		if (zc < 0.55) return;
		const persp = CAM_FOCAL / zc;
		const fx = ox + vx * persp * scale;
		const fy = oy - wy * persp * sAsp;
		const col0 = Math.floor(fx);
		// Flowers also cover the two nearest rows so hanging petals form a solid
		// surface; stems stay 2×1 so the bunch does not get any fatter.
		const solid = kind === KIND_FLOWER || kind >= KIND_WRAP || sid === SID_DRAWN_BOW;
		const row0 = solid ? Math.floor(fy) : Math.round(fy);
		const row1 = solid ? row0 + 1 : row0;
		if (col0 < -1 || row0 >= rows || row1 < 0 || col0 >= cols) return;
		const depth = vz + bias;
		// Front-surface resolve: every sample within SURF_EPS of a cell's
		// nearest surface (same flower/part) is averaged, instead of the last
		// point to win a near-tie. Winner-takes-all let a different point own
		// the cell each frame as the bouquet turned, so shade and texture
		// flashed. Averaging is order-independent and stable across frames.
		const rA = row0 < 0 ? 0 : row0;
		const rB = row1 >= rows ? rows - 1 : row1;
		const cA = col0 < 0 ? 0 : col0;
		const cB = col0 + 1 >= cols ? cols - 1 : col0 + 1;
		if (selMark) for (let row = rA; row <= rB; row++) for (let col = cA; col <= cB; col++) SELM[row * cols + col] = 1;
		if (flowerZ && kind === KIND_FLOWER) for (let row = rA; row <= rB; row++) for (let col = cA; col <= cB; col++) { const idx = row * cols + col; if (depth > flowerZ[idx]) flowerZ[idx] = depth; }
		let mx = nx * cy + nz * sy;
		let my = ny;
		let mz = -nx * sy + nz * cy;
		if (pitchOn) {
			const t = my * cpz - mz * spz;
			mz = my * spz + mz * cpz;
			my = t;
		}
		if (mz < 0) {
			mx = -mx;
			my = -my;
			mz = -mz;
		}
		const diff = mx * Lx + my * Ly + mz * Lz;
		let h = mx * Hx + my * Hy + mz * Hz;
		if (h < 0) h = 0;
		h *= h;
		h *= h;
		h *= h;
		h *= h; // ^16
		const wrap = (diff + 0.3) / 1.3;
		let lum = 0.16 + 0.84 * (wrap > 0 ? wrap : 0) + 0.26 * h;
		if (glow > lum) lum = glow;
		lum *= 0.72 + 0.28 * clamp01((vz + 1.4) / 2.8);
		const packed = ((rgb >> 16) & 255) * 268435456 + ((rgb >> 8) & 255) * 16384 + (rgb & 255);
		for (let row = rA; row <= rB; row++) {
			for (let col = cA; col <= cB; col++) {
				const idx = row * cols + col;
				const zc0 = Z[idx];
				if (depth > zc0 + SURF_EPS || zc0 === -Infinity || (depth > zc0 && ID[idx] !== sid)) {
					// A clearly closer surface (or a closer different part): restart.
					Z[idx] = depth;
					LUM[idx] = lum;
					TONE[idx] = tone;
					CNT[idx] = 1;
					SRGB[idx] = packed;
					RGB[idx] = rgb;
					KIND[idx] = kind;
					ID[idx] = sid;
				} else if (depth >= zc0 - SURF_EPS && ID[idx] === sid && CNT[idx] < 60) {
					// Same surface, near the front: accumulate.
					if (depth > zc0) Z[idx] = depth;
					LUM[idx] += lum;
					TONE[idx] += tone;
					CNT[idx] += 1;
					SRGB[idx] += packed;
				}
			}
		}
	};

	// Static geometry: leaves first, then stems and ribbon so the stalks stay
	// visible in the bunch core. Flowers are drawn after and win on depth, so
	// petals always stay in front of their stems.
	const baseLeaf = easeOutCubic((g - 0.1) / 0.28);
	const ribbon = easeOutCubic((g - 0.08) / 0.12);
	const splatGroup = (grp: (typeof scene.groups)[number], limit: number, unfurl: number, front = grp.front ?? 0) => {
		if (limit <= 0 || unfurl <= 0) return;
		const P = grp.pos;
		const Nn = grp.nor;
		const A = grp.along;
		const C = grp.rgb;
		const o = grp.origin;
		const count = A.length;
		const sid = grp.sid ?? 1000 + grp.kind;
		// A front-facing part (a drawn bow) wins over leaves arching in front of it
		// while it faces the camera; the bias fades out as it turns away.
		const bias = front ? front * Math.max(0, cy) : 0;
		for (let i = 0; i < count; i++) {
			if (A[i] > limit) continue;
			const k = i * 3;
			let x = P[k];
			let y = P[k + 1];
			let z = P[k + 2];
			if (unfurl < 1) {
				x = o.x + (x - o.x) * unfurl;
				y = o.y + (y - o.y) * unfurl;
				z = o.z + (z - o.z) * unfurl;
			}
			splat(x, y, z, Nn[k], Nn[k + 1], Nn[k + 2], C[i], grp.kind, 0, 1, sid, bias);
		}
	};
	const layers = opts._layers ?? 'all';
	if (layers !== 'flowers') for (const grp of scene.groups) {
		if (grp.kind !== KIND_LEAF) continue;
		const unfurl =
			grp.stem < 0 ? baseLeaf : easeOutCubic((stemProgress(grp.stem, nStems, g) - grp.attach) / 0.22);
		splatGroup(grp, 1, unfurl);
	}
	if (layers !== 'flowers') for (const grp of scene.groups) {
		if (grp.kind !== KIND_STEM && grp.kind !== KIND_RIBBON) continue;
		const limit = grp.kind === KIND_STEM ? stemProgress(grp.stem, nStems, g) : 1;
		const unfurl = grp.kind === KIND_RIBBON ? ribbon : 1;
		splatGroup(grp, limit, unfurl);
	}
	if (layers !== 'flowers') {
		for (const grp of scene.groups) if (grp.kind === KIND_WRAP) splatGroup(grp, 0.2 + baseLeaf, ribbon);
		// Charms hang on the ribbon in front of any drawn bow.
		for (const grp of decos.groups) splatGroup(grp, 1, ribbon, opts.dress?.bow === 'drawn' ? 0.45 : 0);
	}

	// Flowers: bud → bloom by blending openness keyframes.
	if (layers !== 'green') for (let fi = 0; fi < n; fi++) {
		const inst = scene.flowers[fi];
		let ph = flowerPhase(fi, nStems, g);
		if (opts.bloomIn) {
			for (const b of opts.bloomIn) {
				if (b.index !== fi) continue;
				const t = clamp01(b.t);
				ph = { bud: Math.min(ph.bud, easeOutCubic(t / 0.3)), open: Math.min(ph.open, easeInOut((t - 0.15) / 0.85)) };
			}
		}
		if (ph.bud <= 0) continue;
		const size = inst.size * (0.3 + 0.42 * ph.bud + 0.28 * ph.open);
		const f = ph.open * (OPEN_KEYS - 1);
		const k0 = Math.min(OPEN_KEYS - 2, Math.floor(f));
		const tt = f - k0;
		const P0 = inst.mesh.pos[k0];
		const P1 = inst.mesh.pos[k0 + 1];
		const N0 = inst.mesh.nor[k0];
		const N1 = inst.mesh.nor[k0 + 1];
		const S = inst.mesh.slot;
		const T = inst.mesh.tone;
		const m = inst.m;
		const b = inst.base;
		const pal = inst.palette;
		const count = inst.mesh.count;
		// Heads on the far side mostly peek through gaps: half the points will do.
		const bz = -b.x * sy + b.z * cy;
		const bny = -m[3] * sy + m[5] * cy;
		const stride = bz < -0.12 && bny < -0.2 && fi !== xrayI ? 2 : 1;
		// A lifted flower wins every depth test: it floats over the bunch.
		const fBias = fi === liftI ? 4 : 0;
		selMark = fi === xrayI;
		for (let i = 0; i < count; i += stride) {
			const k = i * 3;
			const lx = (P0[k] + (P1[k] - P0[k]) * tt) * size;
			const ly = (P0[k + 1] + (P1[k + 1] - P0[k + 1]) * tt) * size;
			const lz = (P0[k + 2] + (P1[k + 2] - P0[k + 2]) * tt) * size;
			const ax = N0[k] + (N1[k] - N0[k]) * tt;
			const ay = N0[k + 1] + (N1[k + 1] - N0[k + 1]) * tt;
			const az = N0[k + 2] + (N1[k + 2] - N0[k + 2]) * tt;
			const wx = b.x + m[0] * lx + m[3] * ly + m[6] * lz;
			const wy = b.y + m[1] * lx + m[4] * ly + m[7] * lz;
			const wz = b.z + m[2] * lx + m[5] * ly + m[8] * lz;
			let nx = m[0] * ax + m[3] * ay + m[6] * az;
			let ny = m[1] * ax + m[4] * ay + m[7] * az;
			let nz = m[2] * ax + m[5] * ay + m[8] * az;
			const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
			nx /= nl;
			ny /= nl;
			nz /= nl;
			const slot = S[i];
			const glow = slot === SLOT_FILAMENT || slot === SLOT_ANTHER ? 0.55 : 0;
			splat(wx, wy, wz, nx, ny, nz, pal[slot], KIND_FLOWER, glow, T[i], fi + 1, fBias);
		}
		selMark = false;
	}

	// Resolve accumulated samples into one averaged sample per cell.
	for (let i = 0; i < N; i++) {
		if (Z[i] === -Infinity) continue;
		const k = CNT[i];
		if (k > 1) {
			const inv = 1 / k;
			LUM[i] *= inv;
			TONE[i] *= inv;
			// Unpack the channel sums (each < 2^14) and snap blended colours to
			// a 3-bit grid so shades stay cacheable.
			const sum = SRGB[i];
			const rs = Math.floor(sum / 268435456);
			const gs = Math.floor((sum - rs * 268435456) / 16384);
			const bs = sum - rs * 268435456 - gs * 16384;
			const r = Math.round((rs * inv) / 8) * 8;
			const gg = Math.round((gs * inv) / 8) * 8;
			const bb = Math.round((bs * inv) / 8) * 8;
			RGB[i] = (Math.min(255, r) << 16) | (Math.min(255, gg) << 8) | Math.min(255, bb);
		}
	}

	// Close 1-cell pinholes in a surface, and restore a closer flower over a
	// farther stem/leaf that landed in a gap between petal splats. Without
	// this, the dense lower bunch shows through hanging blooms as if the
	// stalks were drawn on top of the petals.
	// Gap passes read from a snapshot and write to the live buffers, so the
	// result does not depend on scan order. Filling in place let one fill feed
	// the next along a row, so whole streaks of petal appeared and vanished
	// from frame to frame as the bouquet turned (the "flashing" texture).
	const snap = getSnap(N);
	const takeSnap = () => {
		snap.z.set(Z);
		snap.id.set(ID);
		snap.kind.set(KIND);
		snap.lum.set(LUM);
		snap.rgb.set(RGB);
		snap.tone.set(TONE);
	};
	const copyFrom = (idx: number, src: number) => {
		Z[idx] = snap.z[src] - 0.001;
		LUM[idx] = snap.lum[src];
		RGB[idx] = snap.rgb[src];
		KIND[idx] = snap.kind[src];
		TONE[idx] = snap.tone[src];
		ID[idx] = snap.id[src];
	};
	// Empty 1-cell holes inside one surface (any part, including stems).
	takeSnap();
	{
		const z0 = snap.z;
		const id0 = snap.id;
		for (let r = 1; r < rows - 1; r++) {
			const base = r * cols;
			for (let c = 1; c < cols - 1; c++) {
				const idx = base + c;
				if (z0[idx] !== -Infinity) continue;
				let src = -1;
				const l = idx - 1;
				const rr = idx + 1;
				const u = idx - cols;
				const d = idx + cols;
				if (z0[l] !== -Infinity && z0[rr] !== -Infinity && id0[l] === id0[rr] && Math.abs(z0[l] - z0[rr]) < 0.06)
					src = z0[l] >= z0[rr] ? l : rr;
				else if (z0[u] !== -Infinity && z0[d] !== -Infinity && id0[u] === id0[d] && Math.abs(z0[u] - z0[d]) < 0.06)
					src = z0[u] >= z0[d] ? u : d;
				if (src >= 0) copyFrom(idx, src);
			}
		}
	}
	// Then let a closer petal reclaim a 1-cell gap where a farther stalk or
	// another flower shows through between its splats. Without this, the
	// dense lower bunch shows through hanging blooms.
	takeSnap();
	{
		const z0 = snap.z;
		const id0 = snap.id;
		const k0 = snap.kind;
		for (let r = 1; r < rows - 1; r++) {
			const base = r * cols;
			for (let c = 1; c < cols - 1; c++) {
				const idx = base + c;
				const here = z0[idx];
				let src = -1;
				let srcZ = -Infinity;
				const consider = (a: number, b: number) => {
					if (z0[a] === -Infinity || z0[b] === -Infinity) return;
					if (id0[a] !== id0[b] || id0[a] <= 0 || id0[a] === id0[idx]) return;
					if (k0[a] !== KIND_FLOWER || k0[b] !== KIND_FLOWER) return;
					if (Math.abs(z0[a] - z0[b]) > 0.08) return;
					const nearer = z0[a] >= z0[b] ? a : b;
					const z = z0[nearer];
					if (here !== -Infinity && z < here + 0.015) return;
					if (z > srcZ) {
						srcZ = z;
						src = nearer;
					}
				};
				consider(idx - 1, idx + 1);
				consider(idx - cols, idx + cols);
				if (src >= 0) copyFrom(idx, src);
			}
		}
	}

	// Smooth lighting within each surface (3×3, same flower, similar depth) so
	// gradients are even; tone (heart, crease) is applied after, so it stays crisp.
	const L2 = buf.lum2;
	for (let r = 0; r < rows; r++) {
		const base = r * cols;
		for (let c = 0; c < cols; c++) {
			const idx = base + c;
			const z = Z[idx];
			if (z === -Infinity) continue;
			const id = ID[idx];
			let sum = LUM[idx] * 2;
			let wsum = 2;
			for (let dr = -1; dr <= 1; dr++) {
				const rr = r + dr;
				if (rr < 0 || rr >= rows) continue;
				for (let dc = -1; dc <= 1; dc++) {
					if (!dr && !dc) continue;
					const cc = c + dc;
					if (cc < 0 || cc >= cols) continue;
					const j = rr * cols + cc;
					if (ID[j] !== id || Z[j] === -Infinity) continue;
					// Soft depth weight: a hard cut-off flips neighbours in and out
					// of the blur between frames.
					const dz = Z[j] - z;
					const w = 1 - (dz < 0 ? -dz : dz) * (1 / 0.06);
					if (w <= 0) continue;
					sum += LUM[j] * w;
					wsum += w;
				}
			}
			L2[idx] = sum / wsum;
		}
	}

	// Cells → glyphs and shaded colours. Cells just behind a depth edge (or a
	// different flower) get a dark seam so overlapping heads separate cleanly.
	const grid = emptyGrid(cols, rows);
	const liftId = liftI >= 0 ? liftI + 1 : 0;
	const xrayId = xrayI >= 0 ? xrayI + 1 : 0;
	const selId = liftId
		? liftId
		: opts.selected !== undefined && opts.selected >= 0 && opts.selected < n
			? opts.selected + 1
			: opts.selectedDeco !== undefined && opts.selectedDeco >= 0
				? DECO_SID + opts.selectedDeco
				: 0;
	// Screen box (in cells) of the selected item, for placing the edit card.
	let sc0 = Infinity;
	let sr0 = Infinity;
	let sc1 = -Infinity;
	let sr1 = -Infinity;
	for (let r = 0; r < rows; r++) {
		const row = grid[r];
		const base = r * cols;
		for (let c = 0; c < cols; c++) {
			const idx = base + c;
			const z = Z[idx];
			if (z === -Infinity) continue;
			const id = ID[idx];
			if (selId && id === selId) {
				if (c < sc0) sc0 = c;
				if (c > sc1) sc1 = c;
				if (r < sr0) sr0 = r;
				if (r > sr1) sr1 = r;
			}
			let edge = 0;
			if (c > 0 && ID[idx - 1] !== id && Z[idx - 1] - z > 0.02) edge++;
			if (c < cols - 1 && ID[idx + 1] !== id && Z[idx + 1] - z > 0.02) edge++;
			if (r > 0 && Z[idx - cols] - z > 0.06) edge++;
			if (r < rows - 1 && Z[idx + cols] - z > 0.06) edge++;
			if (c > 0 && Z[idx - 1] - z > 0.06) edge++;
			if (c < cols - 1 && Z[idx + 1] - z > 0.06) edge++;
			let s = L2[idx] * TONE[idx];
			if (edge) s *= edge > 1 ? 0.4 : 0.58;
			const rgb = RGB[idx];
			const q = Math.max(5, Math.min(56, Math.round((0.3 + 1.05 * s) * SHADE_Q) + ((rgb >> 16) + ((rgb >> 8) & 255) + (rgb & 255) > 690 ? 5 : 0)));
			const gl = 0.28 + s * 0.8;
			let ri = gl <= 0 ? 0 : gl >= 1 ? RAMP.length - 1 : Math.floor(gl * RAMP.length);
			if (xrayId && id !== xrayId && SELM[idx]) {
				// X-ray: the hidden part of the selected / lifted flower's silhouette
				// shows as a dotted accent outline through whatever covers it.
				const out =
					(c > 0 && !SELM[idx - 1]) || (c < cols - 1 && !SELM[idx + 1]) || (r > 0 && !SELM[idx - cols]) || (r < rows - 1 && !SELM[idx + cols]);
				if (out && ((c + r) & 1) === 0) {
					row[c] = { ch: ':', color: SELECT_HEX, kind: 'flower', rgb: SELECT_RGB };
					continue;
				}
			}
			// While a flower is lifted, the rest of the bouquet thins to ghost glyphs.
			if (liftId && id !== liftId) ri = ri > 1 ? 1 : 0;
			if (selId && id === selId) {
				// Selected flower: a crisp accent outline around its silhouette.
				const rim =
					(c > 0 && ID[idx - 1] !== id) ||
					(c < cols - 1 && ID[idx + 1] !== id) ||
					(r > 0 && ID[idx - cols] !== id) ||
					(r < rows - 1 && ID[idx + cols] !== id);
				if (rim) {
					row[c] = { ch: '#', color: SELECT_HEX, kind: 'flower', rgb: SELECT_RGB };
					continue;
				}
			}
			const cellOut: Cell = { ch: RAMP[ri], color: shadeRgbStr(rgb, q), kind: KIND_NAMES[KIND[idx]], rgb: shadedRgb(rgb, q), o: edge && KIND[idx] === KIND_FLOWER ? 1 : 0 };
			if (liftId && id !== liftId) cellOut.g = 1;
			row[c] = cellOut;
		}
	}
	const pickOn = opts.pick !== false;
	if (pickOn) {
		lastPick.cols = cols;
		lastPick.rows = rows;
		if (lastPick.id.length !== N) lastPick.id = new Uint16Array(N);
		lastPick.id.set(ID.subarray(0, N));
		for (let i = 0; i < N; i++) if (Z[i] === -Infinity) lastPick.id[i] = 0;
	}

	// Decoration overlays: gift-tag lettering and twinkling sparkles.
	if (decos.overlays.length && g > 0.2) {
		const proj = (px: number, py: number, pz: number) => {
			let wx = px;
			let wy = py;
			let wz = pz;
			if (swayAmt > 0 && wy > 0) {
				const si = Math.min(SWAY_N - 1, (wy * swayScale) | 0);
				wx += swayX[si];
				wz += swayZ[si];
			}
			const vx = wx * cy + wz * sy;
			let vz = -wx * sy + wz * cy;
			if (pitchOn) {
				const dy = wy - pivotY;
				wy = pivotY + dy * cpz - vz * spz;
				vz = dy * spz + vz * cpz;
			}
			const zc = camZ - vz;
			if (zc < 0.55) return null;
			const persp = CAM_FOCAL / zc;
			return { cx: ox + vx * persp * scale, cy: oy - wy * persp * sAsp, depth: vz };
		};
		const mark = (x: number, y: number, v: number) => {
			const xi = Math.round(x);
			const yi = Math.round(y);
			if (pickOn && xi >= 0 && yi >= 0 && xi < cols && yi < rows) lastPick.id[yi * cols + xi] = v;
		};
		const ovBias = opts.dress?.bow === 'drawn' ? 0.45 * Math.max(0, cy) : 0;
		for (const ov of decos.overlays) {
			if (ov.kind === 'text') {
				if (!ov.text) continue;
				const facing = -ov.normal.x * sy + ov.normal.z * cy;
				if (facing < 0.3) continue;
				const pr = proj(ov.at.x, ov.at.y, ov.at.z);
				if (!pr) continue;
				const L = ov.text.length;
				const x0 = Math.round(pr.cx - (L - 1) / 2);
				const yRow = Math.round(pr.cy);
				for (let k = 0; k < L; k++) {
					const ch = ov.text[k];
					if (ch === ' ') continue;
					plot(grid, Z, cols, rows, x0 + k, yRow, pr.depth + 0.02 + ovBias, ch, ov.color, 'flower');
					mark(x0 + k, yRow, DECO_SID + ov.index);
				}
			} else {
				for (let k = 0; k < ov.pts.length; k++) {
					const p = ov.pts[k];
					const pr = proj(p.x, p.y, p.z);
					if (!pr) continue;
					const tw = 0.5 + 0.5 * Math.sin(time * 4.2 + k * 1.7);
					const ch = tw > 0.8 ? '*' : tw > 0.4 ? '+' : '.';
					plot(grid, Z, cols, rows, pr.cx, pr.cy, pr.depth + 0.03 + ovBias, ch, shadeHex(ov.color, 0.75 + 0.35 * tw), 'sparkle');
				}
			}
		}
	}

	const showStars = opts.stars ?? opts.particles ?? false;
	if (showStars) drawStars(grid, Z, cols, rows, scene.seed, time);

	const particleFade = g >= 1 ? 1 : g >= 0.8 ? (g - 0.8) / 0.2 : 0;
	if (opts.particles && particleFade > 0) {
		let parts = particleCache.get(scene.seed);
		if (!parts) {
			parts = buildParticles(scene.seed, cols < 100 ? 14 : 22);
			particleCache.set(scene.seed, parts);
		}
		for (let i = 0; i < parts.length; i++) {
			if (i / parts.length > particleFade) continue;
			drawParticle(grid, Z, cols, rows, parts[i], time, cam);
		}
	}

	if (critters.length && critterIntro > 0) {
		drawCritters(grid, Z, cols, rows, scene, critters, critterIntro, yaw, time, opts.animateCritters ?? true, swayAmt, cam);
	}

	const heads = scene.flowers.map((f) => {
		let wx = f.base.x;
		let wz = f.base.z;
		if (swayAmt > 0 && f.base.y > 0) {
			const si = Math.min(SWAY_N - 1, (f.base.y * swayScale) | 0);
			wx += swayX[si];
			wz += swayZ[si];
		}
		const vx = wx * cy + wz * sy;
		let vz = -wx * sy + wz * cy;
		let wy = f.base.y;
		if (pitchOn) {
			const dy = wy - pivotY;
			wy = pivotY + dy * cpz - vz * spz;
			vz = dy * spz + vz * cpz;
		}
		const persp = CAM_FOCAL / Math.max(0.55, camZ - vz);
		return { cx: ox + vx * persp * scale, cy: oy - wy * persp * sAsp, depth: vz };
	});

	const decoHeads = decos.groups.map((grp) => {
		const o = grp.origin;
		const vx = o.x * cy + o.z * sy;
		let vz = -o.x * sy + o.z * cy;
		let wy = o.y;
		if (pitchOn) {
			const dy = wy - pivotY;
			wy = pivotY + dy * cpz - vz * spz;
			vz = dy * spz + vz * cpz;
		}
		const persp = CAM_FOCAL / Math.max(0.55, camZ - vz);
		return { cx: ox + vx * persp * scale, cy: oy - wy * persp * sAsp, depth: vz };
	});

	return {
		grid,
		heads,
		decoHeads,
		selBox: sc1 >= sc0 ? { c0: sc0, r0: sr0, c1: sc1 + 1, r1: sr1 + 1 } : undefined,
		cellWorld: 1 / Math.max(1e-3, scale * (CAM_FOCAL / camZ)),
		tips: scene.flowers.map((f) => ({ x: f.base.x, y: f.base.y, z: f.base.z })),
		plan,
		totalTicks: total,
		done,
		...(opts._depth ? { depth: Z.slice(), flowerDepth: flowerZ ?? undefined } : {}),
	};
}

/* --------------------------------------------------------------- export */

export type ColorRun = { text: string; color: string };

export type RenderedLine = { runs: ColorRun[] };

export function gridToRuns(grid: Grid): RenderedLine[] {
	return grid.map((row) => {
		const runs: ColorRun[] = [];
		let buf = '';
		let color = '';
		const flush = () => {
			if (!buf) return;
			runs.push({ text: buf, color: color || 'transparent' });
			buf = '';
		};
		for (const cell of row) {
			const ch = cell?.ch ?? ' ';
			const c = cell?.color ?? 'transparent';
			if (c !== color && buf) flush();
			color = c;
			buf += ch;
		}
		flush();
		return { runs };
	});
}

export function gridToPlainText(grid: Grid, letter?: Pick<Letter, 'note'>): string {
	const lines = grid.map((row) =>
		row
			.map((c) => (c && c.kind !== 'sparkle' ? c.ch : ' '))
			.join('')
			.trimEnd(),
	);
	while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
	while (lines.length && lines[0].trim() === '') lines.shift();
	const body = lines.join('\n');
	if (letter?.note?.trim()) {
		const note = letter.note.trim();
		const width = Math.max(...lines.map((l) => l.length), note.length);
		const pad = Math.max(0, Math.floor((width - note.length) / 2));
		return `${body}\n\n${' '.repeat(pad)}${note}\n`;
	}
	return body + '\n';
}


export type StemJoint = {
	id: import('./types').FlowerId;
	index: number;
	hx: number;
	hy: number;
	sx: number;
	sy: number;
	/** Grid-cell distance between projected stem tip and head base. */
	gap: number;
	/** Head has visible flower cells nearby. */
	visible: boolean;
	/** A stem/calyx cell sits at or just below the projected base (underside). */
	connected: boolean;
	/** Flower cells on the face above the base. */
	faceFlower: number;
	/** Stem cells painted on the face above the base (should stay low). */
	faceStem: number;
};

/**
 * After a render, report how tightly each stem meets its head in projected space.
 * Used to guarantee no floating petals.
 */
export function measureStemJoints(opts: RenderOptions): { joints: StemJoint[]; result: RenderResult } {
	const result = renderBouquet(opts);
	const cols = opts.cols ?? COLS;
	const rows = opts.rows ?? ROWS;
	const sp = opts.fill && opts.fill < 0.1 ? opts.fill : densityFor(cols) * (opts.focus ? 0.46 : 1);
	const { scene } = sceneFor(opts.flowers, sp, ribbonOf(opts.ribbon), opts.dress);
	const yaw = opts.yaw ?? 0;
	const cam = opts.focus
		? fitCamera(scene.headBounds.length ? scene.headBounds : scene.bounds, cols, rows, 0, true)
		: fitCamera(scene.bounds, cols, rows, (opts.critters?.length ?? 0) ? 0.12 : 0);
	const cy = Math.cos(yaw);
	const sy = Math.sin(yaw);
	const project = (x: number, y: number, z: number) => {
		const vx = x * cy + z * sy;
		const vz = -x * sy + z * cy;
		const zc = cam.camZ - vz;
		if (zc < 0.55) return null;
		const persp = CAM_FOCAL / zc;
		return { cx: cam.originX + vx * persp * cam.scale, cy: cam.originY - y * persp * cam.scale * cam.aspect };
	};
	const countKind = (x: number, y: number, dx0: number, dx1: number, dy0: number, dy1: number, want: string[]) => {
		let n = 0;
		for (let dy = dy0; dy <= dy1; dy++) {
			for (let dx = dx0; dx <= dx1; dx++) {
				const xi = Math.round(x + dx);
				const yi = Math.round(y + dy);
				if (yi < 0 || yi >= rows || xi < 0 || xi >= cols) continue;
				const k = result.grid[yi][xi]?.kind;
				if (k && want.includes(k)) n++;
			}
		}
		return n;
	};
	const kindsNear = (x: number, y: number, rad: number, want: string[]) =>
		countKind(x, y, -rad, rad, -rad, rad, want);
	/** Just below the projected base (larger row = lower on the screen). */
	const kindsNearBelow = (x: number, y: number, halfW: number, down: number, want: string[]) =>
		countKind(x, y, -halfW, halfW, 0, down, want);
	/** The bloom face sits above the base (smaller row). */
	const kindsNearAbove = (x: number, y: number, halfW: number, up: number, want: string[]) =>
		countKind(x, y, -halfW, halfW, -up, -1, want);
	const joints: StemJoint[] = [];
	for (let i = 0; i < scene.flowers.length; i++) {
		const inst = scene.flowers[i];
		const curve = scene.stems[i];
		if (!curve) continue;
		const head = project(inst.base.x, inst.base.y, inst.base.z);
		if (!head) continue;
		// Sample the last stretch of the stem; the closest projected point to the base is the joint.
		let best = Infinity;
		let sx = head.cx;
		let sy = head.cy;
		for (let s = 0; s <= 16; s++) {
			const t = 0.8 + 0.2 * (s / 16);
			const p = bez(curve, t);
			const pr = project(p.x, p.y, p.z);
			if (!pr) continue;
			const d = Math.hypot(pr.cx - head.cx, pr.cy - head.cy);
			if (d < best) {
				best = d;
				sx = pr.cx;
				sy = pr.cy;
			}
		}
		// The attachment sits at the underside of the head. A visible stalk should
		// appear along the last stretch of the stem or just below the base, never
		// as overpaint on the bloom face.
		const under = kindsNearBelow(head.cx, head.cy, 5, 7, ['stem', 'leaf']);
		let alongStem = 0;
		let alongFlower = 0;
		for (let s = 0; s <= 10; s++) {
			const t = 0.62 + 0.3 * (s / 10);
			const p = bez(curve, t);
			const pr = project(p.x, p.y, p.z);
			if (!pr) continue;
			const rad = cols < 80 ? 3 : 2;
			alongStem += kindsNear(pr.cx, pr.cy, rad, ['stem', 'leaf']);
			alongFlower += kindsNear(pr.cx, pr.cy, rad, ['flower']);
		}
		const faceFlower = kindsNearAbove(head.cx, head.cy, 3, 3, ['flower']);
		const faceStem = kindsNearAbove(head.cx, head.cy, 3, 3, ['stem']);
		const visible = kindsNearAbove(head.cx, head.cy, 5, 7, ['flower']) > (cols < 80 ? 3 : 8);
		// Hidden-by-petals is still connected in 3D: the tip sits on the base and
		// the last stretch is behind a closer bloom, not a geometric gap.
		const connected = under > 0 || alongStem > 0 || alongFlower > 0;
		joints.push({
			id: inst.id,
			index: i,
			hx: head.cx,
			hy: head.cy,
			sx,
			sy,
			gap: best,
			visible,
			connected,
			faceFlower,
			faceStem,
		});
	}
	return { joints, result };
}

export { TERMINAL_BG };
