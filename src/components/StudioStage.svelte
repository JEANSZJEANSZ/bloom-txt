<script lang="ts" module>
	import type { FlowerTransform, Grid, Placement } from '../lib/types';
	export type StudioHandle = {
		getGrid: () => Grid;
		replay: () => void;
		advance: () => void;
		isGrown: () => boolean;
		/** Play the bud → bloom pop for one flower (just added). */
		bloom: (index: number) => void;
		/** Client coordinates of a flower head, if it is on screen. */
		headPoint: (index: number) => { x: number; y: number } | null;
		toggleRotate: () => boolean;
		/** Back to the fitted view (zoom 1, no pan, level). */
		resetZoom: () => void;
		/** Bounding box of the stage area (drop target). */
		rect: () => DOMRect | null;
		/** Where the live drop preview currently sits (commit it on drop). */
		previewT: () => FlowerTransform | undefined;
	};
	export type MovePhase = 'start' | 'move' | 'end';
	/** Stage tool: select only, move (translate gizmo) or rotate (ring gizmo). */
	export type StageTool = 'select' | 'move' | 'rotate';
	/** A seed being dragged in from the tray (client coords). */
	export type StagePreview = { p: Placement; x: number; y: number };
</script>

<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { placeCard } from '../lib/cardPlace';
	import { drawGrid, drawGridFast, measureGrid, stageBg, waitForFonts, type DrawMetrics } from '../lib/draw';
	import { AUTO_YAW_SPEED, GROW_DURATION, GROW_SKIP, prefersReducedMotion, SLOW_YAW_SPEED, stageGrid } from '../lib/motion';
	import { DEFAULT_DETAIL, DEFAULT_STYLE, styleOf } from '../lib/look';
	import { DEFAULT_RIBBON, type RibbonId } from '../lib/ribbon';
	import { pickDeco, pickFlower, renderBouquet as renderBouquet3d } from '../lib/render';
	import type { Deco, Dress } from '../lib/dress';
	import { degOf, gizmoHit, GIZMO_CORE, GIZMO_THIN, qFrom, qStore, ringAngle, ringRotate, snapAngle, trackball, type GizmoAxis, type Quat } from '../lib/rot3';
	import { axisVectors, clampMove, DECO_MOVE_LIMIT, dragDelta, gizmoPitch, moveGizmo as buildMoveGizmo, moveHit, moveReadout, snapMove, type MoveAxis, type MoveGizmo, type MovePart } from '../lib/move3';
	import { pickFlowerRetro, renderBouquet as renderBouquetRetro } from '../lib/renderRetro';
	import type { CritterPlacement, RenderStyle } from '../lib/types';
	import { emptyGrid } from '../lib/stems';
	import { clampPan, wheelPixels, zoomAt } from '../lib/stageZoom';
	import { densityFor } from '../lib/bouquet3d';
	import { tiltDrag, tiltDrift } from '../lib/tilt';
	import Icon from './Icon.svelte';

	let {
		flowers,
		critters = [],
		renderStyle = DEFAULT_STYLE,
		detail = DEFAULT_DETAIL,
		ribbon = DEFAULT_RIBBON,
		bg = '',
		selected = -1,
		dress,
		selectedDeco = -1,
		topInset = 0,
		locked = false,
		tool = 'select',
		axisLock = null,
		preview = null,
		handle = $bindable(),
		anchor,
		onselect,
		onmove,
		onscale,
		ongrown,
		onrotate,
		ondeco,
		ondecomove,
		ontool,
	}: {
		flowers: Placement[];
		critters?: CritterPlacement[];
		renderStyle?: RenderStyle;
		detail?: number;
		ribbon?: RibbonId;
		/** Stage colour, hex without '#'. Empty = classic night. */
		bg?: string;
		selected?: number;
		dress?: Dress;
		selectedDeco?: number;
		/** Pixels at the top of the stage covered by the HUD (the inspector stays below it). */
		topInset?: number;
		/** Ignore stage gestures (a seed is being dragged in). */
		locked?: boolean;
		/** Active tool: clicks only select; move / rotate show their gizmo. */
		tool?: StageTool;
		/** Constrain moves (and free rotation) to one world axis (X / Y / Z keys). */
		axisLock?: MoveAxis | null;
		/** Live drop preview of a seed being dragged in. */
		preview?: StagePreview | null;
		handle?: StudioHandle;
		/** Element pinned above the selected head (the inspector). */
		anchor?: HTMLElement;
		onselect?: (index: number) => void;
		onmove?: (index: number, t: FlowerTransform, phase: MovePhase) => void;
		onscale?: (index: number, factor: number, phase: MovePhase) => void;
		ongrown?: () => void;
		onrotate?: (on: boolean) => void;
		ondeco?: (index: number) => void;
		ondecomove?: (index: number, d: Deco, phase: MovePhase) => void;
		/** The stage asks to leave the current tool (click on empty stage). */
		ontool?: (tool: StageTool) => void;
	} = $props();

	const look = $derived(styleOf(renderStyle));
	const tone = $derived(stageBg(bg));
	const reduced = prefersReducedMotion();
	const q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : null;
	const poseParam = q?.get('pose') ?? null;
	const pose = poseParam !== null && Number.isFinite(Number(poseParam)) ? Number(poseParam) : null;
	/** Backing-store scale: crisp enough for ASCII, cheap enough for 60fps. */
	const MAX_DPR = 1.5;

	let canvas: HTMLCanvasElement | undefined;
	let host: HTMLDivElement | undefined;
	let lastGrid: Grid = emptyGrid();
	let yaw = pose ?? 0.15;
	/** View tilt (radians, positive looks down): view-only, never saved. 3D look only. */
	let pitch = 0;
	let vPitch = 0;
	/** Seconds since the last gesture; the tilt drifts home after the shared idle delay. */
	let tiltIdle = 0;
	let vel = reduced || pose !== null ? 0 : AUTO_YAW_SPEED;
	let autoRotate = !reduced && pose === null;
	let time = 0;
	let raf = 0;
	let lastTs = 0;
	let growth = 1;
	let growing = false;
	let grownAt = 0;
	let metrics: DrawMetrics | null = null;
	let canvasLeft = 0;
	let canvasTop = 0;
	let cols = 0;
	let rows = 0;
	let sized = '';
	let cellWorld = 0.01;
	let heads: { cx: number; cy: number; depth: number }[] = [];
	type SelBox = { c0: number; r0: number; c1: number; r1: number };
	let cardW = 0;
	let cardH = 0;
	let cardEl: HTMLElement | null = null;
	let cardRO: ResizeObserver | null = null;
	/**
	 * Park the edit card beside the selected item's on-screen box (never over
	 * it): right, then left, then below/above, clamped to the stage under the
	 * top bar. Phones dock it as a compact sheet away from the item. Runs every
	 * drawn frame, so it follows drags, pinches and camera turns.
	 */
	function placeAnchor(el: HTMLElement, box: SelBox | undefined) {
		const h = selected >= 0 ? heads[selected] : selectedDeco >= 0 ? decoHeads[selectedDeco] : undefined;
		if (!h || h.cx <= -50 || !metrics) {
			el.style.visibility = 'hidden';
			return;
		}
		const card = el.firstElementChild as HTMLElement | null;
		if (card !== cardEl) {
			cardRO?.disconnect();
			cardEl = card;
			cardW = card?.offsetWidth ?? 0;
			cardH = card?.offsetHeight ?? 0;
			if (card && typeof ResizeObserver !== 'undefined') {
				cardRO = new ResizeObserver(() => {
					cardW = card.offsetWidth;
					cardH = card.offsetHeight;
				});
				cardRO.observe(card);
			}
		}
		const { padX, padY, charW, lineHeight } = metrics;
		const b = box ?? { c0: h.cx - 4, c1: h.cx + 5, r0: h.cy - 2, r1: h.cy + 3 };
		const item = {
			x0: canvasLeft + padX + b.c0 * charW,
			x1: canvasLeft + padX + b.c1 * charW,
			y0: canvasTop + padY + b.r0 * lineHeight,
			y1: canvasTop + padY + b.r1 * lineHeight,
		};
		if (giz.r) {
			// Keep the card clear of the rotate gizmo too.
			const m = giz.r + 14;
			item.x0 = Math.min(item.x0, giz.x - m);
			item.x1 = Math.max(item.x1, giz.x + m);
			item.y0 = Math.min(item.y0, giz.y - m);
			item.y1 = Math.max(item.y1, giz.y + m);
		}
		if (mg) {
			// …and of the move gizmo's arrows.
			for (const a of ['x', 'y', 'z'] as const) {
				const [ax, ay] = mg.arrows[a];
				item.x0 = Math.min(item.x0, mgz.x + ax * 1.2 - 12);
				item.x1 = Math.max(item.x1, mgz.x + ax * 1.2 + 12);
				item.y0 = Math.min(item.y0, mgz.y + ay * 1.2 - 12);
				item.y1 = Math.max(item.y1, mgz.y + ay * 1.2 + 12);
			}
		}
		const W = host?.clientWidth ?? 0;
		const H = host?.clientHeight ?? 0;
		if (!cardW || !W) {
			el.style.visibility = 'hidden';
			return;
		}
		const p = placeCard(item, { w: cardW, h: cardH }, { x0: 0, y0: topInset, x1: W, y1: H }, { compact: W < 640 });
		if (el.dataset.side !== p.side) el.dataset.side = p.side;
		el.style.setProperty('--arrow', `${p.arrow.toFixed(0)}px`);
		el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
		el.style.visibility = 'visible';
	}
	let decoHeads: { cx: number; cy: number; depth: number }[] = [];
	const blooms = new Map<number, number>();
	let cursor = $state<'grab' | 'grabbing' | 'pointer' | 'move'>('grab');
	/** Ctrl/⌘ + wheel zoom (1–4) and the picture's shift in grid cells; both feed the renderers. */
	let zoom = $state(1);
	let pan = { x: 0, y: 0 };

	/** True while the view is tilted, so the chip can offer the reset. */
	let tilted = $state(false);
	function resetZoom() {
		zoom = 1;
		pan = { x: 0, y: 0 };
		pitch = 0;
		vPitch = 0;
		tilted = false;
	}

	function finishGrow() {
		growth = 1;
		growing = false;
		grownAt = time;
		ongrown?.();
	}

	function replay() {
		if (reduced) return finishGrow();
		growth = 0;
		growing = true;
	}

	function advance() {
		if (growth >= 1) return;
		growth = Math.min(1, growth + GROW_SKIP);
		if (growth >= 1) finishGrow();
	}

	function toggleRotate() {
		autoRotate = !autoRotate;
		if (autoRotate && Math.abs(vel) < 0.05) vel = reduced ? SLOW_YAW_SPEED : AUTO_YAW_SPEED;
		onrotate?.(autoRotate);
		return autoRotate;
	}

	function headPoint(i: number) {
		const h = heads[i];
		if (!h || !metrics || !canvas || h.cx < -50) return null;
		const r = canvas.getBoundingClientRect();
		return {
			x: r.left + metrics.padX + (h.cx + 0.5) * metrics.charW,
			y: r.top + metrics.padY + (h.cy + 0.5) * metrics.lineHeight,
		};
	}

	handle = {
		getGrid: () => lastGrid,
		replay,
		advance,
		isGrown: () => growth >= 1,
		bloom: (i: number) => {
			if (!reduced) blooms.set(i, time);
		},
		headPoint,
		toggleRotate,
		resetZoom,
		rect: () => host?.getBoundingClientRect() ?? null,
		previewT: () => (preview ? { ...pvT } : undefined),
	};

	/* Live drop preview: the dragged seed is planted in the bouquet, lifted on
	   top, and its head chases the pointer, so you see exactly where it lands. */
	let pvT: FlowerTransform = {};
	let pvFor: Placement | null = null;
	let pvPt = $state<{ x: number; y: number } | null>(null);
	function chasePreview() {
		if (!preview || !metrics) {
			if (pvPt) pvPt = null;
			return;
		}
		const h = heads[flowers.length];
		const c = cellAt(preview.x, preview.y - 18);
		if (!h || !c || h.cx < -50) return;
		const right = (c.col - h.cx) * cellWorld;
		const up = (-(c.row - h.cy) * cellWorld) / 0.55;
		const k = 0.55;
		const sp = Math.sin(pitch);
		pvT = {
			...pvT,
			x: clampMove((pvT.x ?? 0) + (right * Math.cos(yaw) + up * sp * Math.sin(yaw)) * k),
			z: clampMove((pvT.z ?? 0) + (right * Math.sin(yaw) - up * sp * Math.cos(yaw)) * k),
			y: clampMove((pvT.y ?? 0) + up * Math.cos(pitch) * k),
		};
		const p = { x: canvasLeft + metrics.padX + (h.cx + 0.5) * metrics.charW, y: canvasTop + metrics.padY + (h.cy + 0.5) * metrics.lineHeight };
		if (!pvPt || Math.abs(pvPt.x - p.x) > 0.5 || Math.abs(pvPt.y - p.y) > 0.5) pvPt = p;
	}

	function size() {
		if (!canvas || !host) return;
		const w = host.clientWidth;
		const h = host.clientHeight;
		const g = stageGrid(detail, w, h, look);
		const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
		const key = `${w}x${h}|${g.cols}x${g.rows}|${look}|${dpr}`;
		if (key === sized && metrics) return;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		// Glyph advances snap to whole pixels at small sizes: drop columns until it fits.
		let c = g.cols;
		let m = measureGrid(ctx, c, g.rows, w, '');
		for (let k = 0; k < 5 && m.width > w; k++) {
			c = Math.max(40, Math.floor((c * (w - 2 * m.padX)) / (m.width - 2 * m.padX)) - 1);
			m = measureGrid(ctx, c, g.rows, w, '');
		}
		// Fit the height too: drop rows until the grid fits the stage.
		let r = g.rows;
		while (m.height > h && r > 18) {
			r = Math.max(18, Math.floor(r * (h / m.height)) - 1);
			m = measureGrid(ctx, c, r, w, '');
		}
		cols = c;
		rows = r;
		metrics = m;
		sized = key;
		canvas.width = Math.round(m.width * dpr);
		canvas.height = Math.round(m.height * dpr);
		canvas.style.width = `${m.width}px`;
		canvas.style.height = `${m.height}px`;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		canvasLeft = (w - m.width) / 2;
		canvasTop = (h - m.height) / 2;
	}

	let onScreen = true;
	let drewOnce = false;

	function ease(t: number) {
		// Overshoot a touch so a new flower "pops" open.
		const c = 1.6;
		const u = t - 1;
		return 1 + (c + 1) * u * u * u + c * u * u;
	}

	function frame(ts: number) {
		if ((!onScreen || document.hidden) && drewOnce) {
			raf = 0;
			lastTs = 0;
			return;
		}
		raf = requestAnimationFrame(frame);
		const t0 = performance.now();
		if (!canvas) return;
		const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
		lastTs = ts;
		time += dt;
		if (growing) {
			growth = Math.min(1, growth + dt / GROW_DURATION);
			if (growth >= 1) finishGrow();
		}
		if (preview) {
			vel = 0;
			if (pvFor !== preview.p) {
				pvFor = preview.p;
				pvT = {};
			}
		} else pvFor = null;
		if (gesture?.kind !== 'spin' && gesture?.kind !== 'pan' && gesture?.kind !== 'move' && gesture?.kind !== 'pinch' && gesture?.kind !== 'dmove' && gesture?.kind !== 'rot' && gesture?.kind !== 'mv') {
			yaw += vel * dt;
			({ pitch, vPitch, idle: tiltIdle } = tiltDrift({ pitch, vPitch, idle: tiltIdle }, dt));
			if (autoRotate && selected < 0 && selectedDeco < 0) {
				const target = reduced ? SLOW_YAW_SPEED : AUTO_YAW_SPEED;
				vel += (target - vel) * Math.min(1, dt * 2.2);
			} else {
				vel *= Math.pow(0.9, dt * 60);
				if (Math.abs(vel) < 0.01) vel = 0;
			}
		} else tiltIdle = 0; // a hand is on the view: never drift under it
		// Chip shows while tilted (also mid-drag) and hides once the drift reaches level.
		if ((Math.abs(pitch) > 0.005) !== tilted) tilted = !tilted;
		size();
		const ctx = canvas.getContext('2d');
		if (!ctx || !metrics) return;

		let bloomIn: { index: number; t: number }[] | undefined;
		if (blooms.size) {
			bloomIn = [];
			for (const [i, at] of blooms) {
				const k = (time - at) / 1.1;
				if (k >= 1 || i >= flowers.length) blooms.delete(i);
				else bloomIn.push({ index: i, t: Math.max(0, Math.min(1.08, ease(Math.max(0, k)))) });
			}
		}
		const intro = growth < 1 ? 0 : reduced ? 1 : Math.max(0, Math.min(1, (time - grownAt) / 0.85));
		const liftIdx = preview ? flowers.length : (gesture?.kind === 'move' && gesture.moved) || (gesture?.kind === 'mv' && !gesture.deco) ? gesture.index : -1;
		const opts = {
			flowers: preview ? [...flowers, { ...preview.p, t: { ...(preview.p.t ?? {}), ...pvT } }] : flowers,
			lift: liftIdx >= 0 ? liftIdx : undefined,
			critters,
			critterIntro: intro,
			animateCritters: !reduced,
			growth,
			complete: growth >= 1,
			yaw,
			...(look !== 'retro' && pitch !== 0 ? { pitch } : {}),
			time,
			sway: !reduced && !preview && gesture?.kind !== 'move' && gesture?.kind !== 'dmove' && gesture?.kind !== 'rot' && gesture?.kind !== 'mv' && !gizmoOn() && !moveOn(),
			particles: !reduced,
			cols,
			rows,
			ribbon,
			dress,
			selected: preview ? flowers.length : selected >= 0 ? selected : undefined,
			selectedDeco: selectedDeco >= 0 ? selectedDeco : undefined,
			holdCamera: !!preview || gesture?.kind === 'move' || gesture?.kind === 'pinch' || gesture?.kind === 'dmove' || gesture?.kind === 'rot' || gesture?.kind === 'mv',
			bloomIn,
			zoom,
			pan,
			// Zoomed in, the glyph samples spread out: a finer point density keeps petals solid.
			...(zoom > 1.6 && look !== 'retro' ? { fill: densityFor(cols) / 1.6 } : {}),
		};
		const out = look === 'retro' ? renderBouquetRetro(opts) : renderBouquet3d(opts);
		lastGrid = out.grid;
		heads = out.heads;
		decoHeads = (out as { decoHeads?: typeof decoHeads }).decoHeads ?? [];
		cellWorld = out.cellWorld;
		drewOnce = true;
		const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
		if (look === 'retro') drawGrid(ctx, out.grid, '', metrics, 1, tone);
		else drawGridFast(ctx, out.grid, '', metrics, 1, dpr, tone);

		placeGizmo((out as { selBox?: SelBox }).selBox);
		placeMove();
		chasePreview();
		if (anchor) {
			if (preview) anchor.style.visibility = 'hidden';
			else placeAnchor(anchor, (out as { selBox?: SelBox }).selBox);
		}

		const sink = (window as unknown as { __bloomStagePerf?: { times: number[]; stamps: number[] } }).__bloomStagePerf;
		if (sink) {
			sink.times.push(performance.now() - t0);
			sink.stamps.push(t0);
		}
	}

	/* ------------------------------------------------------------ gestures */

	type Gesture =
		| { kind: 'pan'; lastX: number; lastY: number }
		| { kind: 'spin'; lastX: number; lastY: number; lastT: number; moved: boolean; keep?: boolean }
		| { kind: 'mv'; part: MovePart; index: number; deco: boolean; x0: number; y0: number; yaw: number; pitch: number; pxX: number; pxY: number; t0: FlowerTransform; d0?: Deco }
		| { kind: 'move'; index: number; x0: number; y0: number; t0: FlowerTransform; yaw: number; pitch: number; moved: boolean }
		| { kind: 'pinch'; index: number; d0: number; last: number }
		| { kind: 'dmove'; index: number; x0: number; y0: number; d0: Deco; yaw: number; pitch: number; moved: boolean }
		| { kind: 'rot'; part: GizmoAxis | 'ball'; index: number; deco: boolean; x0: number; y0: number; lx: number; ly: number; q0: Quat; q: Quat; yaw: number; pitch: number; t0: FlowerTransform; d0?: Deco };
	let gesture: Gesture | null = null;
	const pointers = new Map<number, { x: number; y: number }>();

	function cellAt(x: number, y: number): { col: number; row: number } | null {
		if (!canvas || !metrics) return null;
		const r = canvas.getBoundingClientRect();
		const sx = r.width / metrics.width;
		const sy = r.height / metrics.height;
		return {
			col: ((x - r.left) / sx - metrics.padX) / metrics.charW - 0.5,
			row: ((y - r.top) / sy - metrics.padY) / metrics.lineHeight - 0.5,
		};
	}

	function pick(x: number, y: number): number {
		const c = cellAt(x, y);
		if (!c) return -1;
		if (look === 'retro') return pickFlowerRetro(c.col, c.row, 5);
		const radius = Math.max(1, Math.round(cols / 110));
		return pickFlower(c.col, c.row, radius);
	}

	function pickD(x: number, y: number): number {
		const c = cellAt(x, y);
		if (!c || look === 'retro' || !dress?.deco?.length) return -1;
		return pickDeco(c.col, c.row, 1);
	}

	function onPointerDown(e: PointerEvent) {
		const middle = e.pointerType === 'mouse' && e.button === 1;
		if (locked || (e.pointerType === 'mouse' && e.button !== 0 && !middle)) return;
		pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		host?.setPointerCapture(e.pointerId);
		if (pointers.size === 2 && selected >= 0) {
			const [a, b] = [...pointers.values()];
			if (gesture?.kind === 'move' && gesture.moved) onmove?.(gesture.index, flowers[gesture.index]?.t ?? {}, 'end');
			gesture = { kind: 'pinch', index: selected, d0: Math.hypot(a.x - b.x, a.y - b.y), last: 1 };
			onscale?.(selected, 1, 'start');
			return;
		}
		if (pointers.size > 1) return;
		if (growth < 1) {
			advance();
			return;
		}
		// Middle-mouse drag pans a zoomed stage (Space already replays the bloom).
		if (middle) {
			e.preventDefault();
			if (zoom > 1) startPan(e);
			return;
		}
		if (startGizmo(e)) return;
		if (startMove(e)) return;
		// Shift + drag pans too: the same gesture for trackpads without a middle button.
		// Not over the item the move tool is dragging (shift snaps that drag).
		const onTool = tool === 'move' && ((selected >= 0 && pick(e.clientX, e.clientY) === selected) || (selected < 0 && selectedDeco >= 0 && pickD(e.clientX, e.clientY) === selectedDeco));
		if (e.shiftKey && zoom > 1 && !onTool) return startPan(e);
		const spin = (keep: boolean) => {
			gesture = { kind: 'spin', lastX: e.clientX, lastY: e.clientY, lastT: performance.now(), moved: false, keep };
			cursor = 'grabbing';
		};
		const dhit = pickD(e.clientX, e.clientY);
		if (dhit >= 0 && dress?.deco?.[dhit]) {
			// Click selects. Only the move tool drags the item itself.
			if (tool === 'move' && dhit === selectedDeco && selected < 0) {
				gesture = { kind: 'dmove', index: dhit, x0: e.clientX, y0: e.clientY, d0: { ...dress.deco[dhit] }, yaw, pitch, moved: false };
				vel = 0;
				cursor = 'move';
				return;
			}
			if (dhit !== selectedDeco) ondeco?.(dhit);
			return spin(true);
		}
		const hit = pick(e.clientX, e.clientY);
		if (hit >= 0) {
			if (tool === 'move' && hit === selected) {
				gesture = { kind: 'move', index: hit, x0: e.clientX, y0: e.clientY, t0: { ...(flowers[hit]?.t ?? {}) }, yaw, pitch, moved: false };
				vel = 0;
				cursor = 'move';
				return;
			}
			if (hit !== selected) onselect?.(hit);
			return spin(true);
		}
		spin(false);
	}

	function startPan(e: PointerEvent) {
		gesture = { kind: 'pan', lastX: e.clientX, lastY: e.clientY };
		cursor = 'grabbing';
	}

	function clamp(v: number, lo: number, hi: number) {
		return Math.max(lo, Math.min(hi, v));
	}

	function onPointerMove(e: PointerEvent) {
		if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (!gesture) {
			if (e.pointerType === 'mouse' && !locked && growth >= 1) {
				const part = gizmoPart(e.clientX, e.clientY, false);
				if (part !== gHover) gHover = part;
				const mpart = movePart(e.clientX, e.clientY, false);
				if (mpart !== mHover) mHover = mpart;
				if (part || mpart) cursor = 'move';
				else hoverPick(e.clientX, e.clientY);
			}
			return;
		}
		if (gesture.kind === 'pan') {
			if (canvas && metrics) {
				const sx = canvas.getBoundingClientRect().width / metrics.width;
				pan = clampPan({ x: pan.x + (e.clientX - gesture.lastX) / sx / metrics.charW, y: pan.y + (e.clientY - gesture.lastY) / sx / metrics.lineHeight }, zoom, { cols, rows });
			}
			gesture.lastX = e.clientX;
			gesture.lastY = e.clientY;
			return;
		}
		if (gesture.kind === 'rot') {
			moveGizmo(gesture, e);
			return;
		}
		if (gesture.kind === 'mv') {
			dragMove(gesture, e);
			return;
		}
		if (gesture.kind === 'pinch') {
			const [a, b] = [...pointers.values()];
			if (!a || !b) return;
			const f = Math.hypot(a.x - b.x, a.y - b.y) / Math.max(1, gesture.d0);
			onscale?.(gesture.index, f / gesture.last, 'move');
			gesture.last = f;
			return;
		}
		if (gesture.kind === 'spin') {
			const dx = e.clientX - gesture.lastX;
			const dy = e.clientY - gesture.lastY;
			if (Math.abs(dx) > 2 || Math.abs(dy) > 2) gesture.moved = true;
			const now = performance.now();
			const dts = Math.max(0.008, (now - gesture.lastT) / 1000);
			const w = Math.max(200, host?.clientWidth ?? 600);
			yaw += (dx / w) * Math.PI * 1.4;
			vel = clamp(((dx / w) * Math.PI * 1.4) / dts, -8, 8);
			// Vertical drag tips the bouquet (same feel as the gift page); retro has no tilt.
			if (look !== 'retro') ({ pitch, vPitch } = tiltDrag({ pitch, vPitch }, dy, w, dts));
			gesture.lastX = e.clientX;
			gesture.lastY = e.clientY;
			gesture.lastT = now;
			return;
		}
		if (gesture.kind === 'dmove') {
			const r = canvas?.getBoundingClientRect();
			if (!r || !metrics) return;
			const sx = r.width / metrics.width;
			const dCols = (e.clientX - gesture.x0) / sx / metrics.charW;
			const dRows = (e.clientY - gesture.y0) / sx / metrics.lineHeight;
			if (!gesture.moved && Math.hypot(e.clientX - gesture.x0, e.clientY - gesture.y0) < 4) return;
			if (!gesture.moved) {
				gesture.moved = true;
				ondecomove?.(gesture.index, gesture.d0, 'start');
			}
			void dCols;
			void dRows;
			const dd = bodyDelta(e.clientX - gesture.x0, e.clientY - gesture.y0, gesture.yaw, gesture.pitch);
			const d = gesture.d0;
			const snap = e.shiftKey;
			ondecomove?.(
				gesture.index,
				{
					...d,
					x: clampMove(snapMove((d.x ?? 0) + dd.x, snap), DECO_MOVE_LIMIT),
					z: clampMove(snapMove((d.z ?? 0) + dd.z, snap), DECO_MOVE_LIMIT),
					y: clampMove(snapMove((d.y ?? 0) + dd.y, snap), DECO_MOVE_LIMIT),
				},
				'move',
			);
			gReadout = moveReadout(axisLock ?? 'free', dd, snap);
			return;
		}
		// Move a flower: screen delta → world offset along the camera's right/up axes.
		const r = canvas?.getBoundingClientRect();
		if (!r || !metrics) return;
		const sx = r.width / metrics.width;
		const dCols = (e.clientX - gesture.x0) / sx / metrics.charW;
		const dRows = (e.clientY - gesture.y0) / sx / metrics.lineHeight;
		if (!gesture.moved && Math.hypot(e.clientX - gesture.x0, e.clientY - gesture.y0) < 4) return;
		if (!gesture.moved) {
			gesture.moved = true;
			onmove?.(gesture.index, gesture.t0, 'start');
		}
		void dCols;
		void dRows;
		const dd = bodyDelta(e.clientX - gesture.x0, e.clientY - gesture.y0, gesture.yaw, gesture.pitch);
		const t = gesture.t0;
		const snap = e.shiftKey;
		const next: FlowerTransform = {
			...t,
			x: clampMove(snapMove((t.x ?? 0) + dd.x, snap)),
			z: clampMove(snapMove((t.z ?? 0) + dd.z, snap)),
			y: clampMove(snapMove((t.y ?? 0) + dd.y, snap)),
		};
		onmove?.(gesture.index, next, 'move');
		gReadout = moveReadout(axisLock ?? 'free', dd, snap);
	}

	let hoverAt = 0;
	function hoverPick(x: number, y: number) {
		const now = performance.now();
		if (now - hoverAt < 60) return;
		hoverAt = now;
		cursor = pickD(x, y) >= 0 || pick(x, y) >= 0 ? 'pointer' : 'grab';
	}

	function onPointerUp(e: PointerEvent) {
		pointers.delete(e.pointerId);
		try {
			host?.releasePointerCapture(e.pointerId);
		} catch {
			/* released */
		}
		const g = gesture;
		if (!g) return;
		if (g.kind === 'pinch') {
			if (pointers.size < 2) {
				onscale?.(g.index, 1, 'end');
				gesture = null;
			}
			return;
		}
		gesture = null;
		cursor = 'grab';
		if (g.kind === 'pan') return;
		if (g.kind === 'mv') {
			gReadout = '';
			mDrag = null;
			if (g.deco) ondecomove?.(g.index, dress?.deco?.[g.index] ?? g.d0!, 'end');
			else onmove?.(g.index, flowers[g.index]?.t ?? {}, 'end');
			return;
		}
		if (g.kind === 'rot') {
			gReadout = '';
			gDrag = null;
			if (g.deco) ondecomove?.(g.index, dress?.deco?.[g.index] ?? g.d0!, 'end');
			else onmove?.(g.index, flowers[g.index]?.t ?? {}, 'end');
		} else if (g.kind === 'dmove') {
			gReadout = '';
			if (g.moved) ondecomove?.(g.index, dress?.deco?.[g.index] ?? g.d0, 'end');
		} else if (g.kind === 'move') {
			gReadout = '';
			if (g.moved) onmove?.(g.index, flowers[g.index]?.t ?? {}, 'end');
		} else if (!g.moved && !g.keep) {
			// Empty stage: first leave the tool, then drop the selection.
			if (tool !== 'select' && (selected >= 0 || selectedDeco >= 0)) ontool?.('select');
			else onselect?.(-1);
		}
	}

	let wheelTimer = 0;
	function onWheel(e: WheelEvent) {
		// Ctrl/⌘ + wheel (and trackpad pinch, which arrives as ctrl + wheel) zooms the stage, never the page.
		if (e.ctrlKey || e.metaKey) {
			e.preventDefault();
			if (locked || !metrics || !canvas) return;
			const c = cellAt(e.clientX, e.clientY) ?? { col: cols / 2, row: rows / 2 };
			const z = zoomAt(zoom, pan, { x: c.col, y: c.row }, wheelPixels(e.deltaY, e.deltaMode), { cols, rows });
			zoom = z.zoom;
			pan = z.pan;
			return;
		}
		if (selectedDeco >= 0 && !locked && dress?.deco?.[selectedDeco]) {
			e.preventDefault();
			const d = dress.deco[selectedDeco];
			ondecomove?.(selectedDeco, { ...d, s: clamp((d.s ?? 1) * Math.exp(-e.deltaY * 0.0016), 0.5, 2) }, 'move');
			return;
		}
		if (selected < 0 || locked) return;
		e.preventDefault();
		if (!wheelTimer) onscale?.(selected, 1, 'start');
		clearTimeout(wheelTimer);
		wheelTimer = window.setTimeout(() => {
			wheelTimer = 0;
			onscale?.(selected, 1, 'end');
		}, 260);
		onscale?.(selected, Math.exp(-e.deltaY * 0.0016), 'move');
	}

	/* -------------------------------------------------------- rotate gizmo */

	/** Gizmo centre (host px) and radius, refreshed every frame; r = 0 when hidden. */
	const giz = { x: 0, y: 0, r: 0 };
	let gizEl = $state<SVGSVGElement>();
	let gHover = $state<GizmoAxis | 'ball' | null>(null);
	let gDrag = $state<GizmoAxis | 'ball' | null>(null);
	let gReadout = $state('');
	let gR = $state(0);
	const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

	function gizmoOn() {
		return tool === 'rotate' && !locked && !preview && growth >= 1 && (selected >= 0 || (selectedDeco >= 0 && look !== 'retro'));
	}
	function moveOn() {
		return tool === 'move' && !locked && !preview && growth >= 1 && (selected >= 0 || (selectedDeco >= 0 && look !== 'retro'));
	}

	function placeGizmo(box: SelBox | undefined) {
		const h = selected >= 0 ? heads[selected] : selectedDeco >= 0 ? decoHeads[selectedDeco] : undefined;
		if (!gizmoOn() || !h || h.cx <= -50 || !metrics) {
			giz.r = 0;
			if (gizEl) gizEl.style.visibility = 'hidden';
			if (gR) gR = 0;
			return;
		}
		const { padX, padY, charW, lineHeight } = metrics;
		const x = canvasLeft + padX + (h.cx + 0.5) * charW;
		const y = canvasTop + padY + (h.cy + 0.5) * lineHeight;
		// Size from the item's on-screen box, kept in a comfortable range.
		const bw = box ? (box.c1 - box.c0) * charW : 60;
		const bh = box ? (box.r1 - box.r0) * lineHeight : 60;
		const W = host?.clientWidth ?? 600;
		let r = Math.max(bw, bh) * 0.62;
		r = Math.max(coarse ? 56 : 42, Math.min(r, Math.min(150, W * 0.3)));
		if (gesture?.kind !== 'rot') {
			giz.x = x;
			giz.y = y;
			giz.r = Math.round(r);
		}
		if (gR !== giz.r) gR = giz.r;
		if (gizEl) {
			gizEl.style.transform = `translate3d(${giz.x.toFixed(1)}px, ${giz.y.toFixed(1)}px, 0)`;
			gizEl.style.visibility = 'visible';
		}
	}

	function hostPt(cx: number, cy: number) {
		const r = host?.getBoundingClientRect();
		return { x: cx - (r?.left ?? 0), y: cy - (r?.top ?? 0) };
	}

	function gizmoPart(cx: number, cy: number, touch: boolean): GizmoAxis | 'ball' | null {
		if (!giz.r || !gizmoOn()) return null;
		const p = hostPt(cx, cy);
		return gizmoHit(giz.x, giz.y, giz.r, p.x, p.y, touch || coarse ? 20 : 9);
	}

	function startGizmo(e: PointerEvent): boolean {
		let part = gizmoPart(e.clientX, e.clientY, e.pointerType === 'touch');
		if (!part) return false;
		if (part === 'ball' && axisLock) part = axisLock;
		const deco = selected < 0 && selectedDeco >= 0;
		const index = deco ? selectedDeco : selected;
		const d0 = deco ? dress?.deco?.[index] : undefined;
		if (deco && !d0) return false;
		const t0 = deco ? {} : { ...(flowers[index]?.t ?? {}) };
		const q0 = qFrom(deco ? d0!.q : t0.q);
		const p = hostPt(e.clientX, e.clientY);
		try {
			host?.setPointerCapture(e.pointerId);
		} catch {
			/* not capturable */
		}
		gesture = { kind: 'rot', part, index, deco, x0: p.x, y0: p.y, lx: p.x, ly: p.y, q0, q: q0, yaw, pitch, t0, d0 };
		vel = 0;
		gDrag = part;
		gReadout = part === 'ball' ? 'free 0°' : `${part.toUpperCase()} 0°`;
		if (deco) ondecomove?.(index, d0!, 'start');
		else onmove?.(index, t0, 'start');
		return true;
	}

	function moveGizmo(g: Extract<Gesture, { kind: 'rot' }>, e: PointerEvent) {
		const p = hostPt(e.clientX, e.clientY);
		let q: Quat;
		if (g.part === 'ball') {
			q = trackball(g.q, p.x - g.lx, p.y - g.ly, giz.r, g.yaw, g.pitch);
			g.lx = p.x;
			g.ly = p.y;
			g.q = q;
			const tot = Math.hypot(p.x - g.x0, p.y - g.y0) / Math.max(8, giz.r);
			gReadout = `free ${Math.abs(degOf(tot))}°`;
		} else {
			const raw = ringAngle(g.part, giz.x, giz.y, giz.r, g.x0, g.y0, p.x, p.y);
			const a = snapAngle(raw, e.shiftKey);
			q = ringRotate(g.q0, g.part, a, g.yaw, g.pitch);
			gReadout = `${g.part.toUpperCase()} ${degOf(a) > 0 ? '+' : ''}${degOf(a)}°${e.shiftKey ? ' · snap' : ''}`;
		}
		const qs = qStore(q);
		if (g.deco && g.d0) {
			const { q: _old, ...rest } = g.d0;
			void _old;
			ondecomove?.(g.index, qs ? { ...rest, q: qs } : rest, 'move');
		} else {
			const { q: _old, ...rest } = g.t0;
			void _old;
			onmove?.(g.index, qs ? { ...rest, q: qs } : rest, 'move');
		}
	}

	/* ---------------------------------------------------------- move gizmo */

	/** Move gizmo centre (host px); `mg` is the drawn gizmo (null = hidden). */
	const mgz = { x: 0, y: 0, yaw: NaN, pitch: NaN, len: 0 };
	let mg = $state<MoveGizmo | null>(null);
	let mgEl = $state<SVGSVGElement>();
	let mHover = $state<MovePart | null>(null);
	let mDrag = $state<MovePart | null>(null);

	/** Pixels per world unit (horizontal, vertical) at the current zoom. */
	function pxPerWorld(): { pxX: number; pxY: number } {
		const r = canvas?.getBoundingClientRect();
		const sx = r && metrics ? r.width / metrics.width : 1;
		const cw = Math.max(1e-4, cellWorld);
		return { pxX: (sx * (metrics?.charW ?? 8)) / cw, pxY: (sx * (metrics?.lineHeight ?? 16) * 0.55) / cw };
	}
	/** Dragging the item body: free in the screen plane, or along the locked axis. */
	function bodyDelta(dx: number, dy: number, yawAt: number, pitchAt: number) {
		const { pxX, pxY } = pxPerWorld();
		return dragDelta(axisLock ?? 'free', dx, dy, yawAt, pxX, pxY, undefined, pitchAt);
	}

	function placeMove() {
		const h = selected >= 0 ? heads[selected] : selectedDeco >= 0 ? decoHeads[selectedDeco] : undefined;
		if (!moveOn() || !h || h.cx <= -50 || !metrics) {
			if (mg) mg = null;
			if (mgEl) mgEl.style.visibility = 'hidden';
			return;
		}
		const { padX, padY, charW, lineHeight } = metrics;
		mgz.x = canvasLeft + padX + (h.cx + 0.5) * charW;
		mgz.y = canvasTop + padY + (h.cy + 0.5) * lineHeight;
		const W = host?.clientWidth ?? 600;
		const L = Math.round(Math.max(coarse ? 64 : 52, Math.min(96, W * 0.16)));
		const g = gesture?.kind === 'mv' ? gesture : null;
		const yawNow = g ? g.yaw : yaw;
		const pitchNow = g ? g.pitch : pitch;
		if (!mg || Math.abs(yawNow - mgz.yaw) > 0.004 || !(Math.abs(pitchNow - mgz.pitch) <= 0.004) || L !== mgz.len) {
			const { pxX, pxY } = pxPerWorld();
			mgz.yaw = yawNow;
			mgz.pitch = pitchNow;
			mgz.len = L;
			mg = buildMoveGizmo(axisVectors(yawNow, pxX, pxY, gizmoPitch(pitchNow)), L);
		}
		if (mgEl) {
			mgEl.style.transform = `translate3d(${mgz.x.toFixed(1)}px, ${mgz.y.toFixed(1)}px, 0)`;
			mgEl.style.visibility = 'visible';
		}
	}

	function movePart(cx: number, cy: number, touch: boolean): MovePart | null {
		if (!mg || !moveOn()) return null;
		const p = hostPt(cx, cy);
		return moveHit(mg, p.x - mgz.x, p.y - mgz.y, touch || coarse ? 18 : 9);
	}

	function startMove(e: PointerEvent): boolean {
		let part = movePart(e.clientX, e.clientY, e.pointerType === 'touch');
		if (!part) return false;
		if (part === 'free' && axisLock) part = axisLock;
		const deco = selected < 0 && selectedDeco >= 0;
		const index = deco ? selectedDeco : selected;
		const d0 = deco ? dress?.deco?.[index] : undefined;
		if (deco && !d0) return false;
		const t0 = deco ? {} : { ...(flowers[index]?.t ?? {}) };
		try {
			host?.setPointerCapture(e.pointerId);
		} catch {
			/* not capturable */
		}
		const { pxX, pxY } = pxPerWorld();
		gesture = { kind: 'mv', part, index, deco, x0: e.clientX, y0: e.clientY, yaw, pitch, pxX, pxY, t0, d0: d0 ? { ...d0 } : undefined };
		vel = 0;
		mDrag = part;
		gReadout = moveReadout(part, { x: 0, y: 0, z: 0 }, false);
		if (deco) ondecomove?.(index, d0!, 'start');
		else onmove?.(index, t0, 'start');
		return true;
	}

	function dragMove(g: Extract<Gesture, { kind: 'mv' }>, e: PointerEvent) {
		const dd = dragDelta(g.part, e.clientX - g.x0, e.clientY - g.y0, g.yaw, g.pxX, g.pxY, undefined, g.pitch);
		const snap = e.shiftKey;
		const o = g.deco && g.d0 ? g.d0 : g.t0;
		const lim = g.deco ? DECO_MOVE_LIMIT : undefined;
		const nx = clampMove(snapMove((o.x ?? 0) + dd.x, snap && dd.x !== 0), lim);
		const ny = clampMove(snapMove((o.y ?? 0) + dd.y, snap && dd.y !== 0), lim);
		const nz = clampMove(snapMove((o.z ?? 0) + dd.z, snap && dd.z !== 0), lim);
		gReadout = moveReadout(g.part, { x: nx - (o.x ?? 0), y: ny - (o.y ?? 0), z: nz - (o.z ?? 0) }, snap);
		if (g.deco && g.d0) ondecomove?.(g.index, { ...g.d0, x: nx, y: ny, z: nz }, 'move');
		else onmove?.(g.index, { ...g.t0, x: nx, y: ny, z: nz }, 'move');
	}

	let ro: ResizeObserver | undefined;
	let io: IntersectionObserver | undefined;

	function wake() {
		if (!raf && onScreen && !document.hidden) raf = requestAnimationFrame(frame);
	}

	onMount(() => {
		io = new IntersectionObserver((entries) => {
			onScreen = entries.some((x) => x.isIntersecting);
			wake();
		});
		if (host) io.observe(host);
		document.addEventListener('visibilitychange', wake);
		host?.addEventListener('wheel', onWheel, { passive: false });
		waitForFonts().then(() => {
			sized = '';
			size();
		});
		raf = requestAnimationFrame(frame);
		ro = new ResizeObserver(() => {
			sized = '';
		});
		if (host) ro.observe(host);
	});

	onDestroy(() => {
		cardRO?.disconnect();
		if (raf) cancelAnimationFrame(raf);
		ro?.disconnect();
		io?.disconnect();
		if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', wake);
		host?.removeEventListener('wheel', onWheel);
	});
</script>

<div
	class="studio-stage"
	bind:this={host}
	style:--stage-bg={tone.css}
	style:cursor={locked ? 'copy' : cursor}
	onpointerdown={onPointerDown}
	onpointermove={onPointerMove}
	onpointerup={onPointerUp}
	onpointercancel={onPointerUp}
	role="application"
	aria-roledescription="bouquet stage"
	aria-label="Your bouquet. Click a flower to select it, drag to turn and tilt. G moves the selected flower, R rotates it, X Y Z lock an axis, scroll resizes it. Ctrl or Command with scroll zooms; Shift drag or middle-mouse drag pans while zoomed. Press ? for shortcuts."
>
	<canvas bind:this={canvas}></canvas>
	{#if gR}
		<svg
			bind:this={gizEl}
			class="gizmo"
			class:dragging={!!gDrag}
			width={gR * 2 + 40}
			height={gR * 2 + 40}
			viewBox="{-gR - 20} {-gR - 20} {gR * 2 + 40} {gR * 2 + 40}"
			aria-hidden="true"
		>
			<circle class="ball" class:hot={gHover === 'ball' || gDrag === 'ball'} r={gR * 0.82} />
			<circle class="core" r={gR * GIZMO_CORE} />
			<ellipse class="ring z" class:hot={gHover === 'z' || gDrag === 'z'} rx={gR} ry={gR} />
			<ellipse class="ring y" class:hot={gHover === 'y' || gDrag === 'y'} rx={gR} ry={gR * GIZMO_THIN} />
			<ellipse class="ring x" class:hot={gHover === 'x' || gDrag === 'x'} rx={gR * GIZMO_THIN} ry={gR} />
			<text class="lbl x" x={gR * GIZMO_THIN + 4} y={-gR + 10}>x</text>
			<text class="lbl y" x={gR + 4} y={-gR * GIZMO_THIN - 2}>y</text>
			<text class="lbl z" x={gR * 0.72} y={gR * 0.82}>z</text>
			{#if gReadout}
				<text class="read" y={-gR - 8} text-anchor="middle">{gReadout}</text>
			{/if}
		</svg>
	{/if}
	{#if mg}
		{@const L = mg.length * 1.5 + 24}
		<svg bind:this={mgEl} class="gizmo mover" width={L * 2} height={L * 2} viewBox="{-L} {-L} {L * 2} {L * 2}" aria-hidden="true">
			{#each ['xy', 'xz', 'yz'] as const as pl (pl)}
				{@const sq = mg.planes[pl]}
				{#if sq}
					<polygon class="plane {pl}" class:hot={mHover === pl || mDrag === pl} points={sq.map((p) => p.join(',')).join(' ')} />
				{/if}
			{/each}
			{#each ['x', 'y', 'z'] as const as a (a)}
				{@const [ax, ay] = mg.arrows[a]}
				{@const l = Math.hypot(ax, ay) || 1}
				{@const ux = ax / l}
				{@const uy = ay / l}
				<g class="arrow {a}" class:hot={mHover === a || mDrag === a || axisLock === a} class:dim={!!axisLock && axisLock !== a}>
					<line x1={ax * 0.2} y1={ay * 0.2} x2={ax - ux * 8} y2={ay - uy * 8} />
					<polygon points="{ax + ux * 4},{ay + uy * 4} {ax - ux * 8 - uy * 5},{ay - uy * 8 + ux * 5} {ax - ux * 8 + uy * 5},{ay - uy * 8 - ux * 5}" />
					<text class="lbl" x={ax + ux * 14} y={ay + uy * 14 + 4} text-anchor="middle">{a}</text>
				</g>
			{/each}
			<circle class="free" class:hot={mHover === 'free' || mDrag === 'free'} r={coarse ? 13 : 9} />
			{#if gReadout}
				<text class="read" y={-mg.length - 26} text-anchor="middle">{gReadout}</text>
			{/if}
		</svg>
	{/if}
	{#if zoom !== 1 || tilted}
		<div class="zoom-chip" role="group" aria-label="Stage zoom and tilt">
			<span>{zoom !== 1 ? `${Math.round(zoom * 100)}%` : 'tilt'}</span>
			<button type="button" onclick={resetZoom} onpointerdown={(e) => e.stopPropagation()} aria-label="Reset view" title="Reset view"><Icon name="rotate-ccw" size={12} /></button>
		</div>
	{/if}
	{#if preview && pvPt}
		<div class="drop-at" style:transform="translate3d({pvPt.x.toFixed(1)}px, {pvPt.y.toFixed(1)}px, 0)" aria-hidden="true">
			<span>plant here</span>
		</div>
	{/if}
</div>

<style>
	.studio-stage {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		background: var(--stage-bg);
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
		overflow: hidden;
		transition: background-color 0.45s ease;
	}
	canvas {
		display: block;
	}
	/* Rotate gizmo: dotted ASCII-ish rings, X red / Y green / Z blue. */
	.gizmo {
		position: absolute;
		left: 0;
		top: 0;
		translate: -50% -50%;
		pointer-events: none;
		overflow: visible;
		visibility: hidden;
		font-family: var(--mono, monospace);
	}
	.gizmo .ring {
		fill: none;
		stroke-width: 2.2;
		stroke-dasharray: 0.1 6;
		stroke-linecap: round;
		opacity: 0.85;
		transition: stroke-width 0.12s ease, opacity 0.12s ease;
	}
	.gizmo .ring.hot {
		stroke-width: 4;
		stroke-dasharray: 0.1 4.5;
		opacity: 1;
	}
	.gizmo .x {
		stroke: #ff4d5c;
		fill: #ff4d5c;
	}
	.gizmo .y {
		stroke: #3ee66b;
		fill: #3ee66b;
	}
	.gizmo .z {
		stroke: #4da3ff;
		fill: #4da3ff;
	}
	.gizmo .ring.x,
	.gizmo .ring.y,
	.gizmo .ring.z {
		fill: none;
	}
	.gizmo .ball {
		fill: rgba(255, 255, 255, 0.04);
		stroke: rgba(255, 255, 255, 0.28);
		stroke-width: 1;
		stroke-dasharray: 2 4;
	}
	.gizmo .core {
		fill: none;
		stroke: rgba(255, 255, 255, 0.35);
		stroke-width: 1;
		stroke-dasharray: 1 3;
	}
	.gizmo .ball.hot {
		fill: rgba(255, 255, 255, 0.1);
		stroke: rgba(255, 255, 255, 0.6);
	}
	.gizmo .lbl {
		stroke: none;
		font-size: 11px;
		font-weight: 700;
	}
	.gizmo .read {
		fill: #fff;
		stroke: #0b0e14;
		stroke-width: 3px;
		paint-order: stroke;
		font-size: 12px;
		font-weight: 700;
		letter-spacing: 0.06em;
	}
	/* Move gizmo: X/Y/Z arrows, plane squares, a free centre handle. */
	.mover .arrow line {
		stroke-width: 2.4;
		stroke-linecap: round;
		stroke-dasharray: 1 3.5;
	}
	.mover .arrow polygon {
		stroke: none;
	}
	.mover .arrow.hot line {
		stroke-width: 4;
		stroke-dasharray: none;
	}
	.mover .arrow.dim {
		opacity: 0.3;
	}
	.mover .arrow .lbl {
		stroke: none;
	}
	.mover .plane {
		stroke-width: 1.2;
		opacity: 0.55;
	}
	.mover .plane.hot {
		opacity: 0.95;
	}
	/* A plane square takes the colour of the axis it does NOT move along. */
	.mover .plane.xy {
		fill: rgba(77, 163, 255, 0.28);
		stroke: #4da3ff;
	}
	.mover .plane.xz {
		fill: rgba(62, 230, 107, 0.28);
		stroke: #3ee66b;
	}
	.mover .plane.yz {
		fill: rgba(255, 77, 92, 0.28);
		stroke: #ff4d5c;
	}
	.mover .free {
		fill: rgba(255, 255, 255, 0.12);
		stroke: rgba(255, 255, 255, 0.85);
		stroke-width: 1.5;
		stroke-dasharray: 2 2.5;
	}
	.mover .free.hot {
		fill: rgba(255, 255, 255, 0.3);
		stroke-dasharray: none;
	}
	.zoom-chip {
		position: absolute;
		left: 0.8rem;
		bottom: 0.8rem;
		z-index: 5;
		display: flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.15rem 0.2rem 0.15rem 0.55rem;
		background: var(--s-paper, #f1e9dc);
		color: var(--s-ink, #14110f);
		border: 2px solid var(--s-ink, #14110f);
		box-shadow: 3px 3px 0 var(--s-acid, #d7ff3d);
		font-family: var(--mono, monospace);
		font-size: 0.68rem;
		font-weight: 700;
		letter-spacing: 0.08em;
		cursor: default;
	}
	.zoom-chip button {
		display: grid;
		place-items: center;
		width: 1.4rem;
		height: 1.4rem;
		padding: 0;
		background: transparent;
		color: inherit;
		border: 0;
		cursor: pointer;
	}
	.zoom-chip button:hover,
	.zoom-chip button:focus-visible {
		background: var(--s-acid, #d7ff3d);
	}
	.drop-at {
		position: absolute;
		left: 0;
		top: 0;
		width: 0;
		height: 0;
		pointer-events: none;
	}
	.drop-at::before {
		content: '';
		position: absolute;
		left: -22px;
		top: -22px;
		width: 44px;
		height: 44px;
		border: 2px dashed var(--accent, #ff5b2e);
		border-radius: 50%;
		animation: drop-spin 3s linear infinite;
	}
	.drop-at span {
		position: absolute;
		left: 0;
		top: 28px;
		translate: -50% 0;
		white-space: nowrap;
		font: 600 10px/1 var(--mono, monospace);
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: #fff;
		background: rgba(11, 14, 20, 0.72);
		padding: 3px 6px;
	}
	@keyframes drop-spin {
		to {
			rotate: 1turn;
		}
	}
	@media (pointer: coarse) {
		.gizmo .ring {
			stroke-width: 3;
		}
		.mover .arrow line {
			stroke-width: 3.2;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.drop-at::before {
			animation: none;
		}
	}
</style>
