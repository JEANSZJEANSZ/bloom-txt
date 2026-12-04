<script lang="ts">
	import Icon from './Icon.svelte';
	import ColorPick from './ColorPick.svelte';
	import { onDestroy, onMount } from 'svelte';
	import {
		cleanFriend,
		cleanFriendName,
		FRIEND_H,
		FRIEND_PRESET_LABEL,
		FRIEND_PRESETS,
		FRIEND_W,
		friendFrames,
		MAX_FRIEND_INKS,
		MAX_FRIEND_NAME,
		presetFriend,
		type CritterMotion,
		type CustomCritter,
		type FriendPreset,
	} from '../lib/customCritter';
	import { sfx } from '../lib/sfx';

	let {
		initial,
		onsave,
		onclose,
	}: {
		initial?: CustomCritter;
		onsave: (c: CustomCritter) => void;
		onclose: () => void;
	} = $props();

	const INKS = ['e3142e', 'ff8ad4', 'ffd23d', '4da3ff', '3fae55', 'b46bff', 'f6f3ec', '2a1a14'];

	// svelte-ignore state_referenced_locally
	const seed = initial ? ($state.snapshot(initial) as CustomCritter) : presetFriend('bug');
	let friend = $state<CustomCritter>(seed);
	/** Active brush: 0 = eraser, k = ink k. */
	let brush = $state(1);
	let history: number[][] = [];

	const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

	/* ----------------------------------------------------------------- pad */

	let pad: HTMLCanvasElement | undefined;
	let painting: number | null = null;
	function cellOf(e: PointerEvent): [number, number] | null {
		const r = pad!.getBoundingClientRect();
		const x = Math.floor(((e.clientX - r.left) / r.width) * FRIEND_W);
		const y = Math.floor(((e.clientY - r.top) / r.height) * FRIEND_H);
		return x >= 0 && y >= 0 && x < FRIEND_W && y < FRIEND_H ? [x, y] : null;
	}
	function push() {
		history = [...history, friend.cells.slice()].slice(-40);
	}
	function down(e: PointerEvent) {
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		e.stopPropagation();
		pad?.setPointerCapture(e.pointerId);
		push();
		const c = cellOf(e);
		if (!c) return;
		// Tapping a cell already in the brush ink erases it (quick fix-ups).
		const cur = friend.cells[c[1] * FRIEND_W + c[0]];
		painting = cur === brush && brush !== 0 ? 0 : brush;
		friend.cells[c[1] * FRIEND_W + c[0]] = painting;
		friend.cells = friend.cells.slice();
		sfx('tick', 1.4);
	}
	function move(e: PointerEvent) {
		if (painting === null) return;
		for (const ev of e.getCoalescedEvents?.() ?? [e]) {
			const c = cellOf(ev);
			if (c) friend.cells[c[1] * FRIEND_W + c[0]] = painting;
		}
		friend.cells = friend.cells.slice();
	}
	function up() {
		painting = null;
	}
	function undo() {
		const last = history.pop();
		if (last && last.length === friend.cells.length) friend.cells = last;
	}
	function clear() {
		push();
		friend.cells = new Array(FRIEND_W * FRIEND_H).fill(0);
	}
	function preset(k: FriendPreset) {
		push();
		friend = presetFriend(k);
		brush = 1;
		sfx('pop', 1.2);
	}
	function setMotion(m: CritterMotion) {
		friend.motion = m;
	}
	function setInk(k: number, hex: string) {
		const ink = friend.ink.slice();
		ink[k - 1] = hex;
		friend.ink = ink;
	}
	function addInk() {
		if (friend.ink.length >= MAX_FRIEND_INKS) return;
		friend.ink = [...friend.ink, INKS.find((c) => !friend.ink.includes(c)) ?? 'ffd23d'];
		brush = friend.ink.length;
	}
	function dropInk(k: number) {
		if (friend.ink.length <= 1) return;
		friend.cells = friend.cells.map((v) => (v === k ? 0 : v > k ? v - 1 : v));
		friend.ink = friend.ink.filter((_, i) => i !== k - 1);
		brush = Math.min(brush, friend.ink.length);
	}

	function drawPad() {
		const c = pad;
		const ctx = c?.getContext('2d');
		if (!c || !ctx) return;
		const w = c.clientWidth;
		const h = c.clientHeight;
		if (!w) return;
		const dpr = Math.min(2, window.devicePixelRatio || 1);
		if (c.width !== Math.round(w * dpr)) {
			c.width = Math.round(w * dpr);
			c.height = Math.round(h * dpr);
		}
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		const sx = w / FRIEND_W;
		const sy = h / FRIEND_H;
		ctx.fillStyle = '#14110f';
		ctx.fillRect(0, 0, w, h);
		for (let y = 0; y < FRIEND_H; y++)
			for (let x = 0; x < FRIEND_W; x++) {
				const v = friend.cells[y * FRIEND_W + x];
				if (!v) continue;
				ctx.fillStyle = `#${friend.ink[v - 1] ?? 'ffffff'}`;
				ctx.fillRect(x * sx, y * sy, Math.ceil(sx), Math.ceil(sy));
			}
		ctx.lineWidth = 1;
		ctx.strokeStyle = 'rgba(255,255,255,0.16)';
		ctx.beginPath();
		for (let i = 1; i < FRIEND_W; i++) {
			ctx.moveTo(i * sx + 0.5, 0);
			ctx.lineTo(i * sx + 0.5, h);
		}
		for (let i = 1; i < FRIEND_H; i++) {
			ctx.moveTo(0, i * sy + 0.5);
			ctx.lineTo(w, i * sy + 0.5);
		}
		ctx.stroke();
	}
	$effect(() => {
		void friend.cells;
		void friend.ink;
		drawPad();
	});

	/* -------------------------------------------------------------- preview */

	let frameNo = $state(0);
	let timer = 0;
	const frames = $derived(friendFrames(cleanFriend($state.snapshot(friend)) ?? { ...friend, cells: new Array(FRIEND_W * FRIEND_H).fill(0) }));
	/** The current frame laid out as text rows, one coloured glyph per cell. */
	const lines = $derived.by(() => {
		const f = frames[frameNo % 3] ?? [];
		const rows: { ch: string; color: string }[][] = [];
		for (let y = -3; y <= 2; y++) {
			const row: { ch: string; color: string }[] = [];
			for (let x = -FRIEND_W / 2; x < FRIEND_W / 2; x++) {
				const g = f.find((q) => q.dx === x && q.dy === y);
				row.push(g ? { ch: g.ch, color: g.color } : { ch: ' ', color: 'transparent' });
			}
			rows.push(row);
		}
		return rows;
	});

	const hasAny = $derived(friend.cells.some((v) => v > 0));
	function save() {
		const out = cleanFriend({ ...$state.snapshot(friend), name: cleanFriendName(friend.name) });
		if (!out) return;
		sfx('chime');
		onsave(out);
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
		dialog?.focus();
		// Reduced motion: hold the first frame.
		if (!reduced) timer = window.setInterval(() => (frameNo = (frameNo + 1) % 3), 260);
		const ro = new ResizeObserver(() => drawPad());
		if (pad) ro.observe(pad);
		return () => ro.disconnect();
	});
	onDestroy(() => {
		if (timer) clearInterval(timer);
	});
</script>

<svelte:window onkeydown={onkey} />

<div class="scrim" role="presentation" onpointerdown={(e) => e.target === e.currentTarget && onclose()}>
	<div class="book" role="dialog" aria-modal="true" aria-labelledby="friend-title" tabindex="-1" bind:this={dialog}>
		<header>
			<p class="kicker">Sketchbook · eight cells wide, four tall</p>
			<h2 id="friend-title">Draw my <em>friend</em></h2>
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
						aria-label="Friend sprite, {FRIEND_W} by {FRIEND_H} cells. Drag to paint with the chosen ink; tap a painted cell to erase it."
					></canvas>
				</div>
				<div class="tools">
					<button type="button" onclick={undo}><Icon name="undo" size={14} /> Undo</button>
					<button type="button" onclick={clear}>Clear</button>
				</div>
				<div class="tools">
					<span class="lbl">Start from</span>
					{#each FRIEND_PRESETS as k (k)}
						<button type="button" onclick={() => preset(k)}>{FRIEND_PRESET_LABEL[k]}</button>
					{/each}
				</div>
			</div>
			<div class="side">
				<div class="preview" role="img" aria-label="Live preview of your friend">
					<pre aria-hidden="true">{#each lines as row}<span class="ln">{#each row as c}<span style:color={c.color}>{c.ch}</span>{/each}</span>{/each}</pre>
					<span class="tag">{friend.motion === 'crawl' ? 'crawling' : 'flying'}</span>
				</div>
				<fieldset>
					<legend>Name</legend>
					<input
						class="name"
						type="text"
						maxlength={MAX_FRIEND_NAME}
						placeholder="Give it a name"
						value={friend.name}
						oninput={(e) => (friend.name = e.currentTarget.value.replace(/[^A-Za-z0-9 '.\-]/g, ''))}
					/>
				</fieldset>
				<fieldset>
					<legend>Moves</legend>
					<div class="seg">
						<button type="button" class:on={friend.motion === 'crawl'} aria-pressed={friend.motion === 'crawl'} onclick={() => setMotion('crawl')}>Crawls</button>
						<button type="button" class:on={friend.motion === 'fly'} aria-pressed={friend.motion === 'fly'} onclick={() => setMotion('fly')}>Flies</button>
					</div>
				</fieldset>
				<fieldset>
					<legend>Ink <span class="sub">· tap to paint, the wheel recolours the selected ink</span></legend>
					<div class="chips inks">
						<button type="button" class="eraser" class:on={brush === 0} aria-label="Eraser" title="Eraser" onclick={() => (brush = 0)}><Icon name="eraser" size={14} /></button>
						{#each friend.ink as c, i (i)}
							<span class="ink">
								<button type="button" class:on={brush === i + 1} style:--c="#{c}" aria-label="Ink {i + 1} #{c}" onclick={() => (brush = i + 1)}></button>
								{#if friend.ink.length > 1}
									<button type="button" class="drop" aria-label="Remove ink {i + 1}" onclick={() => dropInk(i + 1)}><Icon name="close" size={12} /></button>
								{/if}
							</span>
						{/each}
						{#if friend.ink.length < MAX_FRIEND_INKS}
							<button type="button" class="add-ink" aria-label="Add an ink" onclick={addInk}><Icon name="plus" size={14} /></button>
						{/if}
						{#if brush > 0}
							<ColorPick value={friend.ink[brush - 1]} seed={friend.ink[brush - 1]} label="Change ink {brush}" onchange={(h) => setInk(brush, h)} />
						{/if}
					</div>
				</fieldset>
				<button type="button" class="add" onclick={save} disabled={!hasAny}>Add it <Icon name="arrow-right" /></button>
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
		width: min(820px, 100%);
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
		display: grid;
		place-items: center;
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
		border: 3px solid var(--s-ink);
		line-height: 0;
	}
	.pad {
		width: 100%;
		aspect-ratio: 8 / 6;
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
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
	}
	.tools button:hover,
	.seg button:hover {
		background: var(--s-ink);
		color: var(--s-paper);
	}
	.seg {
		display: flex;
		gap: 0.3rem;
	}
	.seg button.on {
		background: var(--s-accent);
		color: var(--s-ink);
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
		min-height: 9rem;
		display: grid;
		place-items: center;
		padding: 0.6rem;
	}
	.preview pre {
		margin: 0;
		font-family: var(--mono);
		font-size: 1.5rem;
		line-height: 1.15;
	}
	.ln {
		display: block;
		white-space: pre;
	}
	.tag {
		position: absolute;
		top: 0.4rem;
		left: 0.5rem;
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
	.name {
		font: inherit;
		font-family: var(--mono);
		border: 2px solid var(--s-ink);
		background: transparent;
		color: var(--s-ink);
		padding: 0.4rem 0.55rem;
		width: 100%;
		box-sizing: border-box;
	}
	.name:focus-visible {
		outline: 2px solid var(--s-accent);
		outline-offset: 2px;
	}
	.chips {
		--cp-size: 1.9rem;
		display: flex;
		gap: 0.35rem;
		flex-wrap: wrap;
		align-items: center;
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
	.chips .eraser,
	.chips .add-ink {
		background: transparent;
		color: var(--s-ink);
		display: inline-grid;
		place-items: center;
	}
	.chips .add-ink {
		border-style: dashed;
	}
	.ink {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		padding-right: 4px;
	}
	.chips .drop {
		width: 1rem;
		height: 1rem;
		border: 0;
		background: transparent;
		color: var(--s-ink);
		padding: 0;
		opacity: 0.6;
		border-radius: 0;
		display: inline-grid;
		place-items: center;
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
		display: flex;
		align-items: center;
		gap: 0.5rem;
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
