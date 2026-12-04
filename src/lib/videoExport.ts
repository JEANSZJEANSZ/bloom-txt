/**
 * "Save as video": a faithful 9:16 recording of the real receiver page,
 * from the moment the seal cracks to the last letter glyph and signature.
 *
 * The same pieces the page uses are driven offscreen with a fixed time step:
 * the glyph field backdrop, the FX layer (envelope tiles, burst, swirl that
 * assembles the bouquet, letters floating into place, petal rain), the
 * bouquet renderer + glyph-atlas drawer, the letter card and its fonts. A
 * virtual phone viewport (405×720 CSS px) is laid out like the page and
 * painted at 1080×1920 (720×1280 on phones). Sound is only the page's own
 * SFX (seal thud, whoosh, chimes, the 8-bit letter blips) — no song.
 * Recorded with canvas.captureStream + MediaRecorder; nothing leaves the device.
 */
import { drawGrid, drawGridFast, measureGrid, stageBg } from './draw';
import { CLASSIC_THEME, pageTheme } from './pageTheme';
import { DEFAULT_RIBBON } from './ribbon';
import { renderBouquet as render3d } from './render';
import { renderBouquet as renderRetro } from './renderRetro';
import { AUTO_YAW_SPEED, gridForDetail } from './motion';
import { DEFAULT_DETAIL, styleOf } from './look';
import { ICONS, type IconName } from './icons';
import { OCCASION_BY_ID } from './occasions';
import { paintOf, petalOf } from './palette';
import { envelopeArt } from './envelopeArt';
import { createFx, type LetterChar, type Target } from './giftFx';
import { createField } from './glyphField';
import { decodeFrame, graphemes, wordTokens } from './glyphs';
import type { Gift, Grid } from './types';

/* ------------------------------------------------------------ timeline */

/** Growth the bunch is assembled at (same as the receiver). */
export const G0 = 0.32;
export const FPS = 30;

export type VideoPlan = {
	crack: number;
	burst: number;
	assemble: number;
	stageShown: number;
	release: number;
	bloom: number;
	bloomDone: number;
	letterShown: number;
	dear: number;
	letterFly: number;
	letterSpread: number;
	letterDone: number;
	sign: number;
	finale: number;
	total: number;
};

/**
 * The receiver's sequence (RevealPage run()) as fixed times, in seconds from
 * the seal tap. `chars` = letter glyph count; `card` = whether a letter card
 * shows at all; `sign` = whether it has a signature.
 */
export function planVideo(chars: number, card: boolean, sign: boolean): VideoPlan {
	const crack = 0;
	const burst = 0.32;
	const assemble = burst + 0.45 + 0.6;
	// spread 1.25 + jitter 0.08 + longest flight 1.1 × 1.25
	const stageShown = assemble + 1.25 + 0.08 + 1.1 * 1.25;
	const release = stageShown + 0.26;
	const bloom = release + 0.35;
	const bloomDone = bloom + 3.6;
	let t = bloomDone + 0.5;
	const letterShown = t;
	const dear = card ? t + 0.08 + 0.7 : t;
	const letterFly = dear + 0.4;
	const letterSpread = chars ? Math.min(3.6, Math.max(1.4, chars * 0.016)) : 0;
	// last glyph: delay 0.15 + spread + jitter 0.12 + longest flight 1.55
	const letterDone = card ? (chars ? letterFly + 0.15 + letterSpread + 0.12 + 1.55 : dear + 0.9) : t;
	const signAt = card && sign ? letterDone : -1;
	t = card ? (sign ? letterDone + 0.8 : letterDone) + 0.4 : t;
	const finale = t;
	return {
		crack,
		burst,
		assemble,
		stageShown,
		release,
		bloom,
		bloomDone,
		letterShown,
		dear,
		letterFly,
		letterSpread,
		letterDone,
		sign: signAt,
		finale,
		total: finale + 2.4,
	};
}

/* ---------------------------------------------------------------- mime */

const MIME_PREFS = [
	// Video only: the recording carries no audio track at all.
	'video/mp4;codecs=avc1.42E01E',
	'video/mp4;codecs=avc1',
	'video/webm;codecs=vp9',
	'video/webm;codecs=vp8',
	'video/webm',
	// Last: an MP4 of unknown codecs (Chromium without H.264 writes VP9 in MP4).
	'video/mp4',
];

/** First recordable type: H.264 MP4 where possible (Safari / iOS, Chrome), else WebM. */
export function pickMime(isSupported: (t: string) => boolean): string | null {
	for (const t of MIME_PREFS) {
		try {
			if (isSupported(t)) return t;
		} catch {
			/* keep looking */
		}
	}
	return null;
}

export function extFor(mime: string): 'mp4' | 'webm' {
	return mime.startsWith('video/mp4') ? 'mp4' : 'webm';
}

export type VideoSupport = { ok: true; mime: string } | { ok: false; reason: string };

export function videoSupport(): VideoSupport {
	if (typeof window === 'undefined') return { ok: false, reason: 'no browser' };
	const MR = (window as unknown as { MediaRecorder?: typeof MediaRecorder }).MediaRecorder;
	const c = document.createElement('canvas') as HTMLCanvasElement & { captureStream?: unknown };
	if (!MR || typeof c.captureStream !== 'function') return { ok: false, reason: 'This browser can’t record video. Try Safari or Chrome, or save the PNG.' };
	const mime = pickMime((t) => MR.isTypeSupported(t));
	if (!mime) return { ok: false, reason: 'This browser can’t record video in a format we can share.' };
	return { ok: true, mime };
}

/** Output size: 1080×1920 on desktops, 720×1280 on phones / tablets to keep it smooth. */
export function videoSize(light: boolean): { w: number; h: number } {
	return light ? { w: 720, h: 1280 } : { w: 1080, h: 1920 };
}

/* ---------------------------------------------------------- the scene */

/** The virtual phone viewport the page is laid out in (CSS px, 9:16). */
export const VW = 405;
export const VH = 720;
const MONO = '"IBM Plex Mono", ui-monospace, "Cascadia Code", monospace';
const SERIF = '"Fraunces", "Times New Roman", serif';
const PAPER = '#f1e9dc';
const INK = '#14110f';
const ORANGE = '#ff5b2e';
const ACID = '#d7ff3d';

const iconPaths = new Map<IconName, { p: Path2D; fill: boolean }[]>();
/** Draw a UI icon (see icons.ts) centred on (x, y), `size` px square, in `color`. No-op where Path2D is missing (node tests). */
export function drawIcon(ctx: CanvasRenderingContext2D, name: IconName, x: number, y: number, size: number, color: string) {
	if (typeof Path2D === 'undefined') return;
	let shapes = iconPaths.get(name);
	if (!shapes) {
		shapes = ICONS[name].map((s) => (typeof s === 'string' ? { p: new Path2D(s), fill: false } : { p: new Path2D(s.d), fill: true }));
		iconPaths.set(name, shapes);
	}
	const k = size / 16;
	ctx.save();
	ctx.translate(x - size / 2, y - size / 2);
	ctx.scale(k, k);
	ctx.strokeStyle = color;
	ctx.fillStyle = color;
	ctx.lineWidth = 1.5;
	ctx.lineCap = 'round';
	ctx.lineJoin = 'round';
	for (const s of shapes) {
		if (s.fill) ctx.fill(s.p);
		ctx.stroke(s.p);
	}
	ctx.restore();
}
const BAR_H = 52;
const SIDE = 16;

const clamp01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x);
const easeOut = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
const easeBack = (x: number) => {
	const t = clamp01(x);
	const c1 = 1.70158;
	return 1 + (c1 + 1) * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

/** Fonts the page uses, loaded before the first frame so canvas text matches. */
export async function loadVideoFonts(): Promise<void> {
	if (typeof document === 'undefined' || !document.fonts) return;
	const specs = [`600 12px ${MONO}`, `400 12px ${MONO}`, `italic 500 36px ${SERIF}`, `italic 400 24px ${SERIF}`, `400 16px ${SERIF}`];
	try {
		await Promise.race([Promise.all(specs.map((f) => document.fonts.load(f))), new Promise((r) => setTimeout(r, 2500))]);
	} catch {
		/* system fallbacks */
	}
}

type Ctx = CanvasRenderingContext2D;

function spacing(ctx: Ctx, em: number, size: number) {
	const c = ctx as Ctx & { letterSpacing?: string };
	if ('letterSpacing' in c) c.letterSpacing = `${(em * size).toFixed(2)}px`;
}

/* ------------------------------------------------------- letter card */

export type CardLayout = {
	w: number;
	h: number;
	pad: number;
	headerY: number;
	dearY: number;
	ink: { x: number; y: number; w: number; h: number };
	chars: LetterChar[];
	inkFont: string;
	signY: number;
	footerY: number;
};

const INK_SIZE = 16.32;
const INK_LH = INK_SIZE * 1.75;
const DEAR_SIZE = 25.6;
const SIGN_SIZE = 20.8;

/** Lay the letter out like FloatLetter's DOM: same paddings, fonts, wrapping and gaps. */
export function layoutCard(ctx: Ctx, message: string, w: number, hasSign: boolean): CardLayout {
	const pad = 17.6;
	const b = 3;
	const innerW = w - 2 * b - 2 * pad;
	const headerY = b + pad;
	const dearY = headerY + 32 + 16;
	const inkY = dearY + DEAR_SIZE * 1.1 + 12.8;
	const inkFont = `normal 400 ${INK_SIZE}px ${SERIF}`;
	ctx.font = inkFont;
	const chars: LetterChar[] = [];
	let y = 0;
	const width = (s: string) => ctx.measureText(s).width;
	if (message) {
		for (const para of message.split('\n')) {
			const toks = wordTokens(para);
			if (!toks.length) {
				y += INK_SIZE * 0.9;
				continue;
			}
			// Lines are lists of tokens: words (graphemes, drawn) and spaces.
			const lines: { text: string; word: boolean }[][] = [[]];
			const lineText = () => lines[lines.length - 1].map((t) => t.text).join('');
			const push = (t: { text: string; word: boolean }) => lines[lines.length - 1].push(t);
			const newLine = () => {
				const cur = lines[lines.length - 1];
				while (cur.length && !cur[cur.length - 1].word) cur.pop();
				lines.push([]);
			};
			for (const tk of toks) {
				if (tk.space) {
					if (lines[lines.length - 1].length) push({ text: tk.text, word: false });
					continue;
				}
				if (width(lineText() + tk.text) <= innerW || !lines[lines.length - 1].some((t) => t.word)) {
					if (width(lineText() + tk.text) <= innerW) {
						push({ text: tk.text, word: true });
						continue;
					}
				} else {
					newLine();
					if (width(tk.text) <= innerW) {
						push({ text: tk.text, word: true });
						continue;
					}
				}
				// Longer than a line: break anywhere (overflow-wrap: anywhere).
				for (const g of graphemes(tk.text)) {
					if (width(lineText() + g) > innerW && lines[lines.length - 1].length) newLine();
					push({ text: g, word: true });
				}
			}
			for (const ln of lines) {
				let s = '';
				for (const t of ln) {
					if (t.word) {
						for (const g of graphemes(t.text)) {
							if (g.trim()) chars.push({ x: width(s), y: y + INK_LH / 2, ch: g });
							s += g;
						}
					} else s += t.text;
				}
				y += INK_LH;
			}
		}
	}
	const inkH = message ? y : 0;
	let bottom = inkY + inkH;
	const signY = bottom + 17.6;
	if (hasSign) bottom = signY + SIGN_SIZE * 1.2;
	const footerY = bottom + 12.8;
	const h = footerY + 16.8 + 19.2 + b;
	return { w, h, pad, headerY, dearY, ink: { x: b + pad, y: inkY, w: innerW, h: inkH }, chars, inkFont, signY, footerY };
}

/* ---------------------------------------------------------- recorder */

export type RecordStats = { frames: number; slow: number; worstMs: number; totalMs: number };
export type RecordHandle = { done: Promise<Blob>; cancel: () => void; mime: string; duration: number; fps: number; stats: RecordStats };

export function recordGiftVideo(gift: Gift, o: { light?: boolean; mime: string; onprogress?: (u: number) => void }): RecordHandle {
	const { w: W, h: H } = videoSize(!!o.light);
	const dpr = W / VW;
	const canvas = document.createElement('canvas');
	canvas.width = W;
	canvas.height = H;
	const ctx = canvas.getContext('2d')!;

	const letter = gift.letter;
	const toName = letter.to?.trim() ?? '';
	const fromName = letter.from?.trim() ?? '';
	const message = letter.message ?? '';
	const hasCard = Boolean(message || toName || fromName);
	const titleFull = toName ? `For ${toName}` : 'For you';
	const occ = OCCASION_BY_ID[letter.occasion] ?? OCCASION_BY_ID.love;
	// Backdrop-driven page theme, as on the receiver page (null = classic look).
	const th = pageTheme(gift.bg);
	const TH = th ?? CLASSIC_THEME;
	const tone = th ? { ...stageBg(gift.bg ?? ''), flat: true } : stageBg(gift.bg ?? '');
	const look = styleOf(gift.style);
	const flowers = gift.flowers ?? [];

	/* ---- layout (page coordinates, CSS px) ---- */
	const titleTop = 64;
	const gridTop = titleTop + 36.8 * 0.95 + 17.6;
	const stageX = SIDE;
	const stageW = VW - SIDE * 2;
	const stageY = gridTop;
	const hostW = stageW - 6;
	const stageCv = document.createElement('canvas');
	const sctx = stageCv.getContext('2d')!;
	const next = gridForDetail(gift.detail ?? DEFAULT_DETAIL, VW, VH, look);
	const maxCanvasH = Math.max(VH * 0.45, Math.min(VH * 0.78, VH - 164));
	const fitCols = (w: number) => {
		const fit = (w - 24) / (next.cols * 3.5 * 0.6);
		if (fit < 1) {
			next.rows = Math.max(18, Math.floor(next.rows * fit));
			next.cols = Math.max(40, Math.floor(next.cols * fit));
		}
	};
	let cssW = hostW;
	fitCols(cssW);
	let m = measureGrid(sctx, next.cols, next.rows, cssW, letter.note);
	for (let k = 0; k < 3 && m.height > maxCanvasH; k++) {
		cssW = Math.max(110, Math.floor(cssW * (maxCanvasH / m.height)));
		fitCols(cssW);
		m = measureGrid(sctx, next.cols, next.rows, cssW, letter.note);
	}
	const cols = next.cols;
	const rows = next.rows;
	stageCv.width = Math.round(m.width * dpr);
	stageCv.height = Math.round(m.height * dpr);
	const BAR = 38;
	const canvasX = stageX + 3 + (hostW - m.width) / 2;
	const canvasY = stageY + 3 + BAR + 4;
	const stageH = 3 + BAR + 4 + m.height + 4 + 28 + 3;
	const letterY = stageY + stageH + 38.4;
	const card = layoutCard(ctx, message, stageW, !!fromName);
	const plan = planVideo(card.chars.length, hasCard, !!fromName);
	const T = plan.total;

	/* ---- gate layout (fixed) ---- */
	const narrow = VW < 560;
	const eCols = narrow ? 32 : 44;
	const eRows = narrow ? 16 : 19;
	const byW = (Math.min(VW - 48, 660) - 12) / (eCols + 1);
	const byH = Math.max(120, VH - 330) / (eRows + 1) / 1.72;
	const ecw = Math.max(5.5, Math.min(14.5, byW, byH));
	const ech = Math.round(ecw * 1.72 * 10) / 10;
	const envW = Math.round(ecw * (eCols + 1));
	const envH = Math.round(ech * (eRows + 1));
	const gateTitleSize = Math.min(38.4, fitSize(ctx, titleFull, `italic 500 {s}px ${SERIF}`, 38.4, VW - 32));
	const gTitleH = gateTitleSize * 0.95;
	const ctaH = 14.72 * 1.25 + 25.6 + 6;
	const hintH = 11.2 * 1.8;
	const gap = 14.4;
	const gateH = 17 + gap + gTitleH + gap + (envH + 9.6) + gap + ctaH + gap + hintH;
	const gTop = Math.max(51.2, (VH - gateH) / 2);
	const incomingY = gTop;
	const gTitleY = incomingY + 17 + gap;
	const envY = gTitleY + gTitleH + gap + 6.4;
	const envX = (VW - envW) / 2;
	const ctaY = envY + envH + 3.2 + gap;
	const hintY = ctaY + ctaH + gap;
	const titleSize = Math.min(36.8, fitSize(ctx, titleFull, `italic 500 {s}px ${SERIF}`, 36.8, VW - 32));

	/* ---- the page's own moving parts, offscreen ---- */
	const fieldCv = document.createElement('canvas');
	let scroll = 0;
	const field = createField(fieldCv, {
		manual: { w: VW, h: VH, dpr: Math.min(dpr, 2), scrollY: () => scroll },
		colors: () => (th && barT >= 0 ? { ink: th.fgFaint, hot: th.accent, hot2: th.hl } : null),
	});
	field.setIntensity(0.85);
	const fxCv = document.createElement('canvas');
	const fx = createFx(fxCv, { manual: { w: VW, h: VH, dpr } });
	fx.setAnchor('env', () => new DOMRect(envX, envY, envW, envH));
	fx.setAnchor('stage', () => new DOMRect(canvasX, canvasY - scroll, m.width, m.height));
	fx.setAnchor('letter', () => new DOMRect(SIDE + card.ink.x, letterY + card.ink.y - scroll, card.ink.w, card.ink.h));
	let barOn = false;
	fx.setClipTop(() => (barOn ? 46 : 0));
	fx.envelope(envelopeArt(toName, fromName, eCols, eRows), ecw, ech);
	// Let the envelope settle into place (it bobs gently at rest).
	for (let i = 0; i < 3; i++) fx.step(1 / FPS);

	/* ---- the bouquet ---- */
	let growth = G0;
	let yaw = 0.35;
	let vel = 0;
	let kickV = 0;
	let stime = 0;
	let held = true;
	let grownAt = -1;
	let growAnim: { from: number; t0: number; dur: number } | null = null;
	const ribbon = gift.ribbon ?? DEFAULT_RIBBON;
	const renderOpts = (g: number, still: boolean) => ({
		flowers,
		critters: gift.critters,
		critterIntro: g >= 1 ? (grownAt < 0 ? 0 : Math.min(1, (stime - grownAt) / 0.85)) : 0,
		animateCritters: true,
		growth: g,
		complete: g >= 1,
		yaw,
		pitch: 0,
		zoom: 1 + kickV,
		time: stime,
		sway: !still,
		particles: !still && g >= 1,
		cols,
		rows,
		ribbon,
		dress: gift.dress,
		...(still ? { pick: false } : {}),
	});
	const render = (g: number, still = false): Grid =>
		(look === 'retro' ? renderRetro(renderOpts(g, still) as never) : render3d(renderOpts(g, still) as never)).grid;
	const snapshot = (g: number): Target[] => {
		const grid = render(g, true);
		const out: Target[] = [];
		for (let r = 0; r < grid.length; r++)
			for (let c = 0; c < grid[r].length; c++) {
				const cell = grid[r][c];
				if (!cell || cell.ch === ' ') continue;
				out.push({ x: m.padX + c * m.charW + m.charW / 2, y: m.padY + r * m.lineHeight + m.lineHeight / 2, ch: cell.ch, color: tone.ink.css(cell.color) });
			}
		return out;
	};
	let bloomSources: Target[] = [];
	const bouquetSource = () => {
		if (!bloomSources.length) return { x: VW * Math.random(), y: -20, color: ORANGE };
		const t = bloomSources[(Math.random() * bloomSources.length) | 0];
		return { x: canvasX + t.x, y: canvasY - scroll + t.y, color: t.color };
	};
	const petalColors = () => {
		const out = new Set<string>();
		for (const f of flowers) {
			const p = petalOf(paintOf(f));
			if (p) out.add(p.bright);
		}
		return [...out, ORANGE, ACID, PAPER];
	};

	/* ---- silent: the video has no audio track and plays no sound ---- */
	const ping = (_k: string, _pitch = 1) => {
		void _k;
		void _pitch;
	};
	let lastBlip = -1;
	let blipStep = 0.3;
	let sceneT = 0;
	const landBlip = (_i: number, ch: string) => {
		if (!ch.trim()) return;
		const t = sceneT * 1000;
		if (t - lastBlip < 85) return;
		if (t - lastBlip < 160 && Math.random() < 0.45) return;
		lastBlip = t;
		blipStep = Math.max(0, Math.min(0.99, blipStep + (Math.random() - 0.5) * 0.36));
		ping('blip', blipStep);
	};

	/* ---- timeline events ---- */
	let phase: 'opening' | 'bloom' | 'letter' | 'keep' = 'opening';
	let gateFade0 = 0;
	let barT = -1;
	let titleT = -1;
	let stageShownT = -1;
	let letterT = -1;
	let dearT = -1;
	let signT = -1;
	let scrollTarget = 0;
	let follow = false;
	const dearG = graphemes(toName ? `Dear ${toName},` : 'Hello you,');
	const signG = graphemes(fromName ? `— ${fromName}` : '');
	const titleG = graphemes(titleFull);
	const dearSeed = (Math.random() * 20) | 0;
	const signSeed = (Math.random() * 20) | 0;
	const centerTarget = (top: number, height: number) => {
		const avail = VH - BAR_H;
		const want = height + 20 <= avail ? BAR_H + (avail - height) / 2 : BAR_H + 10;
		return Math.max(0, top - want);
	};
	const events: [number, () => void][] = [
		[plan.crack, () => {
			ping('thud');
			field.setIntensity(1);
			void fx.crack();
			gateFade0 = 0;
		}],
		[plan.burst, () => {
			fx.burst();
			ping('whoosh');
			field.setIntensity(0.55);
			barOn = true;
			barT = sceneT;
			titleT = sceneT;
			scrollTarget = centerTarget(stageY, stageH);
		}],
		[plan.burst + 0.45, () => {
			fx.setAttractor(() => ({ x: canvasX + m.width / 2, y: canvasY - scroll + m.height * 0.45 }));
		}],
		[plan.assemble, () => {
			if (!flowers.length) return;
			void fx.assemble(snapshot(G0), { anchor: 'stage', size: m.fontSize, spread: 1.25, flight: 1.1, maxParticles: o.light ? 1100 : 2400, from: 'swirl' });
		}],
		[plan.stageShown, () => {
			fx.setAttractor(null);
			stageShownT = sceneT;
		}],
		[plan.release, () => {
			fx.fadeAll(420);
			held = false;
		}],
		[plan.bloom, () => {
			phase = 'bloom';
			scrollTarget = centerTarget(stageY, stageH);
			growAnim = { from: growth, t0: stime, dur: 3.6 };
		}],
		[plan.bloomDone, () => {
			growth = 1;
			growAnim = null;
			bloomSources = snapshot(1).filter((t) => !/[|/\\]/.test(t.ch));
			kickV = 0.07;
			ping('chime');
		}],
	];
	if (hasCard) {
		events.push(
			[plan.letterShown, () => {
				phase = 'letter';
				letterT = sceneT;
				field.setIntensity(0.32);
				scrollTarget = centerTarget(letterY, card.h);
			}],
			[plan.dear, () => (dearT = sceneT)],
			[plan.letterFly, () => {
				if (!card.chars.length) return;
				follow = true;
				void fx.letter(card.chars, { anchor: 'letter', font: card.inkFont, color: INK, sources: bouquetSource, onland: landBlip });
			}],
		);
		if (plan.sign >= 0) events.push([plan.sign, () => (signT = sceneT)]);
	}
	events.push([plan.finale, () => {
		phase = 'keep';
		field.setIntensity(0.6);
		fx.rain(petalColors(), 40, 4.5);
		ping('chime', 1.5);
	}]);
	events.sort((a, b) => a[0] - b[0]);
	let ev = 0;

	/* ---- backdrop (fixed): the page's gradient + dot grid ---- */
	const bgCv = document.createElement('canvas');
	bgCv.width = W;
	bgCv.height = H;
	{
		const b = bgCv.getContext('2d')!;
		b.fillStyle = '#0e0c0b';
		b.fillRect(0, 0, W, H);
		// radial-gradient(120% 80% at 50% 0%, #1d1815 0%, #0e0c0b 60%)
		b.save();
		b.translate(W / 2, 0);
		b.scale(1.2 * W, 0.8 * H);
		const g = b.createRadialGradient(0, 0, 0, 0, 0, 1);
		g.addColorStop(0, '#1d1815');
		g.addColorStop(0.6, '#0e0c0b');
		g.addColorStop(1, '#0e0c0b');
		b.fillStyle = g;
		b.fillRect(-1, 0, 2, 2);
		b.restore();
		b.fillStyle = 'rgba(241,233,220,0.07)';
		const step = 22 * dpr;
		for (let y = step / 2 - 10 * dpr; y < H; y += step) for (let x = 1 * dpr; x < W; x += step) b.fillRect(x, y + 10 * dpr, dpr, dpr);
	}

	/* ---- themed backdrop page (fades in as the seal breaks) ---- */
	let bgTh: HTMLCanvasElement | null = null;
	if (th) {
		bgTh = document.createElement('canvas');
		bgTh.width = W;
		bgTh.height = H;
		const b = bgTh.getContext('2d')!;
		b.fillStyle = th.bg;
		b.fillRect(0, 0, W, H);
		b.save();
		b.translate(W / 2, 0);
		b.scale(1.2 * W, 0.8 * H);
		const g = b.createRadialGradient(0, 0, 0, 0, 0, 1);
		g.addColorStop(0, th.bgHi);
		g.addColorStop(0.6, th.bg);
		g.addColorStop(1, th.bg);
		b.fillStyle = g;
		b.fillRect(-1, 0, 2, 2);
		b.restore();
		b.fillStyle = th.dot;
		const step = 22 * dpr;
		for (let y = step / 2 - 10 * dpr; y < H; y += step) for (let x = 1 * dpr; x < W; x += step) b.fillRect(x, y + 10 * dpr, dpr, dpr);
	}

	/* ---- painting ---- */
	const text = (s: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = 'left', ls = 0, size = 12) => {
		ctx.font = font;
		ctx.textAlign = align;
		spacing(ctx, ls, size);
		ctx.fillStyle = color;
		ctx.fillText(s, x, y);
		spacing(ctx, 0, size);
	};

	const paintStage = () => {
		if (th) {
			// Themed: the panel is part of the page, a quiet frame only.
			ctx.fillStyle = tone.css;
			ctx.fillRect(stageX, stageY, stageW, stageH);
			ctx.strokeStyle = th.frame;
			ctx.lineWidth = 1.5;
			ctx.strokeRect(stageX + 0.75, stageY + 0.75, stageW - 1.5, stageH - 1.5);
			ctx.setLineDash([3, 3]);
			ctx.beginPath();
			ctx.moveTo(stageX + 3, stageY + 3 + BAR);
			ctx.lineTo(stageX + stageW - 3, stageY + 3 + BAR);
			ctx.lineWidth = 1;
			ctx.stroke();
			ctx.setLineDash([]);
		} else {
			ctx.fillStyle = ORANGE;
			ctx.fillRect(stageX + 6, stageY + 6, stageW, stageH);
			ctx.fillStyle = tone.css;
			ctx.fillRect(stageX, stageY, stageW, stageH);
			ctx.fillStyle = INK;
			ctx.fillRect(stageX + 3, stageY + 3, stageW - 6, BAR);
			ctx.strokeStyle = INK;
			ctx.lineWidth = 3;
			ctx.strokeRect(stageX + 1.5, stageY + 1.5, stageW - 3, stageH - 3);
		}
		// bar: live dot, label, the little view buttons
		ctx.globalAlpha = Math.floor(sceneT / 0.8) % 2 ? 0.25 : 1;
		ctx.fillStyle = TH.accent;
		ctx.beginPath();
		ctx.arc(stageX + 3 + 11.2 + 3.5, stageY + 3 + BAR / 2, 3.5, 0, Math.PI * 2);
		ctx.fill();
		ctx.globalAlpha = 1;
		ctx.textBaseline = 'middle';
		const label = (toName ? `bouquet.txt — for ${toName}` : 'bouquet.txt').toUpperCase();
		const btnW = 30.4;
		const btnsW = btnW * 4 + 4 * 3;
		ctx.save();
		ctx.beginPath();
		ctx.rect(stageX + 25, stageY, stageW - 25 - btnsW - 20, BAR + 6);
		ctx.clip();
		text(label, stageX + 3 + 11.2 + 7 + 8, stageY + 3 + BAR / 2, `400 10.88px ${MONO}`, th ? th.fgSoft : ACID, 'left', 0.14, 10.88);
		ctx.restore();
		const bx0 = stageX + stageW - 3 - 6.4 - btnsW;
		(['pause', 'minus', 'plus', 'rotate-ccw'] as IconName[]).forEach((g, i) => {
			const bx = bx0 + i * (btnW + 4);
			const by = stageY + 3 + (BAR - 27.2) / 2;
			ctx.strokeStyle = th ? th.glassLine : 'rgba(241,233,220,0.35)';
			ctx.lineWidth = 1.5;
			ctx.strokeRect(bx + 0.75, by + 0.75, btnW - 1.5, 27.2 - 1.5);
			drawIcon(ctx, g, bx + btnW / 2, by + 13.6, 14, th ? th.fg : PAPER);
		});
		// the bouquet
		const a = stageShownT < 0 ? 0 : clamp01((sceneT - stageShownT) / 0.35);
		if (a > 0) {
			const grid = render(growth);
			if (look === 'retro') {
				sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
				drawGrid(sctx, grid, letter.note, m, 1, tone);
			} else drawGridFast(sctx, grid, letter.note, m, 1, dpr, tone);
			ctx.globalAlpha = a;
			ctx.drawImage(stageCv, canvasX, canvasY, m.width, m.height);
			ctx.globalAlpha = 1;
		}
		const capY = canvasY + m.height + 4 + 14;
		ctx.save();
		ctx.beginPath();
		ctx.rect(stageX + 3, capY - 14, stageW - 6, 28);
		ctx.clip();
		text('DRAG TO TURN · PINCH OR ± TO ZOOM · DOUBLE-TAP TO RESET', VW / 2, capY, `400 9.92px ${MONO}`, th ? th.fgFaint : tone.light ? 'rgba(20,17,15,0.55)' : 'rgba(241,233,220,0.45)', 'center', 0.12, 9.92);
		ctx.restore();
	};

	const paintCard = () => {
		if (letterT < 0) return;
		const u = sceneT - letterT;
		const a = clamp01(u / 0.5);
		const off = 16 * (1 - easeBack(u / 0.6));
		const x = SIDE + off;
		const y = letterY + off;
		ctx.globalAlpha = a;
		ctx.fillStyle = TH.accent;
		ctx.fillRect(x + 6, y + 6, card.w, card.h);
		ctx.fillStyle = TH.card;
		ctx.fillRect(x, y, card.w, card.h);
		ctx.strokeStyle = TH.cardInk;
		ctx.lineWidth = 3;
		ctx.strokeRect(x + 1.5, y + 1.5, card.w - 3, card.h - 3);
		// header: No.01 chip, occasion, stamp
		ctx.textBaseline = 'middle';
		const hy = y + card.headerY + 16;
		ctx.font = `400 10.88px ${MONO}`;
		spacing(ctx, 0.16, 10.88);
		const chipW = ctx.measureText('NO.01').width + 12.8;
		spacing(ctx, 0, 10.88);
		ctx.fillStyle = TH.cardInk;
		ctx.fillRect(x + 3 + card.pad, hy - 9, chipW, 18);
		text('NO.01', x + 3 + card.pad + 6.4, hy, `400 10.88px ${MONO}`, TH.card, 'left', 0.16, 10.88);
		text(occ.greeting.toUpperCase(), x + 3 + card.pad + chipW + 9.6, hy, `400 10.88px ${MONO}`, darker(occ.hue, 0.85), 'left', 0.16, 10.88);
		ctx.save();
		ctx.translate(x + card.w - 3 - card.pad - 16, hy);
		ctx.rotate((6 * Math.PI) / 180);
		ctx.fillStyle = ACID;
		ctx.fillRect(-16, -16, 32, 32);
		ctx.setLineDash([4, 3]);
		ctx.lineWidth = 2;
		ctx.strokeStyle = TH.cardInk;
		ctx.strokeRect(-15, -15, 30, 30);
		ctx.setLineDash([]);
		drawIcon(ctx, 'flower', 0, 0, 18, INK);
		ctx.restore();
		// Dear …
		if (dearT >= 0) {
			const du = clamp01((sceneT - dearT) / 0.9);
			const s = decodeFrame(dearG, du, dearSeed + ((du * 30) | 0));
			ctx.textBaseline = 'middle';
			text(s, x + 3 + card.pad, y + card.dearY + (DEAR_SIZE * 1.1) / 2, `italic 400 ${DEAR_SIZE}px ${SERIF}`, TH.cardInk, 'left', -0.02, DEAR_SIZE);
		}
		// — signature
		if (signT >= 0 && signG.length) {
			const su = clamp01((sceneT - signT) / 0.8);
			const s = decodeFrame(signG, su, signSeed + ((su * 30) | 0));
			text(s, x + card.w - 3 - card.pad, y + card.signY + SIGN_SIZE * 0.6, `italic 400 ${SIGN_SIZE}px ${SERIF}`, TH.cardInk, 'right', 0, SIGN_SIZE);
		}
		ctx.save();
		ctx.beginPath();
		ctx.rect(x + 3 + card.pad, y + card.footerY, card.w - 6 - card.pad * 2, 18);
		ctx.clip();
		text('· · · · · · · · · · · · · · · · · · · · · · · · ·', x + 3 + card.pad, y + card.footerY + 8.4, `400 11.2px ${MONO}`, th ? th.fgFaint : 'rgba(20,17,15,0.35)');
		ctx.restore();
		ctx.globalAlpha = 1;
	};

	const paintGate = () => {
		const a = 1 - clamp01((sceneT - gateFade0) / 0.7);
		if (a <= 0) return;
		ctx.globalAlpha = a;
		ctx.save();
		ctx.translate(VW / 2, VH * 0.45);
		ctx.scale(0.9 * VW, 0.7 * VH);
		const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
		g.addColorStop(0, 'rgba(29,24,21,0.4)');
		g.addColorStop(1, 'rgba(14,12,11,0.92)');
		ctx.fillStyle = g;
		ctx.fillRect(-2, -2, 4, 4);
		ctx.restore();
		ctx.textBaseline = 'middle';
		ctx.font = `400 10.88px ${MONO}`;
		spacing(ctx, 0.16, 10.88);
		const bw = ctx.measureText('BLOOM').width;
		spacing(ctx, 0, 10.88);
		text('BLOOM', 16, 14.4 + 8, `400 10.88px ${MONO}`, 'rgba(241,233,220,0.6)', 'left', 0.16, 10.88);
		text('.TXT', 16 + bw, 14.4 + 8, `400 10.88px ${MONO}`, ORANGE, 'left', 0.16, 10.88);
		text('№ 01 · AIR MAIL', VW - 16, 14.4 + 8, `400 10.88px ${MONO}`, 'rgba(241,233,220,0.6)', 'right', 0.16, 10.88);
		const inc = 'INCOMING · A LETTER IN FLOWERS';
		ctx.font = `400 11.52px ${MONO}`;
		spacing(ctx, 0.2, 11.52);
		const iw = ctx.measureText(inc).width + 8 + 8.8;
		spacing(ctx, 0, 11.52);
		const ix = (VW - iw) / 2;
		if (Math.floor(sceneT / 0.6) % 2 === 0) {
			ctx.fillStyle = ORANGE;
			ctx.beginPath();
			ctx.arc(ix + 4, incomingY + 8.5, 4, 0, Math.PI * 2);
			ctx.fill();
		}
		text(inc, ix + 16.8, incomingY + 8.5, `400 11.52px ${MONO}`, ACID, 'left', 0.2, 11.52);
		text(titleFull, VW / 2, gTitleY + gTitleH / 2, `italic 500 ${gateTitleSize}px ${SERIF}`, PAPER, 'center', -0.035, gateTitleSize);
		// "Break the seal" button, pressed
		const cta = 'BREAK THE SEAL';
		const ctaIc = 16;
		const ctaGap = 7;
		ctx.font = `600 14.72px ${MONO}`;
		spacing(ctx, 0.08, 14.72);
		const ctaTw = ctx.measureText(cta).width;
		const cw = ctaTw + ctaIc + ctaGap + 41.6 + 6;
		spacing(ctx, 0, 14.72);
		const cx = (VW - cw) / 2 + 3;
		const cy = ctaY + 3;
		ctx.fillStyle = ACID;
		ctx.fillRect(cx + 1, cy + 1, cw, ctaH);
		ctx.fillStyle = ORANGE;
		ctx.fillRect(cx, cy, cw, ctaH);
		ctx.strokeStyle = INK;
		ctx.lineWidth = 3;
		ctx.strokeRect(cx + 1.5, cy + 1.5, cw - 3, ctaH - 3);
		const ctaX0 = cx + (cw - (ctaTw + ctaIc + ctaGap)) / 2;
		drawIcon(ctx, 'flower', ctaX0 + ctaIc / 2, cy + ctaH / 2, ctaIc, INK);
		text(cta, ctaX0 + ctaIc + ctaGap, cy + ctaH / 2, `600 14.72px ${MONO}`, INK, 'left', 0.08, 14.72);
		const hint = fromName ? `FROM ${fromName} · TAP THE SEAL OR PRESS SPACE` : 'TAP THE SEAL OR PRESS SPACE';
		ctx.save();
		ctx.beginPath();
		ctx.rect(8, hintY, VW - 16, hintH);
		ctx.clip();
		text(hint, VW / 2, hintY + hintH / 2, `400 11.2px ${MONO}`, 'rgba(241,233,220,0.55)', 'center', 0.12, 11.2);
		ctx.restore();
		ctx.globalAlpha = 1;
	};

	const paintBar = () => {
		if (barT < 0) return;
		const u = clamp01((sceneT - barT - 0.4) / 1.4);
		if (u <= 0) return;
		ctx.globalAlpha = u;
		ctx.save();
		ctx.translate(0, -6 * (1 - u));
		const g = ctx.createLinearGradient(0, 0, 0, BAR_H);
		g.addColorStop(0, TH.bar);
		g.addColorStop(1, 'rgba(0,0,0,0)');
		ctx.fillStyle = g;
		ctx.fillRect(0, 0, VW, BAR_H);
		ctx.textBaseline = 'middle';
		const cy = BAR_H / 2;
		ctx.font = `400 11.52px ${MONO}`;
		spacing(ctx, 0.16, 11.52);
		const bw = ctx.measureText('BLOOM').width;
		spacing(ctx, 0, 11.52);
		text('BLOOM', 14.4, cy, `400 11.52px ${MONO}`, TH.fg, 'left', 0.16, 11.52);
		text('.TXT', 14.4 + bw, cy, `400 11.52px ${MONO}`, TH.accent, 'left', 0.16, 11.52);
		const chs: [string, string, boolean][] = [
			['01', 'SEAL', phase === 'opening'],
			['02', 'BLOOM', phase === 'bloom'],
			['03', 'LETTER', phase === 'letter'],
			['04', 'KEEP', phase === 'keep'],
		];
		const reached = ['opening', 'bloom', 'letter', 'keep'].indexOf(phase);
		ctx.font = `400 10.56px ${MONO}`;
		spacing(ctx, 0.14, 10.56);
		const widths = chs.map(([n, l]) => ctx.measureText(l).width + n.length * 6 + 5.6 + 16);
		spacing(ctx, 0, 10.56);
		let x = VW - 14.4 - widths.reduce((s, w) => s + w + 3.2, -3.2);
		chs.forEach(([n, l, on], i) => {
			const w = widths[i];
			ctx.globalAlpha = u * (i > reached ? 0.35 : 1);
			if (on) {
				ctx.fillStyle = TH.accent;
				ctx.fillRect(x + 3, cy - 11 + 3, w, 22);
				ctx.fillStyle = TH.chip;
				ctx.fillRect(x, cy - 11, w, 22);
				ctx.strokeStyle = TH.chipInk;
				ctx.lineWidth = 1.5;
				ctx.strokeRect(x + 0.75, cy - 10.25, w - 1.5, 20.5);
			}
			text(n, x + 8, cy + 0.5, `400 9.6px ${MONO}`, TH.accent, 'left');
			text(l, x + 8 + n.length * 6 + 5.6, cy, `400 10.56px ${MONO}`, on ? TH.chipInk : th ? th.fgSoft : 'rgba(241,233,220,0.55)', 'left', 0.14, 10.56);
			x += w + 3.2;
		});
		ctx.restore();
		ctx.globalAlpha = 1;
	};

	const paint = () => {
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.globalAlpha = 1;
		ctx.drawImage(bgCv, 0, 0);
		if (bgTh && barT >= 0) {
			ctx.globalAlpha = clamp01((sceneT - barT) / 1.4);
			ctx.drawImage(bgTh, 0, 0);
			ctx.globalAlpha = 1;
		}
		ctx.drawImage(fieldCv, 0, 0, W, H);
		if (barT >= 0) {
			// the page (scrolls)
			ctx.setTransform(dpr, 0, 0, dpr, 0, -scroll * dpr);
			if (titleT >= 0) {
				const tu = clamp01((sceneT - titleT) / 1.1);
				const s = decodeFrame(titleG, tu, (tu * 24) | 0);
				ctx.textBaseline = 'middle';
				const ty = titleTop + (36.8 * 0.95) / 2;
				text(s, VW / 2 + 4, ty + 4, `italic 500 ${titleSize}px ${SERIF}`, TH.titleShadow, 'center', -0.035, titleSize);
				text(s, VW / 2, ty, `italic 500 ${titleSize}px ${SERIF}`, TH.fg, 'center', -0.035, titleSize);
			}
			paintStage();
			paintCard();
		}
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		paintGate();
		paintBar();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.drawImage(fxCv, 0, 0, W, H);
	};

	/* ---- one fixed step ---- */
	const dt = 1 / FPS;
	const step = () => {
		while (ev < events.length && events[ev][0] <= sceneT + 1e-6) events[ev++][1]();
		if (!held) {
			stime += dt;
			if (growAnim) {
				const u = Math.min(1, (stime - growAnim.t0) / growAnim.dur);
				growth = growAnim.from + (1 - growAnim.from) * (1 - Math.pow(1 - u, 2.2));
			}
			if (growth >= 1 && grownAt < 0) grownAt = stime;
			yaw += vel * dt;
			vel += (AUTO_YAW_SPEED * 0.6 - vel) * Math.min(1, dt * 1.6);
			kickV *= Math.pow(0.04, dt);
		}
		// Scroll like the page: centre each chapter; while the letter lands, follow it down to the signature.
		let target = scrollTarget;
		if (follow && card.chars.length) {
			const n = card.chars.length;
			const k = Math.min(n - 1, Math.max(0, Math.floor((n * (sceneT - plan.letterFly - 0.75)) / Math.max(0.1, plan.letterSpread))));
			const lineY = letterY + card.ink.y + card.chars[k].y;
			target = Math.max(target, lineY + 110 - VH);
		}
		if (hasCard && (signT >= 0 || sceneT >= plan.letterDone)) target = Math.max(target, letterY + card.h + 28 - VH);
		scroll += (target - scroll) * (1 - Math.exp(-dt * 5));
		field.step(dt);
		fx.step(dt);
		paint();
	};

	/* ---- recording ---- */
	// Prefer manual frames (captureStream(0) + requestFrame): every painted frame
	// is sent exactly once, so a slow frame never turns into a dropped one.
	type CapTrack = MediaStreamTrack & { requestFrame?: () => void };
	const cap = canvas as HTMLCanvasElement & { captureStream(fps?: number): MediaStream };
	let stream = cap.captureStream(0);
	let vtrack = stream.getVideoTracks()[0] as CapTrack | undefined;
	if (!vtrack || typeof vtrack.requestFrame !== 'function') {
		for (const tr of stream.getTracks()) tr.stop();
		stream = cap.captureStream(FPS);
		vtrack = undefined;
	}
	const stats = { frames: 0, slow: 0, worstMs: 0, totalMs: 0 };
	const rec = new MediaRecorder(stream, { mimeType: o.mime, videoBitsPerSecond: o.light ? 6_000_000 : 12_000_000 });
	const parts: BlobPart[] = [];
	rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
	let cancelled = false;
	const N = Math.ceil(T * FPS);

	const cleanup = () => {
		for (const tr of stream.getTracks()) tr.stop();
		fx.destroy();
		field.destroy();
	};

	const done = new Promise<Blob>((resolve, reject) => {
		rec.onstop = () => {
			cleanup();
			if (cancelled) return reject(new Error('cancelled'));
			const blob = new Blob(parts, { type: o.mime.split(';')[0] });
			if (!blob.size) reject(new Error('empty recording'));
			else resolve(blob);
		};
		rec.onerror = () => reject(new Error('recording failed'));
	});

	const run = async () => {
		paint();
		rec.start(500);
		vtrack?.requestFrame?.();
		const t0 = performance.now();
		for (let i = 0; i <= N && !cancelled; i++) {
			const wait = t0 + (i * 1000) / FPS - performance.now();
			if (wait > 1) await new Promise((r) => setTimeout(r, wait));
			sceneT = i / FPS;
			const a = performance.now();
			step();
			vtrack?.requestFrame?.();
			const ms = performance.now() - a;
			stats.frames++;
			stats.totalMs += ms;
			stats.worstMs = Math.max(stats.worstMs, ms);
			if (ms > 1000 / FPS) stats.slow++;
			o.onprogress?.(i / N);
		}
		if (!cancelled) await new Promise((r) => setTimeout(r, 120));
		if (rec.state !== 'inactive') rec.stop();
	};
	void run();

	return {
		done,
		mime: o.mime,
		duration: T,
		fps: FPS,
		stats,
		cancel() {
			cancelled = true;
			try {
				if (rec.state !== 'inactive') rec.stop();
			} catch {
				/* ignore */
			}
		},
	};
}

/** Largest font size (≤ max) at which `s` fits `width` on one line. */
function fitSize(ctx: Ctx, s: string, font: string, max: number, width: number): number {
	ctx.font = font.replace('{s}', String(max));
	const w = ctx.measureText(s).width;
	return w <= width ? max : Math.max(18, (max * width) / w);
}

function darker(hex: string, k: number): string {
	const v = parseInt(hex.replace('#', '').slice(0, 6), 16) || 0;
	const r = Math.round(((v >> 16) & 255) * k);
	const g = Math.round(((v >> 8) & 255) * k);
	const b = Math.round((v & 255) * k);
	return `rgb(${r},${g},${b})`;
}

/** Seconds the video will run for this gift (the letter's glyph count sets the pace). */
export function videoDuration(gift: Pick<Gift, 'letter'>): number {
	const l = gift.letter;
	const msg = l.message ?? '';
	const chars = graphemes(msg).filter((g) => g.trim()).length;
	return planVideo(chars, Boolean(msg || l.to?.trim() || l.from?.trim()), Boolean(l.from?.trim())).total;
}
