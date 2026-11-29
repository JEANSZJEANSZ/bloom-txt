<script lang="ts">
	import { BACKDROPS, bgOf, hexHsl, hslHex } from '../lib/backdrop';
	import { stageBg } from '../lib/draw';

	let { bg = $bindable(), onpick }: { bg: string; onpick?: () => void } = $props();

	const cur = $derived(bgOf(bg));
	const HINT = {
		none: 'dark backdrop: glyphs glow',
		darken: 'light backdrop: ink deepens, keeps its hue, stays crisp',
		lighten: 'coloured backdrop: ink lifts off it, keeps its hue',
	} as const;
	const hsl = $derived(hexHsl(cur));
	let hue = $state(0);
	let light = $state(0);
	let fromSlider = false;
	$effect(() => {
		const h = hsl;
		if (fromSlider) {
			fromSlider = false;
			return;
		}
		hue = Math.round(h.h);
		light = Math.round(h.l * 100);
	});

	function set(hex: string) {
		bg = bgOf(hex);
		onpick?.();
	}
	function custom() {
		// Saturation eases off at the extremes so very dark / light picks stay elegant.
		const l = light / 100;
		const s = 0.25 + 0.5 * (1 - Math.abs(l - 0.5) * 1.6);
		fromSlider = true;
		set(hslHex(hue, Math.max(0.12, s), l));
	}
</script>

<div class="bgp">
	<div class="swatches" role="radiogroup" aria-label="Stage backdrop">
		{#each BACKDROPS as b (b.id)}
			<button
				type="button"
				role="radio"
				aria-checked={cur === b.hex}
				class:on={cur === b.hex}
				style:--sw="#{b.hex}"
				title={b.name}
				aria-label={b.name}
				onclick={() => set(b.hex)}
			></button>
		{/each}
		<label class="exact" title="Pick any colour">
			<span class="sr">Exact colour</span>
			<input type="color" value="#{cur}" oninput={(e) => set((e.currentTarget as HTMLInputElement).value.slice(1))} />
		</label>
	</div>
	<div class="sliders">
		<label>
			<span>Hue</span>
			<input class="hue" type="range" min="0" max="359" bind:value={hue} oninput={custom} />
		</label>
		<label>
			<span>Light</span>
			<input
				class="light"
				type="range"
				min="3"
				max="94"
				bind:value={light}
				oninput={custom}
				style:--h={hue}
			/>
		</label>
	</div>
	<p class="note">#{cur} · {HINT[stageBg(cur).ink.mode]}</p>
</div>

<style>
	.bgp {
		display: grid;
		gap: 0.7rem;
	}
	.swatches {
		display: grid;
		grid-template-columns: repeat(7, 1fr);
		gap: 0.4rem;
	}
	.swatches button,
	.exact {
		aspect-ratio: 1;
		border: 2px solid var(--s-ink);
		background: var(--sw);
		cursor: pointer;
		padding: 0;
		border-radius: 3px;
		transition: transform 0.18s var(--ease-out);
		position: relative;
	}
	.swatches button:hover {
		transform: translateY(-2px) rotate(-3deg);
	}
	.swatches button.on {
		outline: 3px solid var(--s-accent);
		outline-offset: 2px;
	}
	.exact {
		background: conic-gradient(from 0deg, #ff5b2e, #ffd23d, #6be07a, #3dc9ff, #8a5bff, #ff4dcf, #ff5b2e);
		display: block;
		overflow: hidden;
	}
	.exact input {
		position: absolute;
		inset: 0;
		opacity: 0;
		cursor: pointer;
		width: 100%;
		height: 100%;
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
	}
	.sliders {
		display: grid;
		gap: 0.45rem;
	}
	.sliders label {
		display: grid;
		grid-template-columns: 3.4rem 1fr;
		align-items: center;
		font-family: var(--mono);
		font-size: 0.7rem;
		letter-spacing: 0.12em;
		text-transform: uppercase;
	}
	input[type='range'] {
		appearance: none;
		-webkit-appearance: none;
		height: 14px;
		border: 2px solid var(--s-ink);
		border-radius: 2px;
		margin: 0;
		width: 100%;
	}
	.hue {
		background: linear-gradient(90deg, #f44, #fd4, #4e6, #4df, #64f, #f4d, #f44);
	}
	.light {
		background: linear-gradient(90deg, #000, hsl(calc(var(--h) * 1deg) 60% 50%), #fff);
	}
	input[type='range']::-webkit-slider-thumb {
		-webkit-appearance: none;
		width: 12px;
		height: 24px;
		background: var(--s-paper);
		border: 2px solid var(--s-ink);
		cursor: ew-resize;
	}
	input[type='range']::-moz-range-thumb {
		width: 10px;
		height: 22px;
		background: var(--s-paper);
		border: 2px solid var(--s-ink);
		border-radius: 0;
	}
	.note {
		margin: 0;
		font-family: var(--mono);
		font-size: 0.68rem;
		opacity: 0.7;
	}
</style>
