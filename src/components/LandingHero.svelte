<script lang="ts">
	import Icon from './Icon.svelte';
	import { onMount } from 'svelte';
	import { DEFAULT_FLOWERS } from '../lib/defaults';
	import { drawGridFast, measureGrid, stageBg, waitForFonts } from '../lib/draw';
	import { prefersReducedMotion } from '../lib/motion';
	import { renderBouquet } from '../lib/render';
	import type { Dress } from '../lib/dress';

	let { oncompose }: { oncompose?: () => void } = $props();

	const reduced = prefersReducedMotion();
	const params = typeof window !== 'undefined' ? new URLSearchParams(location.search) : null;
	const skip = Boolean(params && (params.get('intro') === 'done' || params.has('studio')));

	let heroEl: HTMLElement | undefined = $state();
	let stageEl: HTMLDivElement | undefined = $state();
	let canvas: HTMLCanvasElement | undefined = $state();
	let shown = $state(skip || reduced);

	const DRESS: Dress = { bow: 'big', wrap: 'kraft', deco: [{ id: 'tag', text: 'for you' }, { id: 'sparkle' }] };
	const FLOWERS = DEFAULT_FLOWERS.slice(0, 9);
	const COLS = 64;
	const ROWS = 40;

	/*
	 * A small live ASCII bouquet, the same renderer as the studio: a light
	 * grid at ~15fps, only while the hero is on screen.
	 */
	let yaw = 0.5;
	let raf = 0;
	let last = 0;
	let onScreen = true;
	let ready = false;

	function draw() {
		const c = canvas;
		const host = stageEl;
		if (!c || !host || !ready) return;
		const ctx = c.getContext('2d');
		if (!ctx) return;
		const w = host.clientWidth;
		if (!w) return;
		const m = measureGrid(ctx, COLS, ROWS, w, '');
		const dpr = Math.min(1.5, window.devicePixelRatio || 1);
		const pw = Math.round(m.width * dpr);
		if (c.width !== pw) {
			c.width = pw;
			c.height = Math.round(m.height * dpr);
			c.style.width = `${m.width}px`;
			c.style.height = `${m.height}px`;
		}
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		const out = renderBouquet({
			flowers: FLOWERS,
			complete: true,
			yaw,
			time: last / 1000,
			cols: COLS,
			rows: ROWS,
			ribbon: 'cream',
			dress: DRESS,
			sway: false,
			particles: false,
			stars: false,
			pick: false,
		});
		drawGridFast(ctx, out.grid, '', m, 1, dpr, stageBg('14110f'));
	}

	function loop(ts: number) {
		raf = 0;
		if (!onScreen || document.hidden) return;
		raf = requestAnimationFrame(loop);
		if (ts - last < 66) return;
		const dt = last ? Math.min(0.2, (ts - last) / 1000) : 0.066;
		last = ts;
		yaw += dt * 0.35;
		draw();
	}
	function wake() {
		if (!raf && !reduced && onScreen && !document.hidden) raf = requestAnimationFrame(loop);
	}

	onMount(() => {
		let r0 = 0;
		if (!shown) r0 = requestAnimationFrame(() => (shown = true));
		waitForFonts().then(() => {
			ready = true;
			draw();
			wake();
		});
		const io = new IntersectionObserver((es) => {
			onScreen = es.some((e) => e.isIntersecting);
			wake();
		});
		if (heroEl) io.observe(heroEl);
		const ro = new ResizeObserver(() => draw());
		if (stageEl) ro.observe(stageEl);
		document.addEventListener('visibilitychange', wake);
		return () => {
			cancelAnimationFrame(r0);
			if (raf) cancelAnimationFrame(raf);
			io.disconnect();
			ro.disconnect();
			document.removeEventListener('visibilitychange', wake);
		};
	});

	function compose() {
		oncompose?.();
	}

	const STEPS = [
		['01', 'Pick seed packets', 'twelve wildflowers, any colour'],
		['02', 'Draw your own', 'sketch a petal, a core, a bow → 3D'],
		['03', 'Dress it up', 'wrap, ribbon, tags, pearls, butterflies'],
		['04', 'Send the link', 'the whole gift lives in the URL'],
	];
</script>

<section class="hero" bind:this={heroEl} aria-label="Bloom.txt">
	<div class="grid" class:in={shown} data-intro={shown ? 'ready' : 'playing'}>
		<div class="paper">
			<p class="kicker"><span>No.01</span> a letter, in flowers</p>
			<h1><span class="bloom">Bloom</span><span class="txt">.txt</span></h1>
			<p class="tag">Wildflowers, even out of season. Compose an ASCII bouquet, draw your own blooms, write a note — and send it as a link.</p>
			<ol class="steps">
				{#each STEPS as [n, t, s] (n)}
					<li><small>{n}</small><b>{t}</b><span>{s}</span></li>
				{/each}
			</ol>
			<div class="actions">
				<button type="button" class="cta" onclick={compose}><Icon name="pencil" /> Compose a bouquet <i aria-hidden="true"><Icon name="arrow-right" /></i></button>
				<span class="free">free · no account · no server</span>
			</div>
		</div>

		<div class="stage-card">
			<div class="bar" aria-hidden="true">
				<span>bouquet.txt</span><span>live 3D</span>
			</div>
			<div class="stage" bind:this={stageEl} role="img" aria-label="A turning ASCII bouquet tied with a bow">
				<canvas bind:this={canvas} aria-hidden="true"></canvas>
			</div>
			<div class="packets" aria-hidden="true">
				<span class="pk" style:--c="#ff5b2e"><i>@</i>Poppy</span>
				<span class="pk" style:--c="#b46bff"><i>%</i>Lavender</span>
				<span class="pk mine"><i><Icon name="pencil" size={12} /></i>Mine</span>
			</div>
		</div>
	</div>
	<button type="button" class="scroll" onclick={compose} aria-label="Scroll to the studio">
		<span aria-hidden="true"><Icon name="download" size={12} /> studio</span>
	</button>
</section>

<style>
	.hero {
		position: relative;
		min-height: 100svh;
		display: grid;
		place-items: center;
		overflow: clip;
		contain: paint;
		background:
			radial-gradient(circle at 1px 1px, rgba(20, 17, 15, 0.14) 1px, transparent 1.4px) 0 0 / 18px 18px,
			var(--s-paper);
		color: var(--s-ink);
		padding: 2.5rem 1.2rem 4rem;
	}
	.grid {
		width: min(1120px, 100%);
		display: grid;
		grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr);
		gap: clamp(1.4rem, 3vw, 2.6rem);
		align-items: center;
		opacity: 0;
		transform: translateY(10px);
		transition:
			opacity 0.6s var(--ease-out),
			transform 0.6s var(--ease-out);
	}
	.grid.in {
		opacity: 1;
		transform: none;
	}
	.paper {
		background: var(--s-paper);
		border: 3px solid var(--s-ink);
		box-shadow: 10px 10px 0 var(--s-accent);
		padding: clamp(1.2rem, 3vw, 2.2rem);
		min-width: 0;
	}
	.kicker {
		margin: 0 0 0.8rem;
		font-family: var(--mono);
		font-size: 0.72rem;
		letter-spacing: 0.18em;
		text-transform: uppercase;
		color: var(--s-accent);
		display: flex;
		gap: 0.7rem;
		align-items: center;
	}
	.kicker span {
		background: var(--s-ink);
		color: var(--s-paper);
		padding: 0.15rem 0.45rem;
		letter-spacing: 0.08em;
	}
	h1 {
		margin: 0;
		line-height: 0.85;
		font-weight: 400;
		display: flex;
		align-items: flex-end;
		flex-wrap: wrap;
		gap: 0.15em;
	}
	.bloom {
		font-family: var(--serif);
		font-style: italic;
		font-weight: 500;
		font-size: clamp(3.6rem, 11vw, 7.4rem);
		letter-spacing: -0.045em;
	}
	.txt {
		font-family: var(--mono);
		font-size: clamp(1.2rem, 3.2vw, 2rem);
		background: var(--s-accent);
		color: var(--s-ink);
		border: 2px solid var(--s-ink);
		box-shadow: 3px 3px 0 var(--s-ink);
		padding: 0.05em 0.3em 0.1em;
		margin-bottom: 0.45em;
		transform: rotate(-3deg);
	}
	.tag {
		margin: 1rem 0 1.2rem;
		max-width: 31rem;
		font-size: 1.04rem;
		line-height: 1.55;
	}
	.steps {
		list-style: none;
		margin: 0 0 1.4rem;
		padding: 0;
		display: grid;
		grid-template-columns: 1fr 1fr;
		border: 2px solid var(--s-ink);
	}
	.steps li {
		padding: 0.55rem 0.7rem;
		display: grid;
		gap: 0.1rem;
		border-right: 2px solid var(--s-ink);
		border-bottom: 2px solid var(--s-ink);
		min-width: 0;
	}
	.steps li:nth-child(2n) {
		border-right: 0;
	}
	.steps li:nth-last-child(-n + 2) {
		border-bottom: 0;
	}
	.steps small {
		font-family: var(--mono);
		font-size: 0.66rem;
		color: var(--s-accent);
		letter-spacing: 0.1em;
	}
	.steps b {
		font-family: var(--serif);
		font-weight: 500;
		font-size: 1.12rem;
		letter-spacing: -0.02em;
	}
	.steps span {
		font-family: var(--mono);
		font-size: 0.68rem;
		opacity: 0.7;
	}
	.actions {
		display: flex;
		align-items: center;
		gap: 1rem;
		flex-wrap: wrap;
	}
	.cta {
		font-family: var(--mono);
		font-size: 0.95rem;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		background: var(--s-accent);
		color: var(--s-ink);
		border: 3px solid var(--s-ink);
		box-shadow: 5px 5px 0 var(--s-ink);
		padding: 0.85rem 1.3rem;
		cursor: pointer;
		transition:
			transform 0.15s var(--ease-out),
			box-shadow 0.15s var(--ease-out);
	}
	.cta i {
		font-style: normal;
		display: inline-block;
		transition: transform 0.15s var(--ease-out);
	}
	.cta:hover {
		transform: translate(-2px, -2px);
		box-shadow: 7px 7px 0 var(--s-ink);
	}
	.cta:hover i {
		transform: translateX(3px);
	}
	.cta:active {
		transform: translate(3px, 3px);
		box-shadow: 2px 2px 0 var(--s-ink);
	}
	.cta:focus-visible,
	.scroll:focus-visible {
		outline: 3px solid var(--s-acid);
		outline-offset: 3px;
	}
	.free {
		font-family: var(--mono);
		font-size: 0.7rem;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		opacity: 0.65;
	}
	.stage-card {
		position: relative;
		background: var(--s-ink);
		border: 3px solid var(--s-ink);
		box-shadow: 10px 10px 0 var(--s-acid);
		min-width: 0;
		transform: rotate(1deg);
	}
	.bar {
		display: flex;
		justify-content: space-between;
		font-family: var(--mono);
		font-size: 0.66rem;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: var(--s-acid);
		padding: 0.45rem 0.7rem;
		border-bottom: 2px solid #2b2522;
	}
	.stage {
		line-height: 0;
		display: grid;
		place-items: center;
		min-height: 220px;
		aspect-ratio: 1 / 1.05;
		overflow: hidden;
	}
	.stage canvas {
		max-width: 100%;
		display: block;
	}
	.packets {
		position: absolute;
		left: -1.2rem;
		bottom: -1.4rem;
		display: flex;
		gap: 0.5rem;
	}
	.pk {
		background: var(--s-paper);
		color: var(--s-ink);
		border: 2px solid var(--s-ink);
		box-shadow: 3px 3px 0 var(--s-ink);
		font-family: var(--mono);
		font-size: 0.66rem;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		padding: 0.35rem 0.5rem;
		display: flex;
		gap: 0.35rem;
		align-items: center;
	}
	.pk:nth-child(1) {
		transform: rotate(-4deg);
	}
	.pk:nth-child(2) {
		transform: rotate(2deg);
	}
	.pk:nth-child(3) {
		transform: rotate(-1deg);
	}
	.pk i {
		font-style: normal;
		font-weight: 700;
		color: var(--c);
		text-shadow: 0 0 1px var(--s-ink);
	}
	.pk.mine {
		background: var(--s-accent);
	}
	.pk.mine i {
		color: var(--s-ink);
	}
	.scroll {
		position: absolute;
		bottom: 1rem;
		left: 50%;
		transform: translateX(-50%);
		border: 2px solid var(--s-ink);
		background: var(--s-paper);
		color: var(--s-ink);
		font-family: var(--mono);
		font-size: 0.7rem;
		text-transform: uppercase;
		letter-spacing: 0.12em;
		cursor: pointer;
		padding: 0.35rem 0.7rem;
		box-shadow: 3px 3px 0 var(--s-ink);
	}
	@media (max-width: 820px) {
		.grid {
			grid-template-columns: minmax(0, 1fr);
		}
		.stage-card {
			transform: none;
			margin: 0 0.6rem 1.2rem 0;
		}
		.packets {
			left: 0.4rem;
		}
		.paper {
			box-shadow: 6px 6px 0 var(--s-accent);
		}
		.stage-card {
			box-shadow: 6px 6px 0 var(--s-acid);
		}
	}
	@media (max-width: 420px) {
		.steps {
			grid-template-columns: 1fr;
		}
		.steps li {
			border-right: 0 !important;
			border-bottom: 2px solid var(--s-ink) !important;
		}
		.steps li:last-child {
			border-bottom: 0 !important;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.grid {
			opacity: 1;
			transform: none;
			transition: none;
		}
	}
</style>
