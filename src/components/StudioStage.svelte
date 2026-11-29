<script lang="ts" module>
	import type { FlowerTransform, Grid } from '../lib/types';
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
		/** Bounding box of the stage area (drop target). */
		rect: () => DOMRect | null;
	};
	export type MovePhase = 'start' | 'move' | 'end';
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
	import { pickFlowerRetro, renderBouquet as renderBouquetRetro } from '../lib/renderRetro';
	import type { CritterPlacement, Placement, RenderStyle } from '../lib/types';
	import { emptyGrid } from '../lib/stems';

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
		handle = $bindable(),
		anchor,
		onselect,
		onmove,
		onscale,
		ongrown,
		onrotate,
		ondeco,
		ondecomove,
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
		rect: () => host?.getBoundingClientRect() ?? null,
	};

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
		if (gesture?.kind !== 'spin' && gesture?.kind !== 'move' && gesture?.kind !== 'pinch' && gesture?.kind !== 'dmove') {
			yaw += vel * dt;
			if (autoRotate && selected < 0 && selectedDeco < 0) {
				const target = reduced ? SLOW_YAW_SPEED : AUTO_YAW_SPEED;
				vel += (target - vel) * Math.min(1, dt * 2.2);
			} else {
				vel *= Math.pow(0.9, dt * 60);
				if (Math.abs(vel) < 0.01) vel = 0;
			}
		}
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
		const opts = {
			flowers,
			critters,
			critterIntro: intro,
			animateCritters: !reduced,
			growth,
			complete: growth >= 1,
			yaw,
			time,
			sway: !reduced && gesture?.kind !== 'move' && gesture?.kind !== 'dmove',
			particles: !reduced,
			cols,
			rows,
			ribbon,
			dress,
			selected: selected >= 0 ? selected : undefined,
			selectedDeco: selectedDeco >= 0 ? selectedDeco : undefined,
			holdCamera: gesture?.kind === 'move' || gesture?.kind === 'pinch' || gesture?.kind === 'dmove',
			bloomIn,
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

		if (anchor) placeAnchor(anchor, (out as { selBox?: SelBox }).selBox);

		const sink = (window as unknown as { __bloomStagePerf?: { times: number[]; stamps: number[] } }).__bloomStagePerf;
		if (sink) {
			sink.times.push(performance.now() - t0);
			sink.stamps.push(t0);
		}
	}

	/* ------------------------------------------------------------ gestures */

	type Gesture =
		| { kind: 'spin'; lastX: number; lastT: number; moved: boolean }
		| { kind: 'move'; index: number; x0: number; y0: number; t0: FlowerTransform; yaw: number; moved: boolean }
		| { kind: 'pinch'; index: number; d0: number; last: number }
		| { kind: 'dmove'; index: number; x0: number; y0: number; d0: Deco; yaw: number; moved: boolean };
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
		if (locked || (e.pointerType === 'mouse' && e.button !== 0)) return;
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
		const dhit = pickD(e.clientX, e.clientY);
		if (dhit >= 0 && dress?.deco?.[dhit]) {
			if (dhit !== selectedDeco) ondeco?.(dhit);
			gesture = { kind: 'dmove', index: dhit, x0: e.clientX, y0: e.clientY, d0: { ...dress.deco[dhit] }, yaw, moved: false };
			vel = 0;
			cursor = 'move';
			return;
		}
		const hit = pick(e.clientX, e.clientY);
		if (hit >= 0) {
			if (hit !== selected) onselect?.(hit);
			gesture = { kind: 'move', index: hit, x0: e.clientX, y0: e.clientY, t0: { ...(flowers[hit]?.t ?? {}) }, yaw, moved: false };
			vel = 0;
			cursor = 'move';
		} else {
			gesture = { kind: 'spin', lastX: e.clientX, lastT: performance.now(), moved: false };
			cursor = 'grabbing';
		}
	}

	function clamp(v: number, lo: number, hi: number) {
		return Math.max(lo, Math.min(hi, v));
	}

	function onPointerMove(e: PointerEvent) {
		if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (!gesture) {
			if (e.pointerType === 'mouse' && !locked && growth >= 1) hoverPick(e.clientX, e.clientY);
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
			if (Math.abs(dx) > 2) gesture.moved = true;
			const now = performance.now();
			const dts = Math.max(0.008, (now - gesture.lastT) / 1000);
			const w = Math.max(200, host?.clientWidth ?? 600);
			yaw += (dx / w) * Math.PI * 1.4;
			vel = clamp(((dx / w) * Math.PI * 1.4) / dts, -8, 8);
			gesture.lastX = e.clientX;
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
			const right = dCols * cellWorld;
			const up = (-dRows * cellWorld) / 0.55;
			const d = gesture.d0;
			ondecomove?.(
				gesture.index,
				{
					...d,
					x: clamp((d.x ?? 0) + right * Math.cos(gesture.yaw), -0.8, 0.8),
					z: clamp((d.z ?? 0) + right * Math.sin(gesture.yaw), -0.8, 0.8),
					y: clamp((d.y ?? 0) + up, -0.8, 0.8),
				},
				'move',
			);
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
		const right = dCols * cellWorld;
		const up = (-dRows * cellWorld) / 0.55;
		const t = gesture.t0;
		const next: FlowerTransform = {
			...t,
			x: clamp((t.x ?? 0) + right * Math.cos(gesture.yaw), -0.8, 0.8),
			z: clamp((t.z ?? 0) + right * Math.sin(gesture.yaw), -0.8, 0.8),
			y: clamp((t.y ?? 0) + up, -0.8, 0.8),
		};
		onmove?.(gesture.index, next, 'move');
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
		if (g.kind === 'dmove') {
			if (g.moved) ondecomove?.(g.index, dress?.deco?.[g.index] ?? g.d0, 'end');
		} else if (g.kind === 'move') {
			if (g.moved) onmove?.(g.index, flowers[g.index]?.t ?? {}, 'end');
		} else if (!g.moved) {
			onselect?.(-1);
		}
	}

	let wheelTimer = 0;
	function onWheel(e: WheelEvent) {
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
	aria-label="Your bouquet. Drag empty space to spin it, drag a flower to move it, scroll to resize the selected flower. Press ? for shortcuts."
>
	<canvas bind:this={canvas}></canvas>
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
</style>
