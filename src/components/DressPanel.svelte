<script lang="ts">
	import Icon from './Icon.svelte';
	import {
		BOW_LABEL,
		BOW_STYLES,
		DECO_IDS,
		DECO_META,
		MAX_DECOS,
	MAX_DRAWN_DECOS,
		WRAP_DEFAULT_COLOR,
		WRAP_LABEL,
		WRAP_STYLES,
		type BowStyle,
		type DecoId,
		type Dress,
		type WrapStyle,
	} from '../lib/dress';
	import { sfx } from '../lib/sfx';
	import ColorPick from './ColorPick.svelte';

	let {
		dress,
		part,
		onchange,
		ondrawbow,
		ondrawpaper,
		onadddeco,
	}: {
		dress: Dress;
		part: 'bow' | 'wrap' | 'deco';
		onchange: (d: Dress) => void;
		ondrawbow?: () => void;
		ondrawpaper?: () => void;
		onadddeco?: (id: DecoId) => void;
	} = $props();

	const BOW2 = ['', 'f6f3ec', 'ffd23d', 'e3142e', '2a2a2e', '4da3ff', '3fae55', 'b46bff'];
	const WRAPC = ['b98a5a', 'f6c3d5', '8fc8ff', 'f8f3ea', 'e9e4d8', 'c9f2c7', 'ffe08a', '2a2a2e', 'b46bff'];
	const GLYPH: Record<BowStyle, string> = { classic: '∞', big: '∞∞', double: '§∞', knot: '¥', drawn: '', none: '—' };

	const bow = $derived(dress.bow ?? 'classic');
	const wrap = $derived(dress.wrap ?? 'none');
	const n = $derived(dress.deco?.length ?? 0);
	const poolFull = $derived((dress.art?.length ?? 0) >= MAX_DRAWN_DECOS);

	function set(patch: Partial<Dress>) {
		onchange({ ...dress, ...patch });
		sfx('pluck', 1.1);
	}
	function setBow(b: BowStyle) {
		if (b === 'drawn' && !dress.drawn) {
			ondrawbow?.();
			return;
		}
		set({ bow: b });
	}
	function setWrap(w: WrapStyle) {
		if (w === 'drawn' && !dress.tile) {
			ondrawpaper?.();
			return;
		}
		set({ wrap: w, wrapC: undefined });
	}
</script>

{#if part === 'bow'}
	<div class="opts" role="radiogroup" aria-label="Bow style">
		{#each BOW_STYLES as b (b)}
			<button type="button" role="radio" aria-checked={bow === b} class:on={bow === b} onclick={() => setBow(b)}>
				<i>{#if b === 'drawn'}<Icon name="pencil" size={14} />{:else}{GLYPH[b]}{/if}</i>{BOW_LABEL[b]}
			</button>
		{/each}
	</div>
	<div class="row">
		<span class="lbl">Tails &amp; knot</span>
		<div class="chips">
			{#each BOW2 as c (c)}
				<button
					type="button"
					class:on={(dress.bow2 ?? '') === c}
					class:same={!c}
					style:--c={c ? `#${c}` : 'transparent'}
					aria-label={c ? `Tails #${c}` : 'Same as the bow'}
					title={c ? `#${c}` : 'Same as the bow'}
					onclick={() => set({ bow2: c || undefined })}
				></button>
			{/each}
			<ColorPick
				value={dress.bow2 && !BOW2.includes(dress.bow2) ? dress.bow2 : ''}
				seed={dress.bow2 || 'ff9cc8'}
				label="Any colour for the tails and knot"
				onchange={(c) => onchange({ ...dress, bow2: c })}
			/>
		</div>
	</div>
	<button type="button" class="cta" onclick={() => ondrawbow?.()}><Icon name="pencil" /> {dress.drawn ? 'Redraw my bow' : 'Draw my own bow'}</button>
{:else if part === 'wrap'}
	<div class="opts" role="radiogroup" aria-label="Wrapping paper">
		{#each WRAP_STYLES as w (w)}
			<button
				type="button"
				role="radio"
				aria-checked={wrap === w}
				class:on={wrap === w}
				onclick={() => setWrap(w)}
				style:--c={w === 'none' ? 'transparent' : w === 'drawn' ? `#${dress.tile?.bg ?? WRAP_DEFAULT_COLOR.drawn}` : `#${WRAP_DEFAULT_COLOR[w]}`}
			>
				<i class="sw"></i>{WRAP_LABEL[w]}
			</button>
		{/each}
	</div>
	{#if wrap !== 'none' && wrap !== 'drawn'}
		<div class="row">
			<span class="lbl">Paper</span>
			<div class="chips">
				{#each WRAPC as c (c)}
					<button
						type="button"
						class:on={(dress.wrapC ?? WRAP_DEFAULT_COLOR[wrap]) === c}
						style:--c="#{c}"
						aria-label="Paper #{c}"
						onclick={() => set({ wrapC: c })}
					></button>
				{/each}
				<ColorPick
					value={dress.wrapC && !WRAPC.includes(dress.wrapC) ? dress.wrapC : ''}
					seed={dress.wrapC ?? WRAP_DEFAULT_COLOR[wrap]}
					label="Any colour for the paper"
					onchange={(c) => onchange({ ...dress, wrapC: c })}
				/>
			</div>
		</div>
	{/if}
	<button type="button" class="cta" onclick={() => ondrawpaper?.()}><Icon name="pencil" /> {dress.tile ? 'Redraw my paper' : 'Draw my paper'}</button>
{:else}
	<p class="fine">Tap to add, then drag it on the stage. <b>{n}/{MAX_DECOS}</b></p>
	<div class="decos">
		{#each DECO_IDS as id (id)}
			<button
				type="button"
				disabled={n >= MAX_DECOS || (id === 'mine' && poolFull)}
				title={id === 'mine' ? (poolFull ? `Up to ${MAX_DRAWN_DECOS} drawings — redraw or duplicate one` : 'Sketch your own decoration') : undefined}
				onclick={() => onadddeco?.(id)}
				style:--c="#{DECO_META[id].color}"
			>
				<i>{#if DECO_META[id].icon}<Icon name={DECO_META[id].icon} size={14} />{:else}{DECO_META[id].glyph}{/if}</i>
				<span>{id === 'mine' ? 'Draw my own' : DECO_META[id].name}</span>
			</button>
		{/each}
	</div>
{/if}

<style>
	.opts {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 0.3rem;
	}
	.opts button,
	.decos button {
		font-family: var(--mono);
		font-size: 0.68rem;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		border: 2px solid var(--s-ink);
		background: transparent;
		color: var(--s-ink);
		padding: 0.4rem 0.35rem;
		cursor: pointer;
		display: flex;
		align-items: center;
		gap: 0.35rem;
		text-align: left;
		min-width: 0;
	}
	.opts button i,
	.decos button i {
		font-style: normal;
		font-weight: 700;
		color: var(--s-accent);
		min-width: 1.1rem;
		text-align: center;
	}
	.opts button.on {
		background: var(--s-ink);
		color: var(--s-paper);
		box-shadow: 3px 3px 0 var(--s-accent);
	}
	.opts button:hover:not(.on),
	.decos button:hover:not(:disabled) {
		background: color-mix(in srgb, var(--s-accent) 22%, transparent);
	}
	.sw {
		width: 0.9rem;
		height: 0.9rem;
		min-width: 0.9rem !important;
		background: var(--c);
		border: 1.5px solid currentColor;
		display: inline-block;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.lbl,
	.fine {
		font-family: var(--mono);
		font-size: 0.68rem;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		opacity: 0.75;
		margin: 0;
	}
	.chips {
		display: flex;
		gap: 0.3rem;
		flex-wrap: wrap;
		--cp-size: 1.5rem;
	}
	.chips button {
		width: 1.5rem;
		height: 1.5rem;
		border-radius: 50%;
		border: 2px solid var(--s-ink);
		background: var(--c);
		cursor: pointer;
	}
	.chips button.same {
		background: repeating-linear-gradient(45deg, transparent 0 3px, var(--s-ink) 3px 4px);
	}
	.chips button.on {
		box-shadow: 0 0 0 2px var(--s-paper), 0 0 0 4px var(--s-ink);
	}
	.chips :global(.cp.on) {
		outline: none;
		box-shadow: 0 0 0 2px var(--s-paper), 0 0 0 4px var(--s-ink);
	}
	.cta {
		justify-self: start;
		font-family: var(--mono);
		font-size: 0.74rem;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		border: 2px solid var(--s-ink);
		background: var(--s-accent);
		color: var(--s-ink);
		padding: 0.45rem 0.7rem;
		cursor: pointer;
		box-shadow: 3px 3px 0 var(--s-ink);
	}
	.cta:hover {
		transform: translate(-1px, -1px);
		box-shadow: 4px 4px 0 var(--s-ink);
	}
	.decos {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0.3rem;
	}
	.decos button i {
		color: var(--c);
		text-shadow: 0 0 1px var(--s-ink), 0 0 1px var(--s-ink);
	}
	.decos button:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.decos span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
