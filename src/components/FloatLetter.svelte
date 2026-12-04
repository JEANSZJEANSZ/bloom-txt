<script lang="ts">
	import Icon from './Icon.svelte';
	import { onDestroy, onMount } from 'svelte';
	import { OCCASION_BY_ID } from '../lib/occasions';
	import { decodeFrame, graphemes, wordTokens } from '../lib/glyphs';
	import type { LetterChar } from '../lib/giftFx';
	import type { Letter } from '../lib/types';

	export type FloatLetterHandle = {
		measure: () => { chars: LetterChar[]; font: string; color: string } | null;
		anchor: () => DOMRect | null;
		revealDear: () => Promise<void>;
		revealSign: () => Promise<void>;
		showAll: () => void;
	};

	let {
		letter,
		floating = false,
		handle = $bindable(),
		onrelayout,
	}: {
		letter: Letter;
		/** Text is drawn by the FX layer (kept in the DOM, transparent, for selection and screen readers). */
		floating?: boolean;
		handle?: FloatLetterHandle;
		onrelayout?: () => void;
	} = $props();

	const occasion = $derived(OCCASION_BY_ID[letter.occasion] ?? OCCASION_BY_ID.love);
	const dearFull = $derived(letter.to ? `Dear ${letter.to},` : 'Hello you,');
	const signFull = $derived(letter.from ? `— ${letter.from}` : '');

	// paragraphs → tokens → graphemes
	const paras = $derived(
		(letter.message || '').split('\n').map((line) =>
			wordTokens(line).map((tok) => ({ space: tok.space, g: tok.space ? [tok.text] : graphemes(tok.text) })),
		),
	);

	let dear = $state('');
	let sign = $state('');
	let inkEl: HTMLDivElement | undefined = $state();
	let raf = 0;

	const pending = new Set<() => void>();
	function animate(full: string, set: (s: string) => void, ms: number): Promise<void> {
		const g = graphemes(full);
		return new Promise((done) => {
			const res = () => {
				pending.delete(res);
				done();
			};
			pending.add(res);
			const t0 = performance.now();
			const seed = (Math.random() * 20) | 0;
			const step = () => {
				const t = Math.min(1, (performance.now() - t0) / ms);
				set(decodeFrame(g, t, seed + ((t * 30) | 0)));
				if (t < 1) raf = requestAnimationFrame(step);
				else res();
			};
			step();
		});
	}

	function measure() {
		if (!inkEl) return null;
		const base = inkEl.getBoundingClientRect();
		const cs = getComputedStyle(inkEl);
		const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
		const chars: LetterChar[] = [];
		for (const el of inkEl.querySelectorAll<HTMLElement>('[data-g]')) {
			const r = el.getBoundingClientRect();
			if (!r.width && !r.height) continue;
			chars.push({ x: r.left - base.left, y: r.top + r.height / 2 - base.top, ch: el.textContent ?? '' });
		}
		return { chars, font, color: cs.getPropertyValue('--pg-card-ink').trim() || '#14110f' };
	}

	handle = {
		measure,
		anchor: () => inkEl?.getBoundingClientRect() ?? null,
		revealDear: () => animate(dearFull, (s) => (dear = s), 900),
		revealSign: () => (signFull ? animate(signFull, (s) => (sign = s), 800) : Promise.resolve()),
		showAll() {
			cancelAnimationFrame(raf);
			dear = dearFull;
			sign = signFull;
			for (const r of [...pending]) r();
		},
	};

	let ro: ResizeObserver | undefined;
	let lastW = 0;
	let lastH = 0;
	// Keep the floating glyphs locked to the real text: re-measure whenever the
	// text box changes size (reflow, rotation) or a web font finishes loading.
	const onFonts = () => onrelayout?.();
	onMount(() => {
		ro = new ResizeObserver(() => {
			const w = inkEl?.clientWidth ?? 0;
			const h = inkEl?.clientHeight ?? 0;
			if (w !== lastW || h !== lastH) {
				lastW = w;
				lastH = h;
				onrelayout?.();
			}
		});
		if (inkEl) ro.observe(inkEl);
		document.fonts?.addEventListener?.('loadingdone', onFonts);
	});
	onDestroy(() => {
		document.fonts?.removeEventListener?.('loadingdone', onFonts);
		cancelAnimationFrame(raf);
		for (const r of [...pending]) r();
		ro?.disconnect();
	});
</script>

<article class="letter" style:--accent={occasion.hue}>
	<header>
		<span class="no">No.01</span>
		<span class="occ">{occasion.greeting}</span>
		<span class="stamp" aria-hidden="true"><Icon name="flower" size={18} /></span>
	</header>
	<p class="dear" aria-label={dearFull}>{dear || '\u00a0'}</p>
	{#if letter.message}
		<div class="ink" class:float={floating} bind:this={inkEl}>
			{#each paras as words, pi (pi)}
				{#if words.length === 0}
					<div class="gap"></div>
				{:else}
					<p>
						{#each words as w, wi (wi)}{#if w.space}{w.g[0]}{:else}<span class={w.g.length <= 18 ? 'w' : undefined}>{#each w.g as ch, ci (ci)}<span data-g>{ch}</span>{/each}</span>{/if}{/each}
					</p>
				{/if}
			{/each}
		</div>
	{/if}
	{#if signFull}
		<p class="sign" aria-label={signFull}>{sign || '\u00a0'}</p>
	{/if}
	<footer aria-hidden="true">
		<span>· · · · · · · · · · · · · · · · · · · · · · · · ·</span>
	</footer>
</article>

<style>
	.letter {
		position: relative;
		background: var(--pg-card, #f1e9dc);
		color: var(--pg-card-ink, #14110f);
		border: 3px solid var(--pg-card-ink, #14110f);
		box-shadow: 10px 10px 0 var(--pg-accent, #ff5b2e);
		padding: clamp(1.1rem, 3vw, 2rem) clamp(1.1rem, 3vw, 2.1rem) 1.2rem;
	}
	header {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		font-family: var(--mono);
		font-size: 0.68rem;
		letter-spacing: 0.16em;
		text-transform: uppercase;
		margin-bottom: 1rem;
	}
	.no {
		background: var(--pg-card-ink, #14110f);
		color: var(--pg-card, #f1e9dc);
		padding: 0.12rem 0.4rem;
	}
	.occ {
		color: var(--accent);
		filter: saturate(1.2) brightness(0.85);
		flex: 1;
	}
	.stamp {
		width: 2rem;
		height: 2rem;
		display: grid;
		place-items: center;
		border: 2px dashed var(--pg-card-ink, #14110f);
		background: #d7ff3d;
		font-size: 1rem;
		transform: rotate(6deg);
	}
	.dear {
		font-family: var(--serif);
		font-style: italic;
		font-size: clamp(1.6rem, 3.6vw, 2.3rem);
		letter-spacing: -0.02em;
		line-height: 1.1;
		margin: 0 0 0.8rem;
		min-height: 1.1em;
	}
	.ink {
		font-family: var(--serif);
		font-size: clamp(1.02rem, 1.5vw, 1.16rem);
		line-height: 1.75;
		overflow-wrap: anywhere;
	}
	.ink p {
		margin: 0;
	}
	.ink .gap {
		height: 0.9em;
	}
	.w {
		white-space: nowrap;
	}
	.ink.float {
		color: transparent;
	}
	.ink.float ::selection {
		color: #14110f;
		background: #d7ff3d;
	}
	.sign {
		font-family: var(--serif);
		font-style: italic;
		font-size: clamp(1.3rem, 2.6vw, 1.7rem);
		text-align: right;
		margin: 1.1rem 0 0;
		min-height: 1.2em;
	}
	footer {
		margin-top: 0.8rem;
		font-family: var(--mono);
		font-size: 0.7rem;
		color: var(--pg-card-ink, #14110f);
		opacity: 0.4;
		overflow: hidden;
		white-space: nowrap;
	}
	@media (max-width: 700px) {
		.letter {
			box-shadow: 6px 6px 0 var(--pg-accent, #ff5b2e);
		}
	}
</style>
