<script lang="ts">
	import { FLOWERS } from '../lib/flowers';
	import { COLOR_ORDER, isHexColor, PETAL, petalOf } from '../lib/palette';
	import { CUSTOM_BASE, nearestColorId, type CustomFlower } from '../lib/customFlower';
	import { DEFAULT_STYLE } from '../lib/look';
	import type { ColorId, FlowerId, Placement, RenderStyle } from '../lib/types';
	import FlowerPreview from './FlowerPreview.svelte';
	import ColorPick from './ColorPick.svelte';

	let {
		customs = [],
		renderStyle = DEFAULT_STYLE,
		full = false,
		onpick,
		ongrab,
		ondraw,
		onforget,
		compact = false,
	}: {
		/** The user's hand-drawn flowers (most recent first). */
		customs?: CustomFlower[];
		renderStyle?: RenderStyle;
		full?: boolean;
		/** Tap / Enter: add straight to the bouquet. */
		onpick: (p: Placement, from: DOMRect) => void;
		/** Pointer drag started: hand the seed to the stage drag. */
		ongrab: (p: Placement, e: PointerEvent, from: DOMRect) => void;
		ondraw: () => void;
		onforget?: (index: number) => void;
		/** Phone sheet: smaller packets. */
		compact?: boolean;
	} = $props();
	const pw = $derived(compact ? 92 : 128);

	let colors = $state<Record<string, ColorId>>(Object.fromEntries(FLOWERS.map((f) => [f.id, f.defaultColor])));
	let hover = $state<string | null>(null);
	let track: HTMLDivElement | undefined;

	type Press = { p: Placement; x: number; y: number; id: number; el: HTMLElement; grabbed: boolean };
	let press: Press | null = null;

	function down(e: PointerEvent, p: Placement) {
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		if ((e.target as HTMLElement).closest('.dot, .forget, .pick, .cp')) return;
		const el = e.currentTarget as HTMLElement;
		press = { p, x: e.clientX, y: e.clientY, id: e.pointerId, el, grabbed: false };
		// Keep receiving moves after a quick flick leaves the packet.
		try {
			el.setPointerCapture(e.pointerId);
		} catch {
			/* synthetic pointer */
		}
	}
	function moveP(e: PointerEvent) {
		if (!press || press.id !== e.pointerId || press.grabbed) return;
		const dx = e.clientX - press.x;
		const dy = e.clientY - press.y;
		const far = dx * dx + dy * dy > 81;
		// Touch: sideways swipes scroll the tray; lifting up grabs the seed.
		const ok = e.pointerType === 'mouse' ? far : far && dy < 0 && Math.abs(dy) > Math.abs(dx) * 0.9;
		if (ok && !full) {
			press.grabbed = true;
			ongrab(press.p, e, press.el.getBoundingClientRect());
		} else if (far && e.pointerType !== 'mouse') press = null;
	}
	function upP(e: PointerEvent, p: Placement) {
		const pr = press;
		press = null;
		if (!pr || pr.id !== e.pointerId || pr.grabbed) return;
		if ((e.target as HTMLElement).closest('.dot, .forget')) return;
		onpick(p, (e.currentTarget as HTMLElement).getBoundingClientRect());
	}
	function key(e: KeyboardEvent, p: Placement) {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			e.stopPropagation();
			onpick(p, (e.currentTarget as HTMLElement).getBoundingClientRect());
		}
	}
	function wheel(e: WheelEvent) {
		if (!track || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
		track.scrollLeft += e.deltaY;
		e.preventDefault();
	}
	function nudge(dir: number) {
		track?.scrollBy({ left: dir * track.clientWidth * 0.7, behavior: 'smooth' });
	}
	const seedOf = (id: FlowerId): Placement => ({ id, color: colors[id] });
	const customOf = (c: CustomFlower): Placement => ({ id: CUSTOM_BASE, color: nearestColorId(c.petal), custom: c });
</script>

<div class="tray" class:full>
	<button type="button" class="arrow l" onclick={() => nudge(-1)} aria-label="Scroll seeds left">←</button>
	<div class="track" bind:this={track} onwheel={wheel} role="group" aria-label="Seed packets: tap to add, drag or fling onto the bouquet">
		<button type="button" class="packet draw" onclick={ondraw} title="Draw your own flower (P)">
			<span class="num">✎</span>
			<span class="big">Draw<br /><em>your own</em></span>
			<span class="sub">sketch → 3D</span>
		</button>
		{#each customs as c, i (i + ':' + c.petal + c.strokes.length)}
			{@const p = customOf(c)}
			<div
				class="packet mine"
				role="button"
				tabindex="0"
				aria-label="Your drawn flower {i + 1}. Enter to add."
				style:--tint="#{c.petal}"
				onpointerdown={(e) => down(e, p)}
				onpointermove={moveP}
				onpointerup={(e) => upP(e, p)}
				onpointerenter={() => (hover = 'c' + i)}
				onpointerleave={() => (hover = null)}
				onkeydown={(e) => key(e, p)}
			>
				<span class="num">M{i + 1}</span>
				<FlowerPreview flower={p} label="" {renderStyle} width={pw} short={compact} spin={hover === 'c' + i} />
				<span class="name"><em>Mine</em> no.{i + 1}</span>
				{#if onforget}
					<button
						type="button"
						class="forget"
						aria-label="Delete Mine no.{i + 1} (also removes it from the bouquet)"
						title="Delete this drawing"
						onpointerdown={(e) => e.stopPropagation()}
						onpointerup={(e) => e.stopPropagation()}
						onkeydown={(e) => e.stopPropagation()}
						onclick={(e) => {
							e.stopPropagation();
							onforget(i);
						}}>×</button
					>
				{/if}
			</div>
		{/each}
		{#each FLOWERS as f, i (f.id)}
			{@const p = seedOf(f.id)}
			<div
				class="packet"
				role="button"
				tabindex="0"
				aria-label="{f.name}, {petalOf(colors[f.id]).name}. Enter to add."
				style:--tint={petalOf(colors[f.id]).mid}
				onpointerdown={(e) => down(e, p)}
				onpointermove={moveP}
				onpointerup={(e) => upP(e, p)}
				onpointerenter={() => (hover = f.id)}
				onpointerleave={() => (hover = null)}
				onfocus={() => (hover = f.id)}
				onblur={() => (hover = null)}
				onkeydown={(e) => key(e, p)}
			>
				<span class="num">{String(i + 1).padStart(2, '0')}</span>
				<FlowerPreview flower={p} label="" {renderStyle} width={pw} short={compact} spin={hover === f.id} />
				<span class="name">{f.name}</span>
				<span class="dots" role="radiogroup" aria-label="{f.name} colour">
					{#each COLOR_ORDER as col (col)}
						<button
							type="button"
							class="dot"
							class:on={colors[f.id] === col}
							style:--c={PETAL[col].mid}
							role="radio"
							aria-checked={colors[f.id] === col}
							aria-label={PETAL[col].name}
							onpointerdown={(e) => e.stopPropagation()}
							onclick={(e) => {
								e.stopPropagation();
								colors[f.id] = col;
							}}
						></button>
					{/each}
					<ColorPick
						size="sm"
						value={isHexColor(colors[f.id]) ? colors[f.id].slice(1) : ''}
						seed={petalOf(colors[f.id]).mid.slice(1)}
						label="Any colour for {f.name}"
						onchange={(h) => (colors[f.id] = `#${h}`)}
					/>
				</span>
			</div>
		{/each}
	</div>
	<button type="button" class="arrow r" onclick={() => nudge(1)} aria-label="Scroll seeds right">→</button>
</div>

<style>
	.tray {
		position: relative;
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: stretch;
		gap: 0.4rem;
	}
	.track {
		display: flex;
		gap: 0.7rem;
		overflow-x: auto;
		overscroll-behavior-x: contain;
		scroll-snap-type: x proximity;
		padding: 0.9rem 0.3rem 0.5rem;
		scrollbar-width: none;
	}
	.track::-webkit-scrollbar {
		display: none;
	}
	.arrow {
		align-self: center;
		width: 2.2rem;
		height: 2.2rem;
		border: 2px solid var(--s-paper);
		background: var(--s-ink);
		color: var(--s-paper);
		font-size: 1rem;
		cursor: pointer;
	}
	.arrow:hover {
		background: var(--s-accent);
		color: var(--s-ink);
	}
	.packet {
		flex: 0 0 auto;
		width: 9.4rem;
		position: relative;
		scroll-snap-align: start;
		background: var(--s-paper);
		color: var(--s-ink);
		border: 2px solid var(--s-ink);
		padding: 1.35rem 0.5rem 0.5rem;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.35rem;
		cursor: grab;
		touch-action: pan-x;
		user-select: none;
		-webkit-user-select: none;
		box-shadow: 4px 4px 0 var(--tint, var(--s-accent));
		transition:
			transform 0.22s var(--ease-out),
			box-shadow 0.22s var(--ease-out);
		font: inherit;
	}
	.packet:focus-visible {
		transform: translateY(-6px);
		outline: 3px solid var(--s-acid);
		outline-offset: 2px;
	}
	@media (hover: hover) {
		.packet:hover {
			transform: translateY(-8px) rotate(-1.5deg);
			box-shadow: 6px 10px 0 var(--tint, var(--s-accent));
		}
		.packet:nth-child(even):hover {
			transform: translateY(-8px) rotate(1.5deg);
		}
	}
	.packet:active {
		cursor: grabbing;
	}
	.full .packet:not(.draw) {
		opacity: 0.55;
		cursor: not-allowed;
	}
	.num {
		position: absolute;
		top: 0.25rem;
		left: 0.4rem;
		font-family: var(--mono);
		font-size: 0.62rem;
		letter-spacing: 0.1em;
	}
	.packet :global(.fp) {
		width: 100%;
		background: #14110f;
		border: 2px solid var(--s-ink);
		min-height: 5.2rem;
	}
	.name {
		font-family: var(--serif);
		font-style: italic;
		font-size: 1.15rem;
		line-height: 1;
		letter-spacing: -0.02em;
		white-space: nowrap;
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.dots {
		display: flex;
		gap: 3px;
	}
	.dot {
		width: 11px;
		height: 11px;
		padding: 0;
		border-radius: 50%;
		border: 1.5px solid var(--s-ink);
		background: var(--c);
		cursor: pointer;
	}
	.dot.on {
		transform: scale(1.35);
		box-shadow: 0 0 0 1.5px var(--s-paper), 0 0 0 3px var(--s-ink);
	}
	.draw {
		background: var(--s-accent);
		justify-content: center;
		cursor: pointer;
		box-shadow: 4px 4px 0 var(--s-ink);
		text-align: center;
	}
	.draw .big {
		font-family: var(--serif);
		font-size: 1.9rem;
		line-height: 0.92;
		letter-spacing: -0.03em;
	}
	.draw .sub {
		font-family: var(--mono);
		font-size: 0.62rem;
		letter-spacing: 0.12em;
		text-transform: uppercase;
	}
	.mine {
		background: color-mix(in srgb, var(--tint) 22%, var(--s-paper));
	}
	.forget {
		position: absolute;
		z-index: 3;
		top: -2px;
		right: -2px;
		width: 30px;
		height: 30px;
		display: grid;
		place-items: center;
		padding: 0;
		border: 2px solid var(--s-ink);
		background: var(--s-paper);
		font: 700 1rem/1 var(--mono);
		cursor: pointer;
		color: var(--s-ink);
		touch-action: manipulation;
	}
	.forget:hover,
	.forget:focus-visible {
		background: var(--s-accent);
	}
	/* a 44px hit area on touch without a bigger glyph */
	.forget::before {
		content: '';
		position: absolute;
		inset: -8px;
	}
	@media (max-width: 760px) {
		.arrow {
			display: none;
		}
		.tray {
			grid-template-columns: minmax(0, 1fr);
		}
		.track {
			gap: 0.5rem;
			padding: 0.5rem 0.2rem 0.4rem;
		}
		.packet {
			width: 6.3rem;
			padding: 1.05rem 0.3rem 0.35rem;
			gap: 0.25rem;
			box-shadow: 3px 3px 0 var(--tint, var(--s-accent));
		}
		.packet :global(.fp) {
			min-height: 0;
		}

		.name {
			font-size: 0.92rem;
		}
		.dot {
			width: 8px;
			height: 8px;
			border-width: 1px;
		}
		.dots {
			gap: 2px;
		}
		.draw .big {
			font-size: 1.35rem;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.packet,
		.packet:hover {
			transition: none;
			transform: none;
		}
	}
</style>
