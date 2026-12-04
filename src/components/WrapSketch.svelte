<script lang="ts">
	import Icon from './Icon.svelte';
	import { onDestroy, onMount } from 'svelte';
	import type { Dress } from '../lib/dress';
	import { drawGridFast, measureGrid, stageBg, waitForFonts } from '../lib/draw';
	import { renderBouquet } from '../lib/render';
	import { densityFor } from '../lib/bouquet3d';
	import type { RibbonId } from '../lib/ribbon';
	import { sfx } from '../lib/sfx';
	import type { Placement } from '../lib/types';
	import { emptyTile, MAX_TILE_INKS, presetTile, TILE_PRESETS, TILE_SIZES, tileInk, type TilePreset, type WrapTile } from '../lib/wrapTile';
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
		initial?: WrapTile;
		flowers: Placement[];
		ribbon: RibbonId;
		dress: Dress;
		bg?: string;
		onsave: (t: WrapTile) => void;
		onclose: () => void;
	} = $props();

	const PAPERS = ['f8f3ea', 'f6c3d5', '8fc8ff', 'c9f2c7', 'ffe08a', 'b98a5a', '2a2a2e'];
	const INKS = ['e3142e', 'ff8ad4', 'ffd23d', '4da3ff', '3fae55', 'b46bff', 'f6f3ec', '2a1a14'];

	// svelte-ignore state_referenced_locally
	const seed = initial ? $state.snapshot(initial) as WrapTile : presetTile('hearts', 16, 'f8f3ea', ['e3142e', 'ff8ad4']);
	let tile = $state<WrapTile>(seed);
	/** Active brush: 0 = paper (eraser), k = ink k. */
	let brush = $state(1);
	let mirror = $state(false);
	let history: number[][] = [];

	const LABEL: Record<TilePreset, string> = { stripes: 'Stripes', hearts: 'Hearts', stars: 'Stars', checks: 'Checks', flowers: 'Flowers' };

	/* ----------------------------------------------------------------- pad */

	let pad: HTMLCanvasElement | undefined;
	let tiled: HTMLCanvasElement | undefined;
	let painting: number | null = null;
	function cellOf(e: PointerEvent): [number, number] | null {
		const r = pad!.getBoundingClientRect();
		const x = Math.floor(((e.clientX - r.left) / r.width) * tile.n);
		const y = Math.floor(((e.clientY - r.top) / r.height) * tile.n);
		return x >= 0 && y >= 0 && x < tile.n && y < tile.n ? [x, y] : null;
	}
	function put(x: number, y: number, v: number) {
		const n = tile.n;
		const px = tile.px;
		px[y * n + x] = v;
		if (mirror) px[y * n + (n - 1 - x)] = v;
	}
	function down(e: PointerEvent) {
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		e.stopPropagation();
		pad?.setPointerCapture(e.pointerId);
		history = [...history, tile.px.slice()].slice(-40);
		const c = cellOf(e);
		if (!c) return;
		// Tapping a cell already in the brush ink erases (quick fix-ups).
		const cur = tile.px[c[1] * tile.n + c[0]];
		painting = cur === brush && brush !== 0 ? 0 : brush;
		put(c[0], c[1], painting);
		tile.px = tile.px.slice();
		sfx('tick', 1.4);
	}
	function move(e: PointerEvent) {
		if (painting === null) return;
		for (const ev of e.getCoalescedEvents?.() ?? [e]) {
			const c = cellOf(ev);
			if (c) put(c[0], c[1], painting);
		}
		tile.px = tile.px.slice();
	}
	function up() {
		painting = null;
	}
	function undo() {
		const last = history.pop();
		if (last && last.length === tile.n * tile.n) tile.px = last;
	}
	function clear() {
		history = [...history, tile.px.slice()].slice(-40);
		tile.px = new Array(tile.n * tile.n).fill(0);
	}
	function resize(n: number) {
		if (n === tile.n) return;
		const old = tile;
		const px = new Array(n * n).fill(0);
		for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) px[y * n + x] = old.px[(y % old.n) * old.n + (x % old.n)] ?? 0;
		history = [];
		tile = { ...old, n, px };
	}
	function preset(k: TilePreset) {
		history = [...history, tile.px.slice()].slice(-40);
		const t = presetTile(k, tile.n, tile.bg, tile.ink.length > 1 ? tile.ink : [...tile.ink, INKS.find((c) => !tile.ink.includes(c)) ?? 'ffd23d']);
		tile = { ...t, off: tile.off };
		sfx('pop', 1.2);
	}
	function setInk(k: number, hex: string) {
		const ink = tile.ink.slice();
		ink[k - 1] = hex;
		tile = { ...tile, ink };
	}
	function addInk() {
		if (tile.ink.length >= MAX_TILE_INKS) return;
		tile = { ...tile, ink: [...tile.ink, INKS.find((c) => !tile.ink.includes(c)) ?? 'ffd23d'] };
		brush = tile.ink.length;
	}
	function dropInk(k: number) {
		if (tile.ink.length <= 1) return;
		const ink = tile.ink.filter((_, i) => i !== k - 1);
		const px = tile.px.map((v) => (v === k ? 0 : v > k ? v - 1 : v));
		tile = { ...tile, ink, px };
		brush = Math.min(brush, ink.length);
	}

	function drawPad() {
		const c = pad;
		const ctx = c?.getContext('2d');
		if (!c || !ctx) return;
		const css = c.clientWidth;
		if (!css) return;
		const dpr = Math.min(2, window.devicePixelRatio || 1);
		if (c.width !== Math.round(css * dpr)) {
			c.width = Math.round(css * dpr);
			c.height = Math.round(css * dpr);
		}
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		const n = tile.n;
		const s = css / n;
		for (let y = 0; y < n; y++)
			for (let x = 0; x < n; x++) {
				ctx.fillStyle = `#${tileInk(tile, tile.px[y * n + x])}`;
				ctx.fillRect(x * s, y * s, Math.ceil(s), Math.ceil(s));
			}
		// Grid, darker every 4 cells; centre line when mirroring.
		ctx.lineWidth = 1;
		for (let i = 1; i < n; i++) {
			ctx.strokeStyle = i % 4 ? 'rgba(0,0,0,0.08)' : 'rgba(0,0,0,0.2)';
			ctx.beginPath();
			ctx.moveTo(i * s + 0.5, 0);
			ctx.lineTo(i * s + 0.5, css);
			ctx.moveTo(0, i * s + 0.5);
			ctx.lineTo(css, i * s + 0.5);
			ctx.stroke();
		}
		if (mirror) {
			ctx.strokeStyle = 'rgba(255,91,46,0.8)';
			ctx.setLineDash([4, 4]);
			ctx.beginPath();
			ctx.moveTo(css / 2, 0);
			ctx.lineTo(css / 2, css);
			ctx.stroke();
			ctx.setLineDash([]);
		}
		// 3×3 repeat, to check the seams.
		const t = tiled;
		const tc = t?.getContext('2d');
		if (!t || !tc) return;
		const tw = t.clientWidth;
		if (!tw) return;
		if (t.width !== Math.round(tw * dpr)) {
			t.width = Math.round(tw * dpr);
			t.height = Math.round(tw * dpr);
		}
		tc.setTransform(dpr, 0, 0, dpr, 0, 0);
		const k = tw / (n * 3);
		for (let ty = 0; ty < 3; ty++)
			for (let tx = 0; tx < 3; tx++)
				for (let y = 0; y < n; y++)
					for (let x = 0; x < n; x++) {
						const yy = tile.off && tx % 2 ? (y + (n >> 1)) % n : y;
						tc.fillStyle = `#${tileInk(tile, tile.px[yy * n + x])}`;
						tc.fillRect((tx * n + x) * k, (ty * n + y) * k, Math.ceil(k), Math.ceil(k));
					}
	}
	$effect(() => {
		void tile.px;
		void tile.ink;
		void tile.bg;
		void tile.off;
		void mirror;
		drawPad();
	});

	/* -------------------------------------------------------------- preview */

	let view: HTMLCanvasElement | undefined;
	let raf = 0;
	let lastTs = 0;
	function loop(ts: number) {
		raf = requestAnimationFrame(loop);
		if (ts - lastTs < 50) return;
		lastTs = ts;
		const c = view;
		const ctx = c?.getContext('2d');
		if (!c || !ctx) return;
		const cols = 90;
		const rows = 52;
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
		const d: Dress = { ...dress, wrap: 'drawn', tile: $state.snapshot(tile) as WrapTile };
		const yaw = Math.sin(ts / 1600) * 0.9;
		const out = renderBouquet({ flowers, complete: true, yaw, cols, rows, ribbon, dress: d, sway: false, pick: false, fill: densityFor(cols) });
		drawGridFast(ctx, out.grid, '', m, 1, dpr, stageBg(bg));
	}

	function save() {
		sfx('chime');
		onsave($state.snapshot(tile) as WrapTile);
	}
	function onkey(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			onclose();
		} else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
			e.preventDefault();
			e.stopPropagation();
			undo();
		}
	}
	let dialog: HTMLDivElement | undefined;
	onMount(() => {
		waitForFonts().then(() => {
			if (!raf) raf = requestAnimationFrame(loop);
		});
		raf = requestAnimationFrame(loop);
		dialog?.focus();
		const ro = new ResizeObserver(() => drawPad());
		if (pad) ro.observe(pad);
		return () => ro.disconnect();
	});
	onDestroy(() => {
		if (raf) cancelAnimationFrame(raf);
	});
	void emptyTile;
</script>

<svelte:window onkeydown={onkey} />

<div class="scrim" role="presentation" onpointerdown={(e) => e.target === e.currentTarget && onclose()}>
	<div class="book" role="dialog" aria-modal="true" aria-labelledby="paper-title" tabindex="-1" bind:this={dialog}>
		<header>
			<p class="kicker">Sketchbook · one tile, repeated all over the wrap</p>
			<h2 id="paper-title">Draw my <em>paper</em></h2>
			<button type="button" class="x" onclick={onclose} aria-label="Close"><Icon name="close" /></button>
		</header>
		<div class="cols">
			<div class="pad-col">
				<div class="pad-wrap">
					<canvas
						class="pad tile"
						bind:this={pad}
						onpointerdown={down}
						onpointermove={move}
						onpointerup={up}
						onpointercancel={up}
						aria-label="Paper tile, {tile.n} by {tile.n} cells. Drag to paint with the chosen ink; tap a painted cell to erase it."
					></canvas>
				</div>
				<div class="tools">
					<button type="button" onclick={undo}>Undo</button>
					<button type="button" onclick={clear}>Clear</button>
					<span class="lbl">Grid</span>
					{#each TILE_SIZES as n (n)}
						<button type="button" class:on={tile.n === n} onclick={() => resize(n)}>{n}×{n}</button>
					{/each}
				</div>
				<div class="tools">
					<span class="lbl">Start from</span>
					{#each TILE_PRESETS as k (k)}
						<button type="button" onclick={() => preset(k)}>{LABEL[k]}</button>
					{/each}
				</div>
			</div>
			<div class="side">
				<div class="preview" role="img" aria-label="Live preview of the paper on your bouquet">
					<canvas bind:this={view}></canvas>
					<span class="tag">live 3D</span>
				</div>
				<div class="repeat" aria-hidden="true"><canvas bind:this={tiled}></canvas><span class="tag">repeat</span></div>
				<fieldset>
					<legend>Ink <span class="sub">· tap to paint, <Icon name="eraser" size={13} /> cell = paper, the wheel recolours the selected ink</span></legend>
					<div class="chips inks">
						<button type="button" class="paper-brush" class:on={brush === 0} style:--c="#{tile.bg}" aria-label="Paper (eraser)" title="Paper / eraser" onclick={() => (brush = 0)}><Icon name="eraser" size={14} /></button>
						{#each tile.ink as c, i (i)}
							<span class="ink">
								<button type="button" class:on={brush === i + 1} style:--c="#{c}" aria-label="Ink {i + 1} #{c}" onclick={() => (brush = i + 1)}></button>
								{#if tile.ink.length > 1}
									<button type="button" class="drop" aria-label="Remove ink {i + 1}" onclick={() => dropInk(i + 1)}><Icon name="close" size={12} /></button>
								{/if}
							</span>
						{/each}
						{#if tile.ink.length < MAX_TILE_INKS}
							<button type="button" class="add-ink" aria-label="Add an ink" onclick={addInk}><Icon name="plus" size={14} /></button>
						{/if}
						{#if brush > 0}
							<ColorPick value={tile.ink[brush - 1]} seed={tile.ink[brush - 1]} label="Change ink {brush}" onchange={(h) => setInk(brush, h)} />
						{/if}
					</div>
				</fieldset>
				<fieldset>
					<legend>Paper</legend>
					<div class="chips">
						{#each PAPERS as p (p)}
							<button type="button" class:on={tile.bg === p} style:--c="#{p}" aria-label="Paper #{p}" onclick={() => (tile = { ...tile, bg: p })}></button>
						{/each}
						<ColorPick value={PAPERS.includes(tile.bg) ? '' : tile.bg} seed={tile.bg} label="Any paper colour" onchange={(h) => (tile = { ...tile, bg: h })} />
					</div>
				</fieldset>
				<fieldset>
					<legend>Painting</legend>
					<div class="seg">
						<button type="button" class:on={mirror} onclick={() => (mirror = !mirror)}>Mirror <Icon name="swap" size={14} /> {mirror ? 'on' : 'off'}</button>
						<button type="button" class:on={!!tile.off} onclick={() => (tile = { ...tile, off: !tile.off })}>Half-drop {tile.off ? 'on' : 'off'}</button>
					</div>
				</fieldset>
				<button type="button" class="add" onclick={save}>Wrap it <Icon name="arrow-right" /></button>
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
	.lbl {
		font-family: var(--mono);
		font-size: 0.7rem;
		opacity: 0.7;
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

	.pad.tile {
		image-rendering: pixelated;
		touch-action: none;
		cursor: crosshair;
	}
	.repeat {
		position: relative;
		width: min(160px, 40%);
		border: 2px solid var(--s-ink);
		line-height: 0;
	}
	.repeat canvas {
		width: 100%;
		aspect-ratio: 1;
		display: block;
	}
	.repeat .tag {
		position: absolute;
		right: 4px;
		bottom: 4px;
		line-height: 1;
	}
	.inks {
		align-items: center;
	}
	.ink {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		padding-right: 4px;
	}
	.chips .paper-brush,
	.chips .add-ink {
		font: 700 0.8rem/1 var(--mono);
		color: var(--s-ink);
		display: inline-grid;
		place-items: center;
	}
	.chips .add-ink {
		background: transparent;
		border-style: dashed;
	}
	.chips .drop {
		width: 1rem;
		height: 1rem;
		border: 0;
		background: transparent;
		color: var(--s-ink);
		font: 700 0.8rem/1 var(--mono);
		padding: 0;
		opacity: 0.6;
	}
</style>
