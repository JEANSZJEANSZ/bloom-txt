<script lang="ts">
	import Icon from './Icon.svelte';
	import { OCCASIONS, OCCASION_BY_ID } from '../lib/occasions';
	import type { Letter, OccasionId } from '../lib/types';
	import { LIMITS } from '../lib/types';

	let { letter = $bindable() }: { letter: Letter } = $props();

	function setOccasion(id: OccasionId) {
		letter = { ...letter, occasion: id };
	}
	const occ = $derived(OCCASION_BY_ID[letter.occasion] ?? OCCASIONS[0]);
	const preview = $derived.by(() => {
		const m = (letter.message || '').trim();
		return m.length > 150 ? `${m.slice(0, 150).trimEnd()}…` : m;
	});
	const near = (n: number, max: number) => n >= max * 0.9;
</script>

<section class="editor" aria-labelledby="letter-title">
	<h2 id="letter-title" class="sr">Write a little letter</h2>

	<div class="block">
		<h3><span>A</span> Stamp</h3>
		<p class="fine">sets the card's colour and greeting</p>
		<div class="stamps" role="radiogroup" aria-label="Occasion stamp">
			{#each OCCASIONS as o (o.id)}
				<button
					type="button"
					class="stamp"
					class:on={letter.occasion === o.id}
					style:--accent={o.hue}
					onclick={() => setOccasion(o.id)}
					role="radio"
					aria-checked={letter.occasion === o.id}
					title={o.blurb}
				>
					<i aria-hidden="true">{#if o.icon}<Icon name={o.icon} size={14} />{:else}{o.seal}{/if}</i>
					<span>{o.label}</span>
				</button>
			{/each}
		</div>
	</div>

	<div class="block">
		<h3><span>B</span> Address</h3>
		<div class="env" style:--accent={occ.hue}>
			<label class="addr">
				<span class="k">to</span>
				<input type="text" maxlength={LIMITS.to} bind:value={letter.to} placeholder="someone special" autocomplete="off" />
			</label>
			<label class="addr">
				<span class="k">from</span>
				<input type="text" maxlength={LIMITS.from} bind:value={letter.from} placeholder="you" autocomplete="off" />
			</label>
			<span class="post" aria-hidden="true">{#if occ.icon}<Icon name={occ.icon} size={16} />{:else}{occ.seal}{/if}</span>
		</div>
	</div>

	<div class="block">
		<h3><span>C</span> Caption</h3>
		<label class="field">
			<span class="k">line under the bouquet <em class:near={near(letter.note.length, LIMITS.note)}>{letter.note.length}/{LIMITS.note}</em></span>
			<input class="typed" type="text" maxlength={LIMITS.note} bind:value={letter.note} placeholder="you are my forever wildflower" />
		</label>
	</div>

	<div class="block">
		<h3><span>D</span> Letter</h3>
		<label class="field">
			<span class="k">sealed inside the envelope <em class:near={near(letter.message.length, LIMITS.message)}>{letter.message.length}/{LIMITS.message}</em></span>
			<textarea class="paper" rows="7" maxlength={LIMITS.message} bind:value={letter.message} placeholder="A few sentences, just for them."></textarea>
		</label>
	</div>

	<div class="block last">
		<h3><span>E</span> Preview</h3>
		<article class="card" style:--accent={occ.hue} aria-label="How the letter card will look">
			<header>
				<span>No.01</span>
				<span class="g">{occ.greeting}</span>
				<b aria-hidden="true">{#if occ.icon}<Icon name={occ.icon} size={16} />{:else}{occ.seal}{/if}</b>
			</header>
			<p class="dear">{letter.to ? `Dear ${letter.to},` : 'Hello you,'}</p>
			<p class="body" class:empty={!preview}>{preview || 'your letter will appear here…'}</p>
			{#if letter.from}<p class="sign">— {letter.from}</p>{/if}
		</article>
	</div>
</section>

<style>
	.editor {
		display: grid;
		gap: 1.1rem;
		color: var(--s-ink);
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
	.block {
		display: grid;
		gap: 0.55rem;
		padding-bottom: 1.1rem;
		border-bottom: 1.5px dashed color-mix(in srgb, var(--s-ink) 35%, transparent);
	}
	.block.last {
		border-bottom: 0;
	}
	h3 {
		margin: 0;
		font-family: var(--serif);
		font-weight: 400;
		font-size: 1.55rem;
		letter-spacing: -0.03em;
		line-height: 1;
	}
	h3 span {
		font-family: var(--mono);
		font-size: 0.7rem;
		vertical-align: super;
		color: var(--s-accent);
		margin-right: 0.2rem;
	}
	.fine,
	.k {
		font-family: var(--mono);
		font-size: 0.68rem;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		margin: 0;
	}
	.fine {
		opacity: 0.7;
		margin-top: -0.2rem;
	}

	/* A · stamps: toggle buttons like the bow styles */
	.stamps {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 0.3rem;
	}
	.stamp {
		font-family: var(--mono);
		font-size: 0.68rem;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		border: 2px solid var(--s-ink);
		background: transparent;
		color: var(--s-ink);
		padding: 0.4rem 0.35rem;
		min-height: 44px;
		cursor: pointer;
		display: flex;
		align-items: center;
		gap: 0.4rem;
		text-align: left;
		min-width: 0;
	}
	.stamp span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.stamp i {
		font-style: normal;
		font-weight: 700;
		width: 1.45rem;
		height: 1.45rem;
		flex: none;
		display: grid;
		place-items: center;
		color: var(--accent);
		/* perforated postage edge */
		background:
			radial-gradient(circle, transparent 0 1.6px, var(--s-paper) 1.8px) -3px -3px / 6px 6px,
			var(--s-paper);
		outline: 1.5px dashed currentColor;
		outline-offset: -3px;
	}
	.stamp.on {
		background: var(--s-ink);
		color: var(--s-paper);
		box-shadow: 3px 3px 0 var(--s-accent);
	}
	.stamp:hover:not(.on) {
		background: color-mix(in srgb, var(--s-accent) 22%, transparent);
	}
	.stamp:focus-visible,
	input:focus-visible,
	textarea:focus-visible {
		outline: 2px solid var(--s-accent);
		outline-offset: 2px;
	}

	/* B · envelope address block */
	.env {
		position: relative;
		border: 2px solid var(--s-ink);
		background:
			repeating-linear-gradient(-45deg, var(--accent) 0 6px, transparent 6px 12px, #3a6ea5 12px 18px, transparent 18px 24px) top / 100% 5px no-repeat,
			#fffdf8;
		box-shadow: 4px 4px 0 var(--s-accent);
		padding: 1rem 3.4rem 0.7rem 0.8rem;
		display: grid;
		gap: 0.4rem;
	}
	.addr {
		display: grid;
		grid-template-columns: 3.2rem 1fr;
		align-items: end;
		gap: 0.4rem;
	}
	.addr input {
		border: 0;
		border-bottom: 1.5px solid var(--s-ink);
		background: transparent;
		font-family: var(--serif);
		font-style: italic;
		font-size: 1.15rem;
		padding: 0.35rem 0.1rem 0.2rem;
		min-height: 44px;
		box-sizing: border-box;
		color: var(--s-ink);
		width: 100%;
		min-width: 0;
		border-radius: 0;
	}
	.post {
		position: absolute;
		right: 0.6rem;
		top: 0.9rem;
		width: 2.2rem;
		height: 2.6rem;
		display: grid;
		place-items: center;
		color: var(--accent);
		font-size: 1.1rem;
		border: 1.5px dashed var(--s-ink);
		background: var(--s-paper);
		transform: rotate(4deg);
	}

	/* C/D · typewriter inputs */
	.field {
		display: grid;
		gap: 0.3rem;
	}
	.k em {
		float: right;
		font-style: normal;
		font-variant-numeric: tabular-nums;
		opacity: 0.75;
	}
	.k em.near {
		color: var(--s-accent);
		opacity: 1;
	}
	.typed,
	.paper {
		font-family: var(--mono);
		font-size: 0.95rem;
		color: var(--s-ink);
		background: #fffdf8;
		border: 2px solid var(--s-ink);
		border-radius: 0;
		padding: 0.55rem 0.65rem;
		width: 100%;
		box-sizing: border-box;
		min-height: 44px;
	}
	.typed:focus,
	.paper:focus {
		box-shadow: 4px 4px 0 var(--s-accent);
	}
	.paper {
		--lh: 1.75rem;
		font-family: var(--serif);
		font-size: 1.05rem;
		line-height: var(--lh);
		padding: 0.25rem 0.75rem 0.25rem 2.2rem;
		min-height: calc(var(--lh) * 7 + 0.5rem);
		resize: vertical;
		/* ruled paper with a margin line; lines scroll with the text */
		background:
			linear-gradient(90deg, transparent 1.6rem, color-mix(in srgb, var(--s-accent) 55%, transparent) 1.6rem 1.7rem, transparent 1.7rem),
			repeating-linear-gradient(transparent 0 calc(var(--lh) - 1px), color-mix(in srgb, #3a6ea5 30%, transparent) calc(var(--lh) - 1px) var(--lh)) 0 0.25rem,
			#fffdf8;
		background-attachment: local;
	}

	/* E · live card preview, as the receiver sees it */
	.card {
		background: #f6efe2;
		color: #14110f;
		border: 2px solid var(--s-ink);
		box-shadow: 4px 4px 0 var(--accent);
		padding: 0.8rem 0.9rem 0.9rem;
		display: grid;
		gap: 0.35rem;
		max-width: 26rem;
	}
	.card header {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-family: var(--mono);
		font-size: 0.62rem;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		border-bottom: 1.5px dashed color-mix(in srgb, #14110f 40%, transparent);
		padding-bottom: 0.35rem;
	}
	.card .g {
		flex: 1;
		color: var(--accent);
	}
	.card header b {
		color: var(--accent);
		font-size: 0.9rem;
	}
	.card p {
		margin: 0;
		font-family: var(--serif);
		overflow-wrap: anywhere;
	}
	.dear {
		font-style: italic;
		font-size: 1.05rem;
	}
	.body {
		font-size: 0.92rem;
		line-height: 1.5;
		white-space: pre-line;
	}
	.body.empty {
		opacity: 0.45;
		font-style: italic;
	}
	.sign {
		font-style: italic;
		text-align: right;
	}

	@media (max-width: 420px) {
		.stamps {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.addr input {
			font-size: 1.05rem;
		}
	}
	/* iOS zooms into inputs under 16px: keep them at 16px on touch devices. */
	@media (pointer: coarse) {
		.typed,
		.addr input,
		.paper {
			font-size: max(16px, 1rem);
		}
	}
</style>
