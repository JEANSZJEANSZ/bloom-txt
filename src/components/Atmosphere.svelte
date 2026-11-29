<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { createSky, type SkyHandle } from '../lib/fx';
	import { prefersReducedMotion } from '../lib/motion';

	let {
		fireflies = true,
		petals = true,
		moon = true,
		intensity = 1,
		fixed = false,
	}: {
		fireflies?: boolean;
		petals?: boolean;
		moon?: boolean;
		intensity?: number;
		fixed?: boolean;
	} = $props();

	const reduced = prefersReducedMotion();
	let canvas: HTMLCanvasElement | undefined;
	let host: HTMLDivElement | undefined;
	let sky: SkyHandle | undefined;
	let raf = 0;
	let px = 0;
	let py = 0;
	let tx = 0;
	let ty = 0;
	let visible = true;

	function onMove(e: PointerEvent) {
		if (reduced || !host) return;
		const r = host.getBoundingClientRect();
		tx = ((e.clientX - r.left) / r.width - 0.5) * 2;
		ty = ((e.clientY - r.top) / r.height - 0.5) * 2;
	}

	function startLoop() {
		if (!raf) raf = requestAnimationFrame(frame);
	}

	function stopLoop() {
		if (raf) cancelAnimationFrame(raf);
		raf = 0;
	}

	// Ambient drift does not need 60fps: ~30fps halves the cost and reads the same.
	const FRAME_MS = 1000 / 30;
	let lastDraw = 0;

	function frame(now: number) {
		if (!visible || document.hidden) {
			raf = 0;
			return;
		}
		raf = requestAnimationFrame(frame);
		if (now - lastDraw < FRAME_MS - 2) return;
		lastDraw = now;
		px += (tx - px) * 0.12;
		py += (ty - py) * 0.12;
		sky?.draw(now, { x: px, y: py });
	}

	onMount(() => {
		if (!canvas) return;
		sky = createSky(canvas, { reduced, fireflies, petals });
		const ro = new ResizeObserver(() => {
			sky?.resize();
			// Reduced motion: one still frame, no loop.
			if (reduced) sky?.draw(performance.now(), { x: 0, y: 0 });
		});
		ro.observe(canvas);
		const io = new IntersectionObserver((entries) => {
			visible = entries.some((e) => e.isIntersecting && e.intersectionRatio > 0);
			if (reduced) return;
			if (visible && !document.hidden) startLoop();
			else stopLoop();
		});
		if (host) io.observe(host);
		if (reduced) {
			sky.draw(performance.now(), { x: 0, y: 0 });
			return () => {
				ro.disconnect();
				io.disconnect();
			};
		}
		const onVis = () => {
			if (document.hidden) stopLoop();
			else if (visible) startLoop();
		};
		document.addEventListener('visibilitychange', onVis);
		if (visible && !document.hidden) startLoop();
		return () => {
			ro.disconnect();
			io.disconnect();
			document.removeEventListener('visibilitychange', onVis);
			stopLoop();
		};
	});

	onDestroy(() => {
		cancelAnimationFrame(raf);
		sky?.destroy();
	});
</script>

<div class="sky" class:pinned={fixed} bind:this={host} style:--intensity={intensity} onpointermove={onMove} aria-hidden="true">
	<canvas bind:this={canvas}></canvas>
	{#if moon}
		<div class="moon-lift">
			<div class="glow"></div>
			<div class="moon"></div>
		</div>
		<div class="haze"></div>
	{/if}
</div>

<style>
	.sky.pinned {
		position: fixed;
		z-index: 0;
	}
	.sky {
		position: absolute;
		inset: 0;
		overflow: hidden;
		/* Paint containment keeps decor from ever widening the page. */
		contain: paint;
		pointer-events: none;
		background:
			radial-gradient(120% 80% at 50% 115%, rgba(40, 24, 60, 0.55), transparent 55%),
			radial-gradient(60% 50% at 80% 8%, rgba(255, 230, 190, 0.16), transparent 50%),
			radial-gradient(80% 60% at 10% 0%, rgba(80, 100, 170, 0.16), transparent 50%),
			linear-gradient(180deg, #07080f 0%, #0c101a 55%, #14101a 100%);
	}
	canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		display: block;
	}
	.moon-lift {
		position: absolute;
		top: 0;
		right: 0;
		width: min(46vw, 24rem);
		height: min(46vw, 24rem);
		pointer-events: none;
	}
	.glow {
		position: absolute;
		left: 50%;
		top: 28%;
		width: 70%;
		height: 70%;
		transform: translate(-50%, -50%);
		border-radius: 50%;
		background: radial-gradient(circle, rgba(255, 236, 200, 0.28) 0%, rgba(255, 236, 200, 0.08) 35%, transparent 65%);
	}
	.moon {
		position: absolute;
		left: 50%;
		top: 28%;
		width: clamp(4.5rem, 10vw, 8.5rem);
		height: clamp(4.5rem, 10vw, 8.5rem);
		transform: translate(-50%, -50%);
		border-radius: 50%;
		background: radial-gradient(circle at 35% 35%, #fffaf0, #f0e2c4 46%, #d9c49a 100%);
	}
	.haze {
		position: absolute;
		inset: auto 0 0;
		height: 38%;
		background: linear-gradient(180deg, transparent, rgba(20, 12, 28, 0.55));
	}
</style>
