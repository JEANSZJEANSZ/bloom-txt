<script lang="ts">
	import { onDestroy } from 'svelte';
	import { TUNES, TUNE_IDS, playSong, unlockAudio, type Music, type SongHandle, type TuneId } from '../lib/music';

	let { music = $bindable() }: { music: Music } = $props();

	let previewing = $state<TuneId | null>(null);
	let err = $state('');
	let handle: SongHandle | null = null;
	let raf = 0;
	const lv = new Float32Array(8);
	let bars = $state('▁▁▁▁▁▁▁▁');
	const BLOCKS = ' ▁▂▃▄▅▆▇█';

	function chooseNone() {
		stopPreview();
		music = { kind: 'none' };
	}

	function chooseTune(id: TuneId) {
		music = { kind: 'tune', id };
	}

	function tick() {
		raf = requestAnimationFrame(tick);
		if (!handle) return;
		handle.levels(lv);
		let s = '';
		for (const v of lv) s += BLOCKS[Math.max(1, Math.min(8, Math.round(v * 8)))];
		bars = s;
	}

	function preview(id: TuneId) {
		if (previewing === id) {
			stopPreview();
			return;
		}
		stopPreview();
		err = '';
		if (!unlockAudio()) {
			err = 'This browser cannot play audio.';
			return;
		}
		chooseTune(id);
		previewing = id;
		const h = playSong(id, { fadeIn: 0.4 });
		handle = h;
		h.ready.then((ok) => {
			if (!ok && handle === h) {
				err = 'The song could not load. Check your connection.';
				stopPreview();
			}
		});
		if (!raf) raf = requestAnimationFrame(tick);
	}

	function stopPreview() {
		handle?.stop(0.25);
		handle = null;
		previewing = null;
		if (raf) cancelAnimationFrame(raf);
		raf = 0;
		bars = '▁▁▁▁▁▁▁▁';
	}

	onDestroy(stopPreview);
</script>

<section class="music" aria-labelledby="music-title">
	<div class="head">
		<h2 id="music-title">A song for the bloom</h2>
		<p>It starts when they break the seal and plays softly through the letter. Every song is an original, hosted with the gift.</p>
	</div>

	<div class="choices" role="radiogroup" aria-labelledby="music-title">
		<div class="row" class:on={music.kind === 'none'}>
			<button type="button" class="pick" role="radio" aria-checked={music.kind === 'none'} onclick={chooseNone}>
				<i aria-hidden="true">·</i>
				<span class="title">Silence</span>
				<span class="blurb">A quiet letter.</span>
			</button>
		</div>
		{#each TUNE_IDS as id (id)}
			{@const on = music.kind === 'tune' && music.id === id}
			<div class="row" class:on>
				<button type="button" class="pick" role="radio" aria-checked={on} onclick={() => chooseTune(id)}>
					<i aria-hidden="true">{TUNES[id].glyph}</i>
					<span class="title">{TUNES[id].name}</span>
					<span class="blurb">{TUNES[id].blurb}</span>
				</button>
				<button
					type="button"
					class="play"
					aria-label={previewing === id ? `Stop ${TUNES[id].name}` : `Listen to ${TUNES[id].name}`}
					aria-pressed={previewing === id}
					onclick={() => preview(id)}
				>
					{#if previewing === id}<span class="bars" aria-hidden="true">{bars}</span>■{:else}▶{/if}
				</button>
			</div>
		{/each}
	</div>
	{#if err}<p class="err" role="status">{err}</p>{/if}
</section>

<style>
	.music {
		padding: 0;
	}
	.head h2 {
		margin: 0;
		font-size: 0.95rem;
	}
	.head p {
		margin: 0.15rem 0 0.7rem;
		font-size: 0.86rem;
		opacity: 0.75;
	}
	.choices {
		display: grid;
		gap: 0.35rem;
	}
	.row {
		display: flex;
		align-items: stretch;
		border: 2px solid #14110f;
		background: #f1e9dc;
		color: #14110f;
		transition:
			transform 0.12s ease,
			box-shadow 0.12s ease;
	}
	.row.on {
		background: #fff8ec;
		box-shadow: 4px 4px 0 #ff5b2e;
		transform: translate(-2px, -2px);
	}
	.pick {
		flex: 1;
		min-width: 0;
		display: grid;
		grid-template-columns: 1.6rem 1fr;
		column-gap: 0.4rem;
		align-items: center;
		text-align: left;
		border: 0;
		background: transparent;
		color: inherit;
		font: inherit;
		padding: 0.45rem 0.55rem;
		cursor: pointer;
	}
	.pick i {
		grid-row: span 2;
		font-style: normal;
		font-family: var(--mono);
		font-size: 1.1rem;
		text-align: center;
		color: #ff5b2e;
	}
	.title {
		font-family: var(--mono);
		font-size: 0.78rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.08em;
	}
	.blurb {
		font-size: 0.78rem;
		opacity: 0.7;
	}
	.play {
		flex: none;
		min-width: 2.6rem;
		border: 0;
		border-left: 2px solid #14110f;
		background: #14110f;
		color: #d7ff3d;
		font-family: var(--mono);
		font-size: 0.8rem;
		cursor: pointer;
		padding: 0 0.6rem;
		display: flex;
		align-items: center;
		gap: 0.4rem;
	}
	.play[aria-pressed='true'] {
		background: #ff5b2e;
		color: #14110f;
	}
	.bars {
		letter-spacing: -0.05em;
	}
	.pick:focus-visible,
	.play:focus-visible {
		outline: 3px solid #ff5b2e;
		outline-offset: -3px;
	}
	.err {
		margin: 0.4rem 0 0;
		font-size: 0.82rem;
		color: #a43333;
	}
</style>
