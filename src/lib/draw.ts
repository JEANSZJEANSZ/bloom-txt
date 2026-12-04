import { TERMINAL_BG } from './palette';
import { INKS } from './palette';
import type { Grid } from './types';
import { inkFor, type InkAdjust } from './contrast';

/**
 * Stage background: '#rrggbb', whether it reads as light (for UI chrome), and
 * the contrast-safe ink mapping glyph colours go through on this backdrop.
 */
export type StageBg = { css: string; light: boolean; ink: InkAdjust; /** No vignette: the panel melts into a page of the same colour. */ flat?: boolean };

export function stageBg(hex?: string | null): StageBg {
	const h = hex && /^[0-9a-f]{6}$/i.test(hex) ? hex.toLowerCase() : TERMINAL_BG.slice(1);
	const v = parseInt(h, 16);
	const lum = (0.2126 * ((v >> 16) & 255) + 0.7152 * ((v >> 8) & 255) + 0.0722 * (v & 255)) / 255;
	return { css: `#${h}`, light: lum > 0.5, ink: inkFor(v) };
}

const FONT_STACK = '"IBM Plex Mono", "IBMPlexMono", ui-monospace, monospace';

export async function waitForFonts(): Promise<void> {
	if (typeof document === 'undefined' || !document.fonts?.ready) return;
	try {
		await document.fonts.ready;
	} catch {
		/* continue */
	}
}

export type DrawMetrics = {
	fontSize: number;
	lineHeight: number;
	charW: number;
	padX: number;
	padY: number;
	noteGap: number;
	width: number;
	height: number;
};

export function measureGrid(
	ctx: CanvasRenderingContext2D,
	cols: number,
	rows: number,
	cssWidth: number,
	note: string,
): DrawMetrics {
	const padX = Math.max(8, Math.round(cssWidth * 0.03));
	const padY = 12;
	const noteGap = note.trim() ? 26 : 8;
	const target = Math.max(40, cssWidth - padX * 2);
	let fontSize = 12;
	ctx.font = `${fontSize}px ${FONT_STACK}`;
	let charW = ctx.measureText('M').width || fontSize * 0.6;
	fontSize = fontSize * (target / Math.max(1, charW * cols));
	fontSize = Math.max(3.5, Math.min(28, fontSize));
	ctx.font = `${fontSize}px ${FONT_STACK}`;
	charW = ctx.measureText('M').width || fontSize * 0.6;
	const lineHeight = fontSize * 1.05;
	const width = Math.ceil(padX * 2 + charW * cols);
	const height = Math.ceil(padY * 2 + lineHeight * rows + noteGap);
	return { fontSize, lineHeight, charW, padX, padY, noteGap, width, height };
}

const batches = new Map<string, (number | string)[]>();

export function drawGrid(
	ctx: CanvasRenderingContext2D,
	grid: Grid,
	note: string,
	metrics: DrawMetrics,
	flicker = 1,
	bg: StageBg = stageBg(),
): void {
	const { fontSize, lineHeight, charW, padX, padY, width, height } = metrics;
	const rows = grid.length;
	const cols = grid[0]?.length ?? 0;

	ctx.fillStyle = bg.css;
	ctx.fillRect(0, 0, width, height);

	const g = ctx.createRadialGradient(
		width / 2,
		height / 2,
		Math.min(width, height) * 0.2,
		width / 2,
		height * 0.55,
		Math.max(width, height) * 0.7,
	);
	g.addColorStop(0, 'rgba(0,0,0,0)');
	g.addColorStop(1, bg.light ? 'rgba(0,0,0,0.12)' : 'rgba(0,0,0,0.28)');
	ctx.fillStyle = g;
	if (!bg.flat) ctx.fillRect(0, 0, width, height);

	ctx.save();
	ctx.globalAlpha = flicker;
	ctx.font = `${bg.ink.mode === 'paper' ? '600 ' : ''}${fontSize}px ${FONT_STACK}`;
	ctx.textBaseline = 'top';
	ctx.textAlign = 'left';

	// Paper mode: offset shadow, then tint / ink blocks (see paperPlan).
	const plan = bg.ink.mode === 'paper' ? paperPlan(grid, bg.ink) : null;
	const cellRect = (x: number, y: number) => {
		const x0 = Math.round((padX + x * charW) * 4) / 4;
		const x1 = Math.round((padX + (x + 1) * charW) * 4) / 4;
		const y0 = Math.round((padY + y * lineHeight) * 4) / 4;
		const y1 = Math.round((padY + (y + 1) * lineHeight) * 4) / 4;
		ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
	};
	if (plan) {
		for (let i = 0; i < plan.shadow.length; i++) {
			const s = plan.shadow[i];
			if (!s) continue;
			ctx.fillStyle = `rgba(90,70,54,${(SHADOW_ALPHA * s).toFixed(3)})`;
			cellRect(i % cols, (i / cols) | 0);
		}
		for (let i = 0; i < plan.block.length; i++) {
			if (plan.block[i] < 0) continue;
			ctx.fillStyle = hex6(plan.block[i]);
			cellRect(i % cols, (i / cols) | 0);
		}
	}
	// Batch by color: thousands of cells, but only a few hundred distinct shades.
	batches.clear();
	for (let y = 0; y < rows; y++) {
		const row = grid[y];
		for (let x = 0; x < cols; x++) {
			const cell = row[x];
			if (!cell) continue;
			const ink = plan ? hex6(plan.glyph[y * cols + x]) : bg.ink.css(cell.color);
			let b = batches.get(ink);
			if (!b) {
				b = [];
				batches.set(ink, b);
			}
			b.push(x, y, cell.ch);
		}
	}
	for (const [color, b] of batches) {
		ctx.fillStyle = color;
		for (let i = 0; i < b.length; i += 3) {
			ctx.fillText(b[i + 2] as string, padX + (b[i] as number) * charW, padY + (b[i + 1] as number) * lineHeight);
		}
	}

	if (note.trim()) {
		ctx.fillStyle = hex6(bg.ink.text(colorInt(INKS.note)));
		ctx.globalAlpha = flicker * 0.82;
		ctx.textAlign = 'center';
		ctx.fillText(note.trim(), width / 2, padY + rows * lineHeight + 8);
	}
	ctx.restore();
}

/* ------------------------------------------------------------------------
 * Fast path for dense grids: glyphs are rasterised once into alpha masks and
 * blitted into an ImageData with per-cell colour, instead of thousands of
 * fillText calls per frame. Each surface cell also gets a dim fill of its own
 * colour so petals read as solid shaded surfaces with ASCII texture on top.
 * --------------------------------------------------------------------- */

type GlyphAtlas = {
	key: string;
	cw: number;
	ch: number;
	masks: Map<string, Uint8Array>;
	canvas: HTMLCanvasElement;
	ctx: CanvasRenderingContext2D;
	fontPx: number;
	weight: number;
};

type FrameBuf = {
	key: string;
	canvas: HTMLCanvasElement;
	ctx: CanvasRenderingContext2D;
	img: ImageData;
	px: Uint32Array;
	bg: Uint32Array;
	w: number;
	h: number;
};

const atlases = new Map<string, GlyphAtlas>();
const frameBufs = new Map<string, FrameBuf>();
const hexInt = new Map<string, number>();

function colorInt(c: string): number {
	let v = hexInt.get(c);
	if (v === undefined) {
		v = c.startsWith('#') && c.length === 7 ? parseInt(c.slice(1), 16) : 0xdddddd;
		hexInt.set(c, v);
	}
	return v;
}

function getAtlas(fontPx: number, cw: number, ch: number, weight = 600): GlyphAtlas {
	const key = `${fontPx.toFixed(2)}|${cw}|${ch}|${weight}`;
	const hit = atlases.get(key);
	if (hit) return hit;
	if (atlases.size > 4) atlases.clear();
	const canvas = document.createElement('canvas');
	canvas.width = cw;
	canvas.height = ch;
	const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
	const made: GlyphAtlas = { key, cw, ch, masks: new Map(), canvas, ctx, fontPx, weight };
	atlases.set(key, made);
	return made;
}

function glyphMask(a: GlyphAtlas, glyph: string): Uint8Array {
	let m = a.masks.get(glyph);
	if (m) return m;
	const { ctx, cw, ch } = a;
	ctx.clearRect(0, 0, cw, ch);
	ctx.font = `${a.weight} ${a.fontPx}px ${FONT_STACK}`;
	ctx.textBaseline = 'middle';
	ctx.textAlign = 'center';
	ctx.fillStyle = '#fff';
	ctx.fillText(glyph, cw / 2, ch / 2 + 0.5);
	const data = ctx.getImageData(0, 0, cw, ch).data;
	m = new Uint8Array(cw * ch);
	for (let i = 0; i < m.length; i++) m[i] = data[i * 4 + 3];
	a.masks.set(glyph, m);
	return m;
}

function getFrameBuf(w: number, h: number, metrics: DrawMetrics, scale: number, tone: StageBg): FrameBuf {
	const key = `${w}x${h}|${metrics.width}x${metrics.height}|${tone.css}|${tone.flat ? 1 : 0}`;
	const hit = frameBufs.get(key);
	if (hit) return hit;
	if (frameBufs.size > 3) frameBufs.clear();
	const canvas = document.createElement('canvas');
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
	ctx.setTransform(scale, 0, 0, scale, 0, 0);
	ctx.fillStyle = tone.css;
	ctx.fillRect(0, 0, metrics.width, metrics.height);
	const g = ctx.createRadialGradient(
		metrics.width / 2,
		metrics.height / 2,
		Math.min(metrics.width, metrics.height) * 0.2,
		metrics.width / 2,
		metrics.height * 0.55,
		Math.max(metrics.width, metrics.height) * 0.7,
	);
	g.addColorStop(0, 'rgba(0,0,0,0)');
	g.addColorStop(1, tone.light ? 'rgba(0,0,0,0.12)' : 'rgba(0,0,0,0.28)');
	ctx.fillStyle = g;
	if (!tone.flat) ctx.fillRect(0, 0, metrics.width, metrics.height);
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	const bgImg = ctx.getImageData(0, 0, w, h);
	const bg = new Uint32Array(bgImg.data.buffer.slice(0));
	const img = ctx.createImageData(w, h);
	const made: FrameBuf = { key, canvas, ctx, img, px: new Uint32Array(img.data.buffer), bg, w, h };
	frameBufs.set(key, made);
	return made;
}

const FILL_KINDS = new Set(['flower', 'stem', 'leaf', 'critter']);

/**
 * Paper mode (light backdrops), per cell:
 *   - surface cells sit on a light tint of their colour, glyph in the vivid ink;
 *   - silhouette / seam cells: vivid ink block, glyph in a deeper same-hue rim
 *     ink that clears 3:1 on the paper (the crisp outline);
 *   - a soft warm-grey offset shadow falls on the paper under the bouquet.
 * `block` is -1 where the paper shows through.
 */
export type PaperPlan = { block: Int32Array; glyph: Int32Array; shadow: Float32Array; rim: Uint8Array; cols: number; rows: number };
export const SHADOW_RGB = 0x5a4636;
export const SHADOW_ALPHA = 0.1;
const SHADOW_TAPS: [number, number, number][] = [
	[1, 1, 1],
	[0, 1, 0.55],
	[1, 0, 0.55],
	[2, 1, 0.45],
	[1, 2, 0.45],
	[2, 2, 0.3],
];
export function isBlockCell(kind: string): boolean {
	return FILL_KINDS.has(kind);
}
export function paperPlan(grid: Grid, ink: InkAdjust): PaperPlan {
	const rows = grid.length;
	const cols = grid[0]?.length ?? 0;
	const N = rows * cols;
	const block = new Int32Array(N).fill(-1);
	const glyph = new Int32Array(N).fill(-1);
	const shadow = new Float32Array(N);
	const rim = new Uint8Array(N);
	const solid = (x: number, y: number) => {
		if (x < 0 || y < 0 || x >= cols || y >= rows) return false;
		const c = grid[y][x];
		return !!c && FILL_KINDS.has(c.kind) && !c.g;
	};
	for (let y = 0; y < rows; y++) {
		const row = grid[y];
		for (let x = 0; x < cols; x++) {
			const cell = row[x];
			const i = y * cols + x;
			if (!cell) continue;
			const src = cell.rgb ?? colorInt(cell.color);
			if (!FILL_KINDS.has(cell.kind) || cell.g) {
				glyph[i] = ink.rgb(src);
				continue;
			}
			const edge = cell.o === 1 || !solid(x - 1, y) || !solid(x + 1, y) || !solid(x, y - 1) || !solid(x, y + 1);
			if (edge) {
				rim[i] = 1;
				block[i] = ink.rgb(src);
				glyph[i] = ink.rim(src);
			} else {
				block[i] = ink.tint(src);
				glyph[i] = ink.rgb(src);
			}
		}
	}
	for (let y = 0; y < rows; y++) {
		for (let x = 0; x < cols; x++) {
			if (solid(x, y)) continue;
			let s = 0;
			for (const [dx, dy, w] of SHADOW_TAPS) if (w > s && solid(x - dx, y - dy)) s = w;
			shadow[y * cols + x] = s;
		}
	}
	return { block, glyph, shadow, rim, cols, rows };
}
const hex6 = (v: number) => `#${v.toString(16).padStart(6, '0')}`;

/**
 * Draw a dense grid via a glyph atlas. `pixelScale` is the backing-store scale
 * (device pixels per CSS pixel); it is capped so a frame stays cheap.
 */
export function drawGridFast(
	ctx: CanvasRenderingContext2D,
	grid: Grid,
	note: string,
	metrics: DrawMetrics,
	flicker = 1,
	pixelScale = 1,
	bg: StageBg = stageBg(),
): void {
	const { fontSize, lineHeight, charW, padX, padY, width, height } = metrics;
	const rows = grid.length;
	const cols = grid[0]?.length ?? 0;
	// Blit straight into the target when its backing store matches; otherwise
	// render at a capped resolution and scale it in.
	const direct =
		ctx.canvas.width === Math.round(width * pixelScale) && ctx.canvas.height === Math.round(height * pixelScale);
	const d = direct ? pixelScale : Math.max(1, Math.min(pixelScale, Math.sqrt(2.4e6 / Math.max(1, width * height))));
	const W = direct ? ctx.canvas.width : Math.max(1, Math.round(width * d));
	const H = direct ? ctx.canvas.height : Math.max(1, Math.round(height * d));
	const fb = getFrameBuf(W, H, metrics, d, bg);
	const ink = bg.ink;
	const plan = ink.mode === 'paper' ? paperPlan(grid, ink) : null;
	// Surface fill strength on dark stages: a dim fill of the cell's own colour.
	const fillK = 0.45;
	const shR = (SHADOW_RGB >> 16) & 255;
	const shG = (SHADOW_RGB >> 8) & 255;
	const shB = SHADOW_RGB & 255;
	const cw = Math.max(1, Math.ceil(charW * d));
	const chh = Math.max(1, Math.ceil(lineHeight * d));
	const a = getAtlas(fontSize * d, cw, chh, 600);
	const px = fb.px;
	px.set(fb.bg);
	const le = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

	for (let y = 0; y < rows; y++) {
		const row = grid[y];
		const y0 = Math.round((padY + y * lineHeight) * d);
		if (y0 >= H) break;
		const ySpan = Math.min(chh, Math.round((padY + (y + 1) * lineHeight) * d) - y0);
		for (let x = 0; x < cols; x++) {
			const cell = row[x];
			const sh = plan ? plan.shadow[y * cols + x] : 0;
			if (!cell && !sh) continue;
			const x0 = Math.round((padX + x * charW) * d);
			if (x0 >= W) continue;
			if (sh) {
				// Soft warm-grey offset shadow on the paper.
				const t = SHADOW_ALPHA * sh;
				const xE = Math.min(Math.round((padX + (x + 1) * charW) * d), W);
				const yE = Math.min(Math.round((padY + (y + 1) * lineHeight) * d), H);
				for (let yy = y0; yy < yE; yy++) {
					for (let o = yy * W + x0, oE = yy * W + xE; o < oE; o++) {
						const p = px[o];
						if (le) {
							const pr = p & 255;
							const pg = (p >> 8) & 255;
							const pb = (p >> 16) & 255;
							px[o] = (0xff000000 | (((pb + (shB - pb) * t) & 255) << 16) | (((pg + (shG - pg) * t) & 255) << 8) | ((pr + (shR - pr) * t) & 255)) >>> 0;
						} else {
							const pr = (p >>> 24) & 255;
							const pg = (p >> 16) & 255;
							const pb = (p >> 8) & 255;
							px[o] = ((((pr + (shR - pr) * t) & 255) << 24) | (((pg + (shG - pg) * t) & 255) << 16) | (((pb + (shB - pb) * t) & 255) << 8) | 0xff) >>> 0;
						}
					}
				}
			}
			if (!cell) continue;
			// Exact cell span: neighbours share an edge but never overlap, so
			// the surface fill is blended once per pixel (overlapping 1px
			// columns used to double-blend into shifting seams).
			const xSpan = Math.min(cw, Math.round((padX + (x + 1) * charW) * d) - x0);
			// Contrast-safe ink for this backdrop (identity on the default black).
			const i = y * cols + x;
			const blockRgb = plan ? plan.block[i] : -1;
			const rgb = plan ? (blockRgb >= 0 ? blockRgb : plan.glyph[i]) : ink.rgb(cell.rgb ?? colorInt(cell.color));
			const r = (rgb >> 16) & 255;
			const g = (rgb >> 8) & 255;
			const b = rgb & 255;
			const fill = !plan && FILL_KINDS.has(cell.kind) && !cell.g;
			const mask = glyphMask(a, cell.ch);
			// Paper mode: a block (tint or ink) with the glyph in its own ink on top.
			const block = blockRgb >= 0;
			const glyphRgb = plan ? plan.glyph[i] : rgb;
			const gr = (glyphRgb >> 16) & 255;
			const gg = (glyphRgb >> 8) & 255;
			const gb = glyphRgb & 255;
			const yMax = Math.min(ySpan, H - y0);
			const xMax = Math.min(xSpan, W - x0);
			for (let yy = 0; yy < yMax; yy++) {
				let o = (y0 + yy) * W + x0;
				let mo = yy * cw;
				for (let xx = 0; xx < xMax; xx++, o++, mo++) {
					const al = mask[mo];
					const p = px[o];
					let pr: number;
					let pg: number;
					let pb: number;
					if (le) {
						pr = p & 255;
						pg = (p >> 8) & 255;
						pb = (p >> 16) & 255;
					} else {
						pr = (p >>> 24) & 255;
						pg = (p >> 16) & 255;
						pb = (p >> 8) & 255;
					}
					if (block) {
						pr = r;
						pg = g;
						pb = b;
					} else if (fill) {
						pr = pr * (1 - fillK) + r * fillK;
						pg = pg * (1 - fillK) + g * fillK;
						pb = pb * (1 - fillK) + b * fillK;
					} else if (!al) continue;
					if (al) {
						const t = al / 255;
						pr += (gr - pr) * t;
						pg += (gg - pg) * t;
						pb += (gb - pb) * t;
					}
					px[o] = le
						? (0xff000000 | ((pb & 255) << 16) | ((pg & 255) << 8) | (pr & 255)) >>> 0
						: ((((pr & 255) << 24) | ((pg & 255) << 16) | ((pb & 255) << 8) | 0xff) >>> 0);
				}
			}
		}
	}
	ctx.save();
	if (direct) {
		ctx.putImageData(fb.img, 0, 0);
		if (flicker < 1) {
			ctx.fillStyle = bg.css;
			ctx.globalAlpha = 1 - flicker;
			ctx.fillRect(0, 0, width, height);
			ctx.globalAlpha = 1;
		}
	} else {
		fb.ctx.putImageData(fb.img, 0, 0);
		ctx.fillStyle = bg.css;
		ctx.fillRect(0, 0, width, height);
		ctx.globalAlpha = flicker;
		ctx.imageSmoothingEnabled = true;
		ctx.drawImage(fb.canvas, 0, 0, width, height);
	}
	if (note.trim()) {
		ctx.font = `${Math.max(9, Math.min(13, width / 70))}px ${FONT_STACK}`;
		ctx.textBaseline = 'top';
		ctx.fillStyle = hex6(bg.ink.text(colorInt(INKS.note)));
		ctx.globalAlpha = flicker * 0.82;
		ctx.textAlign = 'center';
		ctx.fillText(note.trim(), width / 2, padY + rows * lineHeight + 8);
	}
	ctx.restore();
}
