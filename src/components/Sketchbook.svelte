<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import {
		compactStrokes,
		CUSTOM_BASE,
		MAX_CUSTOM_POINTS,
		nearestColorId,
		PAD_MAX,
		SYM_MAX,
		SYM_MIN,
		type CustomFlower,
	} from '../lib/customFlower';
	import { hslHex, hexHsl } from '../lib/backdrop';
	import { drawGridFast, measureGrid, stageBg, waitForFonts } from '../lib/draw';
	import { renderBouquet } from '../lib/render';
	import { sfx } from '../lib/sfx';
	import type { Placement } from '../lib/types';

	let {
		initial,
		full = false,
		onadd,
		onclose,
	}: {
		initial?: CustomFlower;
		/** The bouquet already holds three hand-drawn flowers (or the vase is full). */
		full?: boolean;
		onadd: (c: CustomFlower) => void;
		onclose: () => void;
	} = $props();

	type Pt = [number, number];
	const PETALS = ['ff5b2e', 'ff8ad4', 'ffd23d', 'b46bff', '4da3ff', 'f6f3ec', 'e3142e', '7dff9a'];
	const CENTERS = ['ffc53d', '2a1210', 'f6f3ec', '6b3a1f', 'ff5b2e', 'd7ff3d'];

	// svelte-ignore state_referenced_locally
	const seed = initial;
	let sym = $state(seed?.sym ?? 6);
	let petal = $state(seed?.petal ?? 'ff8ad4');
	let center = $state(seed?.center ?? 'ffc53d');
	let strokes = $state<Pt[][]>(seed ? seed.strokes.map((s) => pairs(s)) : []);
	let live: Pt[] | null = null;
	let petalHue = $state(Math.round(hexHsl(seed?.petal ?? 'ff8ad4').h));

	const flower = $derived<CustomFlower>({ sym, petal, center, strokes: compactStrokes(strokes) });
	const points = $derived(flower.strokes.reduce((n, s) => n + s.length / 2, 0));
	const rawPoints = $derived(strokes.reduce((n, s) => n + s.length, 0));
	const canAdd = $derived(flower.strokes.some((s) => s.length >= 6) && !full);

	function pairs(flat: number[]): Pt[] {
		const out: Pt[] = [];
		for (let i = 0; i + 1 < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
		return out;
	}

	/* ------------------------------------------------------------- the pad */

	let pad: HTMLCanvasElement | undefined;
	let padSize = 0;

	function toPad(e: PointerEvent): Pt {
		const r = pad!.getBoundingClientRect();
		return [((e.clientX - r.left) / r.width) * PAD_MAX, ((e.clientY - r.top) / r.height) * PAD_MAX];
	}

	function down(e: PointerEvent) {
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		pad?.setPointerCapture(e.pointerId);
		live = [toPad(e)];
		sfx('tick', 1.4);
		paint();
	}
	function move(e: PointerEvent) {
		if (!live) return;
		const evs = e.getCoalescedEvents?.() ?? [e];
		for (const ev of evs) live.push(toPad(ev));
		paint();
		schedulePreview();
	}
	function up() {
		if (!live) return;
		if (live.length > 1) {
			strokes = [...strokes, live].slice(-12);
			sfx('pluck', 0.8 + Math.random() * 0.4);
		}
		live = null;
		paint();
	}

	function rot(pts: Pt[], k: number, n: number): Pt[] {
		const a = (k / n) * Math.PI * 2;
		const ca = Math.cos(a);
		const sa = Math.sin(a);
		const c = PAD_MAX / 2;
		return pts.map(([x, y]) => [c + (x - c) * ca - (y - c) * sa, c + (x - c) * sa + (y - c) * ca]);
	}

	function paint() {
		const c = pad;
		if (!c) return;
		const ctx = c.getContext('2d');
		if (!ctx) return;
		const css = c.clientWidth;
		const dpr = Math.min(2, window.devicePixelRatio || 1);
		if (padSize !== css) {
			padSize = css;
			c.width = Math.round(css * dpr);
			c.height = Math.round(css * dpr);
		}
		ctx.setTransform((css * dpr) / PAD_MAX, 0, 0, (css * dpr) / PAD_MAX, 0, 0);
		ctx.fillStyle = '#14110f';
		ctx.fillRect(0, 0, PAD_MAX, PAD_MAX);
		const mid = PAD_MAX / 2;
		// Dot grid.
		ctx.fillStyle = 'rgba(241,233,220,0.16)';
		for (let y = 3.5; y < PAD_MAX; y += 4) for (let x = 3.5; x < PAD_MAX; x += 4) ctx.fillRect(x - 0.15, y - 0.15, 0.3, 0.3);
		// Guides: rings and the symmetry spokes.
		ctx.strokeStyle = 'rgba(241,233,220,0.22)';
		ctx.lineWidth = 0.18;
		for (const r of [mid * 0.3, mid * 0.62, mid * 0.94]) {
			ctx.beginPath();
			ctx.arc(mid, mid, r, 0, Math.PI * 2);
			ctx.stroke();
		}
		if (sym) {
			ctx.setLineDash([0.6, 0.9]);
			for (let k = 0; k < sym; k++) {
				const a = (k / sym) * Math.PI * 2 - Math.PI / 2;
				ctx.beginPath();
				ctx.moveTo(mid, mid);
				ctx.lineTo(mid + Math.cos(a) * mid * 0.98, mid + Math.sin(a) * mid * 0.98);
				ctx.stroke();
			}
			ctx.setLineDash([]);
		}
		const all = live ? [...strokes, live] : strokes;
		const n = sym || 1;
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';
		for (let k = 0; k < n; k++) {
			const ghost = k > 0;
			for (const s of all) {
				const pts = k ? rot(s, k, n) : s;
				if (pts.length < 2) continue;
				ctx.beginPath();
				ctx.moveTo(pts[0][0], pts[0][1]);
				for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
				if (!ghost) {
					ctx.fillStyle = `#${petal}33`;
					ctx.fill();
				}
				ctx.strokeStyle = ghost ? `#${petal}66` : `#${petal}`;
				ctx.lineWidth = ghost ? 0.7 : 1.3;
				ctx.stroke();
			}
		}
		// Centre disc.
		ctx.fillStyle = `#${center}`;
		ctx.beginPath();
		ctx.arc(mid, mid, mid * 0.13, 0, Math.PI * 2);
		ctx.fill();
		ctx.strokeStyle = '#d7ff3d';
		ctx.lineWidth = 0.25;
		ctx.stroke();
	}

	$effect(() => {
		void sym;
		void petal;
		void center;
		void strokes;
		paint();
	});

	/* ---------------------------------------------------------- 3D preview */

	let view: HTMLCanvasElement | undefined;
	let raf = 0;
	let yaw = 0.4;
	let lastTs = 0;
	let previewFlower: CustomFlower = { sym: 0, petal: 'ffffff', center: 'ffc53d', strokes: [] };
	let pending = 0;
	let born = 0;

	function schedulePreview() {
		if (pending) return;
		pending = window.setTimeout(() => {
			pending = 0;
			const raw = live ? [...strokes, live] : strokes;
			previewFlower = { sym, petal, center, strokes: compactStrokes(raw) };
		}, 90);
	}

	$effect(() => {
		previewFlower = flower;
		born = performance.now();
	});

	function loop(ts: number) {
		raf = requestAnimationFrame(loop);
		if (ts - lastTs < 33) return;
		const dt = lastTs ? Math.min(0.1, (ts - lastTs) / 1000) : 0.033;
		lastTs = ts;
		yaw += dt * 0.9;
		const c = view;
		if (!c) return;
		const ctx = c.getContext('2d');
		if (!ctx) return;
		const cols = 96;
		const rows = 44;
		const css = c.parentElement?.clientWidth ?? 320;
		const m = measureGrid(ctx, cols, rows, css, '');
		const dpr = Math.min(1.5, window.devicePixelRatio || 1);
		const w = Math.round(m.width * dpr);
		if (c.width !== w) {
			c.width = w;
			c.height = Math.round(m.height * dpr);
			c.style.width = `${m.width}px`;
			c.style.height = `${m.height}px`;
		}
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		const f: Placement = { id: CUSTOM_BASE, color: nearestColorId(previewFlower.petal), custom: previewFlower };
		const has = previewFlower.strokes.some((s) => s.length >= 4);
		const k = Math.min(1, (ts - born) / 900);
		const out = renderBouquet({
			flowers: has ? [f] : [],
			complete: true,
			focus: true,
			yaw,
			time: ts / 1000,
			cols,
			rows,
			stars: false,
			particles: false,
			sway: false,
			bloomIn: has && k < 1 ? [{ index: 0, t: 0.35 + 0.65 * (1 - (1 - k) ** 3) }] : undefined,
		});
		drawGridFast(ctx, out.grid, '', m, 1, dpr, stageBg('14110f'));
	}

	/* ------------------------------------------------------------- actions */

	function undoStroke() {
		strokes = strokes.slice(0, -1);
		sfx('tick', 0.8);
	}
	function clearAll() {
		strokes = [];
		sfx('thud');
	}
	function template(kind: 'drop' | 'heart' | 'spike' | 'round') {
		const c = PAD_MAX / 2;
		const pts: Pt[] = [];
		const N = 60;
		for (let i = 0; i <= N; i++) {
			const t = (i / N) * Math.PI * 2;
			const u = 0.5 - 0.5 * Math.cos(t); // 0 at centre → 1 at tip → 0
			let wdt = Math.sin(t) * Math.sin(t / 2);
			let len = 28 * u;
			if (kind === 'heart') {
				wdt = Math.sin(t) * (0.6 + 0.6 * Math.abs(Math.sin(t / 2))) * 0.9;
				len = 26 * u - 4 * Math.pow(Math.sin(t), 2);
			} else if (kind === 'spike') {
				wdt *= 0.35;
				len = 30 * u;
			} else if (kind === 'round') {
				wdt = Math.sin(t) * 1.1;
				len = 22 * u;
			}
			pts.push([c + 10 * wdt, c - len]);
		}
		strokes = [pts];
		if (kind === 'round' && sym > 8) sym = 6;
		sfx('pop', 1.2);
	}
	function add() {
		if (!canAdd) return;
		sfx('chime');
		onadd($state.snapshot(flower) as CustomFlower);
	}
	function onkey(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			onclose();
		} else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
			e.preventDefault();
			e.stopPropagation();
			undoStroke();
		} else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
			add();
		}
	}

	let dialog: HTMLDivElement | undefined;
	onMount(() => {
		waitForFonts().then(() => {
			if (!raf) raf = requestAnimationFrame(loop);
		});
		raf = requestAnimationFrame(loop);
		paint();
		dialog?.focus();
		const ro = new ResizeObserver(() => {
			padSize = 0;
			paint();
		});
		if (pad) ro.observe(pad);
		return () => ro.disconnect();
	});
	onDestroy(() => {
		if (raf) cancelAnimationFrame(raf);
		if (pending) clearTimeout(pending);
	});
</script>

<svelte:window onkeydown={onkey} />

<div class="scrim" role="presentation" onpointerdown={(e) => e.target === e.currentTarget && onclose()}>
	<div class="book" role="dialog" aria-modal="true" aria-labelledby="sk-title" tabindex="-1" bind:this={dialog}>
		<header>
			<p class="kicker">Sketchbook · draw one petal</p>
			<h2 id="sk-title">Draw a <em>flower</em></h2>
			<button type="button" class="x" onclick={onclose} aria-label="Close the sketchbook">×</button>
		</header>

		<div class="cols">
			<div class="pad-col">
				<div class="pad-wrap">
					<canvas
						class="pad"
						bind:this={pad}
						onpointerdown={down}
						onpointermove={move}
						onpointerup={up}
						onpointercancel={up}
						aria-label="Drawing pad. Draw a petal outward from the centre; it repeats around the flower."
					></canvas>
					{#if !strokes.length}
						<p class="hint" aria-hidden="true">
							{sym ? 'draw one petal from the centre ↑' : 'draw the whole flower outline'}
						</p>
					{/if}
				</div>
				<div class="tools">
					<button type="button" onclick={undoStroke} disabled={!strokes.length}>Undo stroke</button>
					<button type="button" onclick={clearAll} disabled={!strokes.length}>Clear</button>
					<span class="meter" title="Points stored in the link">{points}/{MAX_CUSTOM_POINTS} pts{rawPoints > points ? ' · simplified' : ''}</span>
				</div>
				<div class="tools tpl">
					<span>Start from</span>
					<button type="button" onclick={() => template('drop')}>Drop</button>
					<button type="button" onclick={() => template('heart')}>Heart</button>
					<button type="button" onclick={() => template('spike')}>Spike</button>
					<button type="button" onclick={() => template('round')}>Round</button>
				</div>
			</div>

			<div class="side">
				<div class="preview" aria-label="Live 3D preview of your flower" role="img">
					<canvas bind:this={view}></canvas>
					<span class="tag">live 3D</span>
				</div>

				<fieldset>
					<legend>Symmetry</legend>
					<div class="syms">
						<button type="button" class:on={sym === 0} onclick={() => (sym = 0)}>Free</button>
						{#each Array.from({ length: SYM_MAX - SYM_MIN + 1 }, (_, i) => i + SYM_MIN) as n (n)}
							<button type="button" class:on={sym === n} onclick={() => (sym = n)}>{n}</button>
						{/each}
					</div>
				</fieldset>

				<fieldset>
					<legend>Petals</legend>
					<div class="chips">
						{#each PETALS as p (p)}
							<button type="button" class:on={petal === p} style:--c="#{p}" aria-label="Petal #{p}" onclick={() => (petal = p)}></button>
						{/each}
					</div>
					<input
						class="hue"
						type="range"
						min="0"
						max="359"
						aria-label="Petal hue"
						bind:value={petalHue}
						oninput={() => (petal = hslHex(petalHue, 0.85, 0.62))}
					/>
				</fieldset>

				<fieldset>
					<legend>Centre</legend>
					<div class="chips">
						{#each CENTERS as p (p)}
							<button type="button" class:on={center === p} style:--c="#{p}" aria-label="Centre #{p}" onclick={() => (center = p)}></button>
						{/each}
					</div>
				</fieldset>

				<button type="button" class="add" onclick={add} disabled={!canAdd}>
					{full ? 'Bouquet holds 3 drawn flowers' : 'Add to bouquet →'}
				</button>
			</div>
		</div>
	</div>
</div>

<style>
	.scrim {
		position: fixed;
		inset: 0;
		z-index: 90;
		background: rgba(10, 8, 7, 0.72);
		display: grid;
		place-items: center;
		padding: 1rem;
		animation: fade 0.25s ease;
	}
	.book {
		width: min(940px, 100%);
		max-height: calc(100svh - 2rem);
		overflow: auto;
		background: var(--s-paper);
		color: var(--s-ink);
		border: 3px solid var(--s-ink);
		box-shadow: 12px 12px 0 var(--s-accent);
		padding: 1.2rem 1.4rem 1.4rem;
		animation: rise 0.42s var(--ease-out);
		outline: none;
	}
	header {
		position: relative;
		margin-bottom: 0.9rem;
	}
	.kicker {
		margin: 0;
		font-family: var(--mono);
		font-size: 0.7rem;
		letter-spacing: 0.16em;
		text-transform: uppercase;
		color: var(--s-accent);
	}
	h2 {
		margin: 0.1rem 0 0;
		font-family: var(--serif);
		font-weight: 400;
		font-size: clamp(2rem, 5vw, 3.2rem);
		line-height: 0.95;
		letter-spacing: -0.03em;
	}
	h2 em {
		font-style: italic;
		color: var(--s-accent);
	}
	.x {
		position: absolute;
		top: -0.2rem;
		right: -0.3rem;
		width: 2.4rem;
		height: 2.4rem;
		font-size: 1.6rem;
		line-height: 1;
		border: 2px solid var(--s-ink);
		background: transparent;
		color: var(--s-ink);
		cursor: pointer;
	}
	.cols {
		display: grid;
		grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr);
		gap: 1.3rem;
	}
	.pad-col {
		width: 100%;
		max-width: max(16rem, calc(100svh - 17rem));
		justify-self: center;
	}
	.pad-wrap {
		position: relative;
		border: 3px solid var(--s-ink);
		line-height: 0;
	}
	.pad {
		width: 100%;
		aspect-ratio: 1;
		display: block;
		touch-action: none;
		cursor: crosshair;
	}
	.hint {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 1rem;
		margin: 0;
		text-align: center;
		color: #f1e9dc;
		font-family: var(--mono);
		font-size: 0.78rem;
		line-height: 1.2;
		opacity: 0.75;
		pointer-events: none;
		animation: bob 1.8s ease-in-out infinite;
	}
	.tools {
		display: flex;
		gap: 0.4rem;
		align-items: center;
		flex-wrap: wrap;
		margin-top: 0.6rem;
	}
	.tools button,
	.syms button {
		font-family: var(--mono);
		font-size: 0.74rem;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		border: 2px solid var(--s-ink);
		background: transparent;
		color: var(--s-ink);
		padding: 0.32rem 0.6rem;
		cursor: pointer;
	}
	.tools button:hover:not(:disabled),
	.syms button:hover {
		background: var(--s-ink);
		color: var(--s-paper);
	}
	.tools button:disabled {
		opacity: 0.35;
		cursor: default;
	}
	.tpl span,
	.meter {
		font-family: var(--mono);
		font-size: 0.7rem;
		opacity: 0.7;
	}
	.meter {
		margin-left: auto;
	}
	.preview {
		position: relative;
		background: #14110f;
		border: 3px solid var(--s-ink);
		line-height: 0;
		min-height: 160px;
		display: grid;
		place-items: center;
	}
	.preview canvas {
		max-width: 100%;
	}
	.tag {
		position: absolute;
		top: 0.4rem;
		left: 0.5rem;
		line-height: 1;
		font-family: var(--mono);
		font-size: 0.62rem;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: #d7ff3d;
	}
	.side {
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
		min-width: 0;
	}
	fieldset {
		border: 0;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.4rem;
	}
	legend {
		font-family: var(--mono);
		font-size: 0.68rem;
		letter-spacing: 0.16em;
		text-transform: uppercase;
		margin-bottom: 0.35rem;
		padding: 0;
	}
	.syms {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
	}
	.syms button {
		min-width: 2.2rem;
		padding: 0.3rem 0.4rem;
		font-family: var(--serif);
		font-size: 1.05rem;
		text-transform: none;
	}
	.syms button.on {
		background: var(--s-accent);
		border-color: var(--s-ink);
		color: var(--s-ink);
	}
	.chips {
		display: flex;
		gap: 0.35rem;
		flex-wrap: wrap;
	}
	.chips button {
		width: 1.9rem;
		height: 1.9rem;
		background: var(--c);
		border: 2px solid var(--s-ink);
		cursor: pointer;
		border-radius: 50%;
		transition: transform 0.15s var(--ease-out);
	}
	.chips button:hover {
		transform: scale(1.12);
	}
	.chips button.on {
		box-shadow: 0 0 0 3px var(--s-paper), 0 0 0 5px var(--s-ink);
	}
	.hue {
		appearance: none;
		-webkit-appearance: none;
		height: 12px;
		border: 2px solid var(--s-ink);
		background: linear-gradient(90deg, #f44, #fd4, #4e6, #4df, #64f, #f4d, #f44);
		margin: 0.2rem 0 0;
	}
	.hue::-webkit-slider-thumb {
		-webkit-appearance: none;
		width: 12px;
		height: 22px;
		background: var(--s-paper);
		border: 2px solid var(--s-ink);
	}
	.add {
		margin-top: auto;
		font-family: var(--serif);
		font-style: italic;
		font-size: 1.5rem;
		padding: 0.7rem 1rem;
		background: var(--s-ink);
		color: var(--s-paper);
		border: 3px solid var(--s-ink);
		cursor: pointer;
		text-align: left;
		box-shadow: 5px 5px 0 var(--s-accent);
		transition: transform 0.15s var(--ease-out), box-shadow 0.15s var(--ease-out);
	}
	.add:hover:not(:disabled) {
		transform: translate(-2px, -2px);
		box-shadow: 7px 7px 0 var(--s-accent);
	}
	.add:disabled {
		opacity: 0.45;
		cursor: default;
		box-shadow: none;
	}
	@keyframes fade {
		from {
			opacity: 0;
		}
	}
	@keyframes rise {
		from {
			transform: translateY(24px) rotate(-1deg);
			opacity: 0;
		}
	}
	@keyframes bob {
		50% {
			transform: translateY(-4px);
		}
	}
	@media (max-width: 760px) {
		.cols {
			grid-template-columns: 1fr;
		}
		.book {
			padding: 1rem;
			box-shadow: 6px 6px 0 var(--s-accent);
		}
		.preview {
			min-height: 120px;
		}
		.pad-col {
			max-width: 22rem;
			margin: 0 auto;
			width: 100%;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.scrim,
		.book,
		.hint {
			animation: none;
		}
	}
</style>
