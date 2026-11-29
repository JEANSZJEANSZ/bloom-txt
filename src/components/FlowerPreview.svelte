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
	let ready = $state(false);
	let raf = 0;
	let yaw = 0.35;
	let last = 0;

	$effect(() => {
		waitForFonts().then(() => (ready = true));
	});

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
		else drawGridFast(ctx, renderBouquet3d(opts).grid, '', m, 1, dpr, tone);
	}

	function loop(ts: number) {
		raf = 0;
		if (!spin) return;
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

	onDestroy(() => {
		if (raf) cancelAnimationFrame(raf);
	});
</script>

<div class="fp" role="img" aria-label={label}><canvas bind:this={canvas} aria-hidden="true"></canvas></div>

<style>
	.fp {
		display: grid;
		place-items: center;
		line-height: 0;
	}
	canvas {
		max-width: 100%;
		height: auto;
		display: block;
	}
</style>
