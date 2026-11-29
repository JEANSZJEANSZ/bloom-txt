<script lang="ts">
	import { onDestroy } from 'svelte';
	import { drawGrid, drawGridFast, measureGrid, stageBg, waitForFonts } from '../lib/draw';
	import { DEFAULT_STYLE, styleOf } from '../lib/look';
	import { renderBouquet as renderBouquet3d } from '../lib/render';
	import { renderBouquet as renderBouquetRetro } from '../lib/renderRetro';
	import type { Placement, RenderStyle } from '../lib/types';

	/**
	 * A tiny live render of one flower head. Still by default; turns slowly
	 * while `spin` is on (hover / focus), at a light ~24fps.
	 */
	let {
		flower,
		label,
		renderStyle = DEFAULT_STYLE,
		width = 150,
		spin = false,
		bg = '14110f',
		short = false,
	}: { flower: Placement; label: string; renderStyle?: RenderStyle; width?: number; spin?: boolean; bg?: string; short?: boolean } = $props();

	const look = $derived(styleOf(renderStyle));
	let canvas: HTMLCanvasElement | undefined = $state();
	let host: HTMLDivElement | undefined = $state();
	let ready = $state(false);
	let raf = 0;
	let yaw = 0.35;
	let last = 0;
	/**
	 * Still frames are kept as an image: a static <canvas> can be wiped by the
	 * browser (GPU switch, sleep/wake, memory pressure) and nothing would ever
	 * repaint it, which showed up as blank black seed packets.
	 */
	let snap = $state('');
	let snapUrl = '';
	let snapSeq = 0;
	let drewSize = '';
	let cssW = $state('');

	$effect(() => {
		waitForFonts().then(() => (ready = true));
	});

	function snapshot() {
		const c = canvas;
		if (!c || !c.width || typeof c.toBlob !== 'function') return;
		const seq = ++snapSeq;
		c.toBlob((b) => {
			if (!b || seq !== snapSeq) return;
			const url = URL.createObjectURL(b);
			if (snapUrl) URL.revokeObjectURL(snapUrl);
			snapUrl = url;
			snap = url;
		});
	}

	/** Re-render the still (and refresh its snapshot). */
	function refresh() {
		drewSize = '';
		draw();
	}

	function draw() {
		const c = canvas;
		if (!c || !ready) return;
		const ctx = c.getContext('2d');
		if (!ctx) return;
		const retro = look === 'retro';
		const cols = retro ? 30 : 58;
		// `short`: a wide head-only crop for compact packets.
		const rows = retro ? (short ? 11 : 18) : short ? 22 : 40;
		const m = measureGrid(ctx, cols, rows, width, '');
		const dpr = Math.min(1.5, window.devicePixelRatio || 1);
		const w = Math.round(m.width * dpr);
		if (c.width !== w) {
			c.width = w;
			c.height = Math.round(m.height * dpr);
			c.style.width = `${m.width}px`;
			c.style.height = `${m.height}px`;
		}
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		const opts = {
			flowers: [flower],
			complete: true,
			growth: 1,
			focus: true,
			yaw,
			time: 0,
			cols,
			rows,
			stars: false,
			particles: false,
			sway: false,
			fill: retro ? 0 : undefined,
		};
		const tone = stageBg(bg);
		if (retro) drawGrid(ctx, renderBouquetRetro(opts).grid, '', m, 1, tone);
		else drawGridFast(ctx, renderBouquet3d({ ...opts, pick: false }).grid, '', m, 1, dpr, tone);
		drewSize = `${c.width}x${c.height}`;
		cssW = c.style.width;
		if (!spin) snapshot();
	}

	function loop(ts: number) {
		raf = 0;
		if (!spin) {
			// Settle on a still frame (and its snapshot) when the spin stops.
			draw();
			return;
		}
		raf = requestAnimationFrame(loop);
		if (ts - last < 40) return;
		const dt = last ? Math.min(0.1, (ts - last) / 1000) : 0.04;
		last = ts;
		yaw += dt * 1.6;
		draw();
	}

	$effect(() => {
		void flower;
		void look;
		void bg;
		draw();
	});

	$effect(() => {
		if (spin && !raf) {
			last = 0;
			raf = requestAnimationFrame(loop);
		}
	});

	$effect(() => {
		const c = canvas;
		const h = host;
		if (!c || !h) return;
		// Repaint whenever the browser may have dropped the canvas, or the
		// packet scrolls back into view / changes size.
		const onRestore = () => refresh();
		c.addEventListener('contextrestored', onRestore);
		const io = new IntersectionObserver((es) => {
			if (es.some((e) => e.isIntersecting) && (!snap || drewSize !== `${c.width}x${c.height}`)) refresh();
		});
		io.observe(h);
		const ro = new ResizeObserver(() => {
			if (c.width && drewSize !== `${c.width}x${c.height}`) refresh();
		});
		ro.observe(h);
		const onVis = () => {
			if (!document.hidden && !snap) refresh();
		};
		document.addEventListener('visibilitychange', onVis);
		return () => {
			c.removeEventListener('contextrestored', onRestore);
			io.disconnect();
			ro.disconnect();
			document.removeEventListener('visibilitychange', onVis);
		};
	});

	onDestroy(() => {
		if (raf) cancelAnimationFrame(raf);
		snapSeq++;
		if (snapUrl) URL.revokeObjectURL(snapUrl);
	});
</script>

<div class="fp" role="img" aria-label={label} bind:this={host}>
	<canvas bind:this={canvas} aria-hidden="true" class:off={!spin && !!snap}></canvas>
	{#if snap && !spin}
		<img src={snap} alt="" aria-hidden="true" draggable="false" style:width={cssW} />
	{/if}
</div>

<style>
	.fp {
		display: grid;
		place-items: center;
		line-height: 0;
	}
	.fp {
		position: relative;
	}
	canvas,
	img {
		max-width: 100%;
		height: auto;
		display: block;
		grid-area: 1 / 1;
		pointer-events: none;
		user-select: none;
	}
	canvas.off {
		visibility: hidden;
	}
</style>
