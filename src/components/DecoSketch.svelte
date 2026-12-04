<script lang="ts">
	import Icon from './Icon.svelte';
	import { onDestroy, onMount } from 'svelte';
	import { PAD_MAX } from '../lib/customFlower';
	import { compactBow, MAX_BOW_POINTS, MAX_BOW_STROKES, type DrawnBow, type Dress } from '../lib/dress';
	import { hslHex, hexHsl } from '../lib/backdrop';
	import { drawGridFast, measureGrid, stageBg, waitForFonts } from '../lib/draw';
	import { renderBouquet } from '../lib/render';
	import { buildScene3, densityFor } from '../lib/bouquet3d';
	import { decoHome } from '../lib/dress3d';
	import type { RibbonId } from '../lib/ribbon';
	import { sfx } from '../lib/sfx';
	import type { Placement } from '../lib/types';
	import ColorPick from './ColorPick.svelte';

	let {
		initial,
		flowers,
		ribbon,
		dress,
		bg = '14110f',
		onsave,
		onclose,
	}: {
		initial?: DrawnBow;
		flowers: Placement[];
		ribbon: RibbonId;
		dress: Dress;
		bg?: string;
		onsave: (b: DrawnBow) => void;
		onclose: () => void;
	} = $props();

	type Pt = [number, number];
	type Stroke = { pts: Pt[]; ink: string };
	const INKS = ['ff8ad4', 'e3142e', 'ffd23d', 'f6f3ec', '4da3ff', 'b46bff', '3fae55', '2a1a14', 'd4a017', 'ff5b2e'];

	// svelte-ignore state_referenced_locally
	const seed = initial;
	let strokes = $state<Stroke[]>(
		seed
			? seed.strokes.map((s, i) => {
					const pts: Pt[] = [];
					for (let k = 0; k + 1 < s.length; k += 2) pts.push([s[k], s[k + 1]]);
					return { pts, ink: seed.ink[i] ?? 'ff8ad4' };
				})
			: [],
	);
	let mirror = $state(seed?.mirror ?? false);
	let ink = $state(seed?.ink[seed.ink.length - 1] ?? 'ff8ad4');
	let hue = $state(Math.round(hexHsl(seed?.ink[seed.ink.length - 1] ?? 'ff8ad4').h));
	let sel = $state(-1);
	let live: Pt[] | null = null;

	const art = $derived(compactBow(strokes.map((s) => s.pts), strokes.map((s) => s.ink), mirror));
	const points = $derived(art ? art.strokes.reduce((n, s) => n + s.length / 2, 0) : 0);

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
	}
	function move(e: PointerEvent) {
		if (!live) return;
		for (const ev of e.getCoalescedEvents?.() ?? [e]) live.push(toPad(ev));
		paint();
	}
	function up() {
		if (!live) return;
		if (live.length > 1) {
			strokes = [...strokes, { pts: live, ink }].slice(-MAX_BOW_STROKES);
			sel = -1;
			sfx('pluck', 0.9 + Math.random() * 0.3);
		} else {
			const p = live[0];
			let best = -1;
			let bd = 3.5;
			strokes.forEach((s, i) => {
				for (const q of s.pts) {
					const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
					if (d < bd) {
						bd = d;
						best = i;
					}
				}
			});
			sel = best === sel ? -1 : best;
		}
		live = null;
		paint();
	}
	function mirrored(pts: Pt[]): Pt[] {
		return pts.map(([x, y]) => [PAD_MAX - x, y]);
	}
	function paint() {
		const c = pad;
		if (!c) return;
		const ctx = c.getContext('2d');
		if (!ctx) return;
		const css = c.clientWidth;
		if (!css) return;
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
		ctx.fillStyle = 'rgba(241,233,220,0.16)';
		for (let y = 3.5; y < PAD_MAX; y += 4) for (let x = 3.5; x < PAD_MAX; x += 4) ctx.fillRect(x - 0.15, y - 0.15, 0.3, 0.3);
		if (mirror) {
			ctx.strokeStyle = 'rgba(215,255,61,0.4)';
			ctx.lineWidth = 0.2;
			ctx.setLineDash([0.6, 0.9]);
			ctx.beginPath();
			ctx.moveTo(mid, 0);
			ctx.lineTo(mid, PAD_MAX);
			ctx.stroke();
			ctx.setLineDash([]);
		}
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';
		const all: Stroke[] = live ? [...strokes, { pts: live, ink }] : strokes;
		for (const ghost of mirror ? [false, true] : [false]) {
			all.forEach((s, i) => {
				const pts = ghost ? mirrored(s.pts) : s.pts;
				if (pts.length < 2) return;
				ctx.beginPath();
				ctx.moveTo(pts[0][0], pts[0][1]);
				for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
				ctx.fillStyle = `#${s.ink}${ghost ? '44' : '88'}`;
				ctx.fill();
				ctx.strokeStyle = `#${s.ink}`;
				ctx.lineWidth = ghost ? 0.7 : 1.3;
				ctx.stroke();
				if (!ghost && i === sel) {
					ctx.setLineDash([1, 0.8]);
					ctx.strokeStyle = '#d7ff3d';
					ctx.lineWidth = 0.5;
					ctx.stroke();
					ctx.setLineDash([]);
				}
			});
		}
		// Centre: where the decoration turns and scales from.
		ctx.fillStyle = '#d7ff3d';
		ctx.beginPath();
		ctx.arc(mid, mid, 0.8, 0, Math.PI * 2);
		ctx.fill();
	}
	$effect(() => {
		void strokes;
		void mirror;
		void sel;
		paint();
	});

	function setInk(hex: string) {
		ink = hex;
		if (sel >= 0) strokes = strokes.map((s, i) => (i === sel ? { ...s, ink: hex } : s));
	}
	function ring(cx: number, cy: number, rx: number, ry: number, n = 28, a0 = 0, a1 = Math.PI * 2): Pt[] {
		return Array.from({ length: n + 1 }, (_, i) => {
			const a = a0 + (i / n) * (a1 - a0);
			return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry] as Pt;
		});
	}
	type Preset = 'heart' | 'star' | 'moon' | 'flower';
	const PRESETS: { id: Preset; label: string }[] = [
		{ id: 'heart', label: 'Heart' },
		{ id: 'star', label: 'Star' },
		{ id: 'moon', label: 'Moon' },
		{ id: 'flower', label: 'Flower' },
	];
	function template(kind: Preset) {
		const c = PAD_MAX / 2;
		if (kind === 'heart')
			strokes = [
				{
					ink,
					pts: Array.from({ length: 50 }, (_, i) => {
						const t = (i / 49) * Math.PI * 2;
						const x = 16 * Math.sin(t) ** 3;
						const y = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
						return [c + x * 1.5, c + y * 1.5 + 2] as Pt;
					}),
				},
			];
		else if (kind === 'star')
			strokes = [
				{
					ink,
					pts: Array.from({ length: 11 }, (_, i) => {
						const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
						const r = i % 2 ? 12 : 28;
						return [c + Math.cos(a) * r, c + Math.sin(a) * r] as Pt;
					}),
				},
			];
		else if (kind === 'moon') {
			// A crescent: the outer circle's left arc, then back along a flatter inner arc.
			strokes = [{ ink, pts: [...ring(c, c, 26, 26, 30, Math.PI * 0.5, Math.PI * 1.5), ...ring(c + 12, c, 18, 26, 20, Math.PI * 1.5, Math.PI * 0.5)] }];
		} else {
			const petals: Stroke[] = Array.from({ length: 5 }, (_, k) => {
				const a = (k / 5) * Math.PI * 2 - Math.PI / 2;
				return { ink, pts: ring(c + Math.cos(a) * 17, c + Math.sin(a) * 17, 11, 11, 16) };
			});
			strokes = [...petals, { ink: 'ffd23d', pts: ring(c, c, 7, 7, 14) }];
		}
		mirror = false;
		sel = -1;
		sfx('pop', 1.2);
	}

	/* -------------------------------------------------------------- preview */

	// World height of the spot a new decoration lands on, so the preview frames it.
	// svelte-ignore state_referenced_locally
	const spotY = decoHome(buildScene3(flowers, densityFor(90), ribbon, undefined), 'mine', 0).y;
	let view: HTMLCanvasElement | undefined;
	let raf = 0;
	let yaw = 0;
	let lastTs = 0;
	function loop(ts: number) {
		raf = requestAnimationFrame(loop);
		if (ts - lastTs < 40) return;
		const dt = lastTs ? Math.min(0.1, (ts - lastTs) / 1000) : 0.04;
		lastTs = ts;
		yaw = Math.sin(ts / 1400) * 0.45;
		void dt;
		const c = view;
		if (!c) return;
		const ctx = c.getContext('2d');
		if (!ctx) return;
		const cols = 90;
		const rows = 46;
		// Framed on the decoration's spot in front of the bouquet.
		const PREVIEW_ZOOM = 2.8;
		const css = c.parentElement?.clientWidth ?? 300;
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
		const d: Dress = { ...dress, ...(art ? { art: [art], deco: [{ id: 'mine' as const, art: 0 }] } : { art: undefined, deco: undefined }) };
		const out = renderBouquet({ flowers, complete: true, yaw, cols, rows, ribbon, dress: d, sway: false, pick: false, zoom: PREVIEW_ZOOM, zoomAt: spotY, pitch: 0.04, fill: densityFor(cols) / 1.7 });
		drawGridFast(ctx, out.grid, '', m, 1, dpr, stageBg(bg));
	}

	function save() {
		if (!art) return;
		sfx('chime');
		onsave($state.snapshot(art) as DrawnBow);
	}
	function onkey(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			onclose();
		} else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
			e.preventDefault();
			e.stopPropagation();
			strokes = strokes.slice(0, -1);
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
	});
</script>

<svelte:window onkeydown={onkey} />

<div class="scrim" role="presentation" onpointerdown={(e) => e.target === e.currentTarget && onclose()}>
	<div class="book" role="dialog" aria-modal="true" aria-labelledby="deco-title" tabindex="-1" bind:this={dialog}>
		<header>
			<p class="kicker">Sketchbook · a decoration that floats free</p>
			<h2 id="deco-title">Draw a <em>charm</em></h2>
			<button type="button" class="x" onclick={onclose} aria-label="Close"><Icon name="close" /></button>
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
						aria-label="Decoration pad. The dot is its centre. Draw any shape; tap a stroke to select it."
					></canvas>
					{#if !strokes.length}
						<p class="hint" aria-hidden="true">{mirror ? 'draw one half — it mirrors' : 'draw anything, or start from a shape'}</p>
					{/if}
				</div>
				<div class="tools">
					<button type="button" onclick={() => ((strokes = strokes.slice(0, -1)), (sel = -1))} disabled={!strokes.length}>Undo</button>
					<button type="button" onclick={() => ((strokes = []), (sel = -1))} disabled={!strokes.length}>Clear</button>
					{#if sel >= 0}
						<button type="button" onclick={() => ((strokes = strokes.filter((_, i) => i !== sel)), (sel = -1))}>Delete stroke</button>
					{/if}
					<span class="meter">{points}/{MAX_BOW_POINTS} pts</span>
				</div>
				<div class="tools">
					<span class="lbl">Start from</span>
					{#each PRESETS as p (p.id)}
						<button type="button" onclick={() => template(p.id)}>{p.label}</button>
					{/each}
				</div>
			</div>
			<div class="side">
				<div class="preview" role="img" aria-label="Live preview of the decoration on your bouquet">
					<canvas bind:this={view}></canvas>
					<span class="tag">live 3D</span>
				</div>
				<fieldset>
					<legend>Mirror</legend>
					<div class="seg">
						<button type="button" class:on={mirror} onclick={() => (mirror = true)}>Left <Icon name="swap" size={14} /> right</button>
						<button type="button" class:on={!mirror} onclick={() => (mirror = false)}>Off</button>
					</div>
				</fieldset>
				<fieldset>
					<legend>Ink <span class="sub">{sel >= 0 ? `· recolouring stroke ${sel + 1}` : '· for the next stroke'}</span></legend>
					<div class="chips">
						{#each INKS as p (p)}
							<button type="button" class:on={ink === p} style:--c="#{p}" aria-label="Ink #{p}" onclick={() => setInk(p)}></button>
						{/each}
						<ColorPick
							value={INKS.includes(ink) ? '' : ink}
							seed={ink}
							label="Any ink colour"
							onchange={(h) => {
								setInk(h);
								hue = Math.round(hexHsl(h).h);
							}}
						/>
					</div>
					<input class="hue" type="range" min="0" max="359" aria-label="Ink hue" bind:value={hue} oninput={() => setInk(hslHex(hue, 0.85, 0.6))} />
				</fieldset>
				<button type="button" class="add" onclick={save} disabled={!art}>{initial ? 'Save it' : 'Add it'} <Icon name="arrow-right" /></button>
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
	}
	.book {
		width: min(880px, 100%);
		max-height: calc(100svh - 2rem);
		overflow: auto;
		background: var(--s-paper);
		color: var(--s-ink);
		border: 3px solid var(--s-ink);
		box-shadow: 12px 12px 0 var(--s-accent);
		padding: 1.2rem 1.4rem 1.4rem;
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
		font-size: clamp(2rem, 5vw, 3rem);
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
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: 1.3rem;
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
	}
	.tools {
		display: flex;
		gap: 0.4rem;
		align-items: center;
		flex-wrap: wrap;
		margin-top: 0.6rem;
	}
	.tools button,
	.seg button {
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
	.seg button:hover {
		background: var(--s-ink);
		color: var(--s-paper);
	}
	.tools button:disabled {
		opacity: 0.35;
	}
	.seg {
		display: flex;
		gap: 0.3rem;
	}
	.seg button.on {
		background: var(--s-accent);
	}
	.meter,
	.lbl {
		font-family: var(--mono);
		font-size: 0.7rem;
		opacity: 0.7;
	}
	.meter {
		margin-left: auto;
	}
	.side {
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
		min-width: 0;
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
	legend .sub {
		text-transform: none;
		letter-spacing: 0;
		opacity: 0.6;
	}
	.chips {
		--cp-size: 1.9rem;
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
	}
	.add:disabled {
		opacity: 0.45;
		cursor: default;
		box-shadow: none;
	}
	@media (max-width: 760px) {
		.cols {
			grid-template-columns: 1fr;
		}
		.book {
			padding: 1rem;
			box-shadow: 6px 6px 0 var(--s-accent);
		}
	}
</style>
