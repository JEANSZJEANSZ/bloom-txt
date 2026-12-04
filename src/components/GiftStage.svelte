<script lang="ts">
	import Icon from './Icon.svelte';
	import { onDestroy, onMount } from 'svelte';
	import { drawGrid, drawGridFast, measureGrid, stageBg, waitForFonts, type DrawMetrics } from '../lib/draw';
	import { AUTO_YAW_SPEED, gridForDetail, prefersReducedMotion, SLOW_YAW_SPEED } from '../lib/motion';
	import { tiltDrag, tiltDrift } from '../lib/tilt';
	import { DEFAULT_DETAIL, DEFAULT_STYLE, styleOf } from '../lib/look';
	import { DEFAULT_RIBBON, type RibbonId } from '../lib/ribbon';
	import type { Dress } from '../lib/dress';
	import { renderBouquet as renderBouquet3d } from '../lib/render';
	import { densityFor } from '../lib/bouquet3d';
	import { renderBouquet as renderBouquetRetro } from '../lib/renderRetro';
	import type { CritterPlacement, Grid, Placement, RenderStyle } from '../lib/types';
	import { emptyGrid } from '../lib/stems';
	import type { Target } from '../lib/giftFx';

	export type GiftStageHandle = {
		getGrid: () => Grid;
		/** Freeze the turntable (and time) so a snapshot matches what will be drawn. */
		hold: (on: boolean) => void;
		setGrowth: (g: number) => void;
		grow: (to: number, seconds: number) => Promise<void>;
		growth: () => number;
		/** Cells of a frame at growth g, positioned relative to the canvas rect. */
		snapshot: (g?: number) => { targets: Target[]; size: number } | null;
		rect: () => DOMRect | null;
		resetView: () => void;
		setYaw: (y: number) => void;
		/** Brief zoom "breath", e.g. on a beat or when the bloom completes. */
		kick: (amount?: number) => void;
	};

	let {
		flowers,
		critters = [],
		note = '',
		renderStyle = DEFAULT_STYLE,
		detail = DEFAULT_DETAIL,
		ribbon = DEFAULT_RIBBON,
		dress,
		bg = '',
		label = 'bouquet.txt',
		handle = $bindable(),
		onadvance,
		startGrowth = 1,
		live = true,
		flat = false,
	}: {
		flowers: Placement[];
		critters?: CritterPlacement[];
		note?: string;
		renderStyle?: RenderStyle;
		detail?: number;
		ribbon?: RibbonId;
		dress?: Dress;
		bg?: string;
		label?: string;
		handle?: GiftStageHandle;
		onadvance?: () => void;
		startGrowth?: number;
		/** Render continuously; false keeps the last frame (off screen / hidden). */
		live?: boolean;
		/** Page shares the backdrop: no vignette, so the panel melts into it. */
		flat?: boolean;
	} = $props();

	const tone = $derived(flat ? { ...stageBg(bg), flat: true } : stageBg(bg));
	const look = $derived(styleOf(renderStyle));
	const reduced = prefersReducedMotion();

	// svelte-ignore state_referenced_locally
	let growthV = reduced ? 1 : startGrowth;
	let growAnim: { from: number; to: number; t0: number; dur: number; done: () => void } | null = null;
	let held = false;
	let autoRotate = $state(!reduced);
	let yaw = 0.35;
	let pitch = 0;
	let zoom = 1;
	let zoomTarget = 1;
	let kickV = 0;
	let vel = reduced ? 0 : AUTO_YAW_SPEED * 0.6;
	let vPitch = 0;
	let tiltIdle = 0;
	let time = 0;
	let grownAt = -1;
	let canvas: HTMLCanvasElement | undefined;
	let host: HTMLDivElement | undefined;
	let lastGrid: Grid = emptyGrid();
	let metrics: DrawMetrics | null = null;
	let raf = 0;
	let lastTs = 0;
	let dragging = $state(false);
	let dragMoved = false;
	let lastX = 0;
	let lastY = 0;
	let lastT = 0;
	const pointers = new Map<number, { x: number; y: number }>();
	let pinch0 = 0;
	let zoom0 = 1;
	const grid = { cols: 0, rows: 0 };
	let sizedKey = '';
	let onScreen = true;

	function opts(g: number) {
		return {
			flowers,
			critters,
			critterIntro: g >= 1 ? (reduced ? 1 : grownAt < 0 ? 0 : Math.min(1, (time - grownAt) / 0.85)) : 0,
			animateCritters: !reduced,
			growth: g,
			complete: g >= 1,
			yaw,
			pitch,
			zoom: zoom * (1 + kickV),
			time,
			sway: !reduced,
			particles: !reduced && g >= 1,
			cols: grid.cols,
			rows: grid.rows,
			ribbon,
			dress,
			// Magnified, finer points keep the petals dense (same trick as the maker stage).
			...(zoom > 1.6 && look !== 'retro' ? { fill: densityFor(grid.cols) / 1.6 } : {}),
		};
	}

	let sizeInKey = '';
	function size() {
		if (!canvas || !host) return false;
		const next = gridForDetail(detail, window.innerWidth, window.innerHeight, look);
		const hostW = Math.max(160, host.clientWidth);
		// Keep the whole panel (title bar + canvas + caption, ~70px of chrome)
		// on screen under the fixed top bar (~60px), so the bloom is never cut
		// off — phones in landscape too.
		const vh = window.visualViewport?.height ?? window.innerHeight;
		const inKey = `${hostW}|${vh}|${window.innerWidth}x${window.innerHeight}|${detail}|${look}|${note}`;
		if (inKey === sizeInKey && metrics) return true;
		sizeInKey = inKey;
		const maxCanvasH = Math.max(vh * 0.45, Math.min(vh * 0.78, vh - 164));
		const ctx0 = canvas.getContext('2d');
		if (!ctx0) return false;
		// Glyphs have a 3.5px floor: on a small panel use fewer, larger cells.
		const fitCols = (w: number) => {
			const fit = (w - 24) / (next.cols * 3.5 * 0.6);
			if (fit < 1) {
				next.rows = Math.max(18, Math.floor(next.rows * fit));
				next.cols = Math.max(40, Math.floor(next.cols * fit));
			}
		};
		let cssW = Math.round(hostW);
		fitCols(cssW);
		let m = measureGrid(ctx0, next.cols, next.rows, cssW, note);
		for (let k = 0; k < 3 && m.height > maxCanvasH; k++) {
			cssW = Math.max(110, Math.floor(cssW * (maxCanvasH / m.height)));
			fitCols(cssW);
			m = measureGrid(ctx0, next.cols, next.rows, cssW, note);
		}
		const key = `${cssW}|${next.cols}x${next.rows}|${look}|${note}`;
		if (key === sizedKey && metrics) return true;
		sizedKey = key;
		grid.cols = next.cols;
		grid.rows = next.rows;
		const ctx = canvas.getContext('2d');
		if (!ctx) return false;
		metrics = measureGrid(ctx, grid.cols, grid.rows, cssW, note);
		const dpr = Math.min(2, window.devicePixelRatio || 1);
		canvas.width = Math.round(metrics.width * dpr);
		canvas.height = Math.round(metrics.height * dpr);
		canvas.style.width = `${metrics.width}px`;
		canvas.style.height = `${metrics.height}px`;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		return true;
	}

	function draw() {
		if (!canvas || !size() || !metrics) return;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		const render = look === 'retro' ? renderBouquetRetro : renderBouquet3d;
		const out = render(opts(growthV));
		lastGrid = out.grid;
		const dpr = Math.min(2, window.devicePixelRatio || 1);
		if (look === 'retro') drawGrid(ctx, out.grid, note, metrics, 1, tone);
		else drawGridFast(ctx, out.grid, note, metrics, 1, dpr, tone);
	}

	function frame(ts: number) {
		raf = 0;
		const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 1 / 60;
		lastTs = ts;
		if (!held) {
			time += dt;
			if (growAnim) {
				const u = Math.min(1, (time - growAnim.t0) / growAnim.dur);
				const e = 1 - Math.pow(1 - u, 2.2);
				growthV = growAnim.from + (growAnim.to - growAnim.from) * e;
				if (u >= 1) {
					growthV = growAnim.to;
					const d = growAnim.done;
					growAnim = null;
					d();
				}
			}
			if (growthV >= 1 && grownAt < 0) grownAt = time;
			if (dragging) tiltIdle = 0;
			else {
				yaw += vel * dt;
				({ pitch, vPitch, idle: tiltIdle } = tiltDrift({ pitch, vPitch, idle: tiltIdle }, dt));
				if (autoRotate) vel += ((reduced ? SLOW_YAW_SPEED : AUTO_YAW_SPEED * 0.6) - vel) * Math.min(1, dt * 1.6);
				else {
					vel *= Math.pow(0.9, dt * 60);
					if (Math.abs(vel) < 0.01) vel = 0;
				}
			}
			zoom += (zoomTarget - zoom) * Math.min(1, dt * 8);
			kickV *= Math.pow(0.04, dt);
		}
		draw();
		if (live && onScreen) raf = requestAnimationFrame(frame);
	}

	function wake() {
		if (!raf && live) {
			lastTs = 0;
			raf = requestAnimationFrame(frame);
		}
	}

	$effect(() => {
		if (live) wake();
	});

	handle = {
		getGrid: () => lastGrid,
		hold(on) {
			held = on;
			if (!on) wake();
		},
		setGrowth(g) {
			if (growAnim) {
				const d = growAnim.done;
				growAnim = null;
				d();
			}
			growthV = reduced ? 1 : Math.max(0, Math.min(1, g));
			if (growthV < 1) grownAt = -1;
			draw();
		},
		grow(to, seconds) {
			return new Promise((res) => {
				if (reduced || seconds <= 0) {
					growthV = to;
					res();
					return;
				}
				growAnim = { from: growthV, to, t0: time, dur: seconds, done: res };
				wake();
			});
		},
		growth: () => growthV,
		snapshot(g) {
			if (!canvas || !size() || !metrics) return null;
			const render = look === 'retro' ? renderBouquetRetro : renderBouquet3d;
			const out = render({ ...opts(g ?? growthV), sway: false, particles: false, pick: false } as Parameters<typeof renderBouquet3d>[0]);
			const { padX, padY, charW, lineHeight, fontSize } = metrics;
			const targets: Target[] = [];
			for (let r = 0; r < out.grid.length; r++) {
				const row = out.grid[r];
				for (let c = 0; c < row.length; c++) {
					const cell = row[c];
					if (!cell || cell.ch === ' ') continue;
					targets.push({ x: padX + c * charW + charW / 2, y: padY + r * lineHeight + lineHeight / 2, ch: cell.ch, color: tone.ink.css(cell.color) });
				}
			}
			return { targets, size: fontSize };
		},
		rect: () => canvas?.getBoundingClientRect() ?? null,
		resetView,
		setYaw(y) {
			yaw = y;
			vel = 0;
		},
		kick(amount = 0.06) {
			if (!reduced) kickV = amount;
			wake();
		},
	};

	function resetView() {
		pitch = 0;
		zoomTarget = 1;
		vPitch = 0;
		wake();
	}

	function onDown(e: PointerEvent) {
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		host?.setPointerCapture(e.pointerId);
		if (pointers.size === 2) {
			const [a, b] = [...pointers.values()];
			pinch0 = Math.hypot(a.x - b.x, a.y - b.y);
			zoom0 = zoomTarget;
			dragMoved = true;
			return;
		}
		dragging = true;
		dragMoved = false;
		lastX = e.clientX;
		lastY = e.clientY;
		lastT = performance.now();
		wake();
	}

	function onMove(e: PointerEvent) {
		if (!pointers.has(e.pointerId)) return;
		pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (pointers.size === 2) {
			const [a, b] = [...pointers.values()];
			const d = Math.hypot(a.x - b.x, a.y - b.y);
			if (pinch0 > 0) zoomTarget = Math.max(0.7, Math.min(2.6, zoom0 * (d / pinch0)));
			return;
		}
		if (!dragging) return;
		const dx = e.clientX - lastX;
		const dy = e.clientY - lastY;
		if (Math.abs(dx) + Math.abs(dy) > 4) dragMoved = true;
		const now = performance.now();
		const dt = Math.max(0.008, (now - lastT) / 1000);
		const wpx = Math.max(200, host?.clientWidth ?? 400);
		yaw += (dx / wpx) * Math.PI;
		vel = Math.max(-8, Math.min(8, ((dx / wpx) * Math.PI) / dt));
		if (e.pointerType === 'mouse') {
			({ pitch, vPitch } = tiltDrag({ pitch, vPitch }, dy, wpx, dt));
		}
		lastX = e.clientX;
		lastY = e.clientY;
		lastT = now;
	}

	function onUp(e: PointerEvent) {
		pointers.delete(e.pointerId);
		try {
			host?.releasePointerCapture(e.pointerId);
		} catch {
			/* released */
		}
		if (pointers.size > 0) return;
		pinch0 = 0;
		if (!dragging) return;
		dragging = false;
		if (!dragMoved) onadvance?.();
	}

	function onWheel(e: WheelEvent) {
		// trackpad pinch arrives as ctrl+wheel; plain wheel keeps scrolling the page
		if (!e.ctrlKey && !e.metaKey) return;
		e.preventDefault();
		zoomTarget = Math.max(0.7, Math.min(2.6, zoomTarget * Math.exp(-e.deltaY * 0.004)));
		wake();
	}

	function toggleSpin() {
		autoRotate = !autoRotate;
		if (autoRotate && Math.abs(vel) < 0.05) vel = AUTO_YAW_SPEED * 0.3;
		wake();
	}

	function onKey(e: KeyboardEvent) {
		const t = e.target as HTMLElement | null;
		if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
		if (e.key === 'r' || e.key === 'R') toggleSpin();
		else if (e.key === '+' || e.key === '=') zoomTarget = Math.min(2.6, zoomTarget * 1.15);
		else if (e.key === '-' || e.key === '_') zoomTarget = Math.max(0.7, zoomTarget / 1.15);
		else if (e.key === 'ArrowLeft') vel -= 1.2;
		else if (e.key === 'ArrowRight') vel += 1.2;
		else return;
		wake();
	}

	let ro: ResizeObserver | undefined;
	let io: IntersectionObserver | undefined;
	let wheelOff: (() => void) | undefined;
	onMount(() => {
		io = new IntersectionObserver((es) => {
			onScreen = es.some((x) => x.isIntersecting);
			if (onScreen) wake();
		});
		if (host) io.observe(host);
		ro = new ResizeObserver(() => {
			sizedKey = '';
			draw();
		});
		if (host) ro.observe(host);
		waitForFonts().then(() => {
			sizedKey = '';
			draw();
		});
		const wheel = (e: WheelEvent) => onWheel(e);
		host?.addEventListener('wheel', wheel, { passive: false });
		wheelOff = () => host?.removeEventListener('wheel', wheel);
		draw();
		wake();
	});
	onDestroy(() => {
		if (raf) cancelAnimationFrame(raf);
		ro?.disconnect();
		io?.disconnect();
		wheelOff?.();
	});
</script>

<svelte:window onkeydown={onKey} />

<figure class="stage" class:light={tone.light} style:--stage-bg={tone.css}>
	<header class="bar">
		<span class="lbl"><i class="dot" aria-hidden="true"></i>{label}</span>
		<span class="ctl">
			<button type="button" onclick={toggleSpin} aria-pressed={!autoRotate} aria-label={autoRotate ? 'Pause the turntable' : 'Spin the bouquet'} title="Pause / spin (R)"><Icon name={autoRotate ? 'pause' : 'play'} size={14} /></button>
			<button type="button" onclick={() => ((zoomTarget = Math.max(0.7, zoomTarget / 1.15)), wake())} aria-label="Zoom out"><Icon name="minus" size={14} /></button>
			<button type="button" onclick={() => ((zoomTarget = Math.min(2.6, zoomTarget * 1.15)), wake())} aria-label="Zoom in"><Icon name="plus" size={14} /></button>
			<button type="button" onclick={resetView} aria-label="Reset the view" title="Reset view"><Icon name="rotate-ccw" size={14} /></button>
		</span>
	</header>
	<div
		class="body"
		class:grabbing={dragging}
		bind:this={host}
		onpointerdown={onDown}
		onpointermove={onMove}
		onpointerup={onUp}
		onpointercancel={onUp}
		ondblclick={resetView}
		role="img"
		aria-label="Your bouquet, in turning ASCII. Drag to turn it, pinch or use the buttons to zoom."
	>
		<canvas bind:this={canvas}></canvas>
	</div>
	<figcaption>drag to turn · pinch or ± to zoom · double-tap to reset</figcaption>
</figure>

<style>
	.stage {
		--stage-bg: #0b0e14;
		margin: 0;
		background: var(--stage-bg);
		border: 3px solid #14110f;
		box-shadow: 10px 10px 0 #ff5b2e;
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.bar {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.6rem;
		background: #14110f;
		color: #d7ff3d;
		font-family: var(--mono);
		font-size: 0.68rem;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		padding: 0.35rem 0.4rem 0.35rem 0.7rem;
	}
	.lbl {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.dot {
		width: 7px;
		height: 7px;
		flex: none;
		background: #ff5b2e;
		border-radius: 50%;
		animation: live 1.6s steps(2, jump-none) infinite;
	}
	@keyframes live {
		50% {
			opacity: 0.25;
		}
	}
	.ctl {
		display: flex;
		gap: 0.25rem;
		flex: none;
	}
	.ctl button {
		font-family: var(--mono);
		font-size: 0.78rem;
		min-width: 1.9rem;
		height: 1.7rem;
		background: transparent;
		color: #f1e9dc;
		border: 1.5px solid rgba(241, 233, 220, 0.35);
		cursor: pointer;
		padding: 0 0.35rem;
	}
	.ctl button:hover {
		border-color: #d7ff3d;
		color: #d7ff3d;
	}
	.ctl button[aria-pressed='true'] {
		background: #ff5b2e;
		border-color: #ff5b2e;
		color: #14110f;
	}
	.ctl button:focus-visible {
		outline: 2px solid #d7ff3d;
		outline-offset: 1px;
	}
	.body {
		display: grid;
		place-items: center;
		line-height: 0;
		cursor: grab;
		touch-action: pan-y;
		user-select: none;
		-webkit-user-select: none;
		overflow: hidden;
		padding: 4px 0;
	}
	.body.grabbing {
		cursor: grabbing;
	}
	canvas {
		display: block;
		max-width: 100%;
		margin: 0 auto;
	}
	figcaption {
		font-family: var(--mono);
		font-size: 0.62rem;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: rgba(241, 233, 220, 0.45);
		text-align: center;
		padding: 0.35rem 0.5rem 0.5rem;
	}
	.stage.light figcaption {
		color: rgba(20, 17, 15, 0.55);
	}
	@media (max-width: 700px) {
		.stage {
			box-shadow: 6px 6px 0 #ff5b2e;
		}
	}
	/* Backdrop-themed receiver: the panel is part of the page, a quiet frame only. */
	:global(.page.themed) .stage {
		border: 1.5px solid var(--pg-frame);
		box-shadow: none;
	}
	:global(.page.themed) .bar {
		background: transparent;
		color: var(--pg-fg-soft);
		border-bottom: 1px dashed var(--pg-frame);
	}
	:global(.page.themed) .dot {
		background: var(--pg-accent);
	}
	:global(.page.themed) .ctl button {
		color: var(--pg-fg);
		border-color: var(--pg-glass-line);
	}
	:global(.page.themed) .ctl button:hover {
		border-color: var(--pg-hl);
		color: var(--pg-hl);
	}
	:global(.page.themed) .ctl button[aria-pressed='true'] {
		background: var(--pg-accent);
		border-color: var(--pg-accent);
		color: var(--pg-accent-ink);
	}
	:global(.page.themed) figcaption {
		color: var(--pg-fg-faint);
	}
</style>
