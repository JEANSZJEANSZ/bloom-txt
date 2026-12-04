<script lang="ts">
	import Icon from './Icon.svelte';
	import { onDestroy, onMount } from 'svelte';
	import { formatTime, songMeta } from '../lib/music';
	import { mountYouTubeClip, type YtClipHandle } from '../lib/ytPlayer';

	let {
		id,
		start,
		end,
		handle = $bindable(null),
		muted = false,
		failed = false,
		live = false,
		ontoggle,
		onerror,
		onmeta,
	}: {
		id: string;
		start: number;
		end: number;
		handle?: YtClipHandle | null;
		muted?: boolean;
		failed?: boolean;
		/** Shown once the seal is broken (kept mounted and loading before). */
		live?: boolean;
		/** Mute / unmute (the page's shared sound switch). */
		ontoggle?: () => void;
		onerror?: (code: number) => void;
		onmeta?: (m: { title: string; artist: string }) => void;
	} = $props();

	// The YouTube player lives here, invisible (ytPlayer.ts styles the host).
	let host: HTMLDivElement | undefined = $state();
	let vol = $state(80);
	let playing = $state(false);
	let paused = $state(false);
	let title = $state('');
	let artist = $state('');
	let pos = $state(0);
	let wave = $state('▁'.repeat(14));
	const lv = new Float32Array(14);
	const BARS = ' ▁▂▃▄▅▆▇█';
	const len = $derived(Math.max(1, end - start));
	const TAPE = 18;
	const tape = $derived.by(() => {
		const k = Math.round((Math.min(pos, len) / len) * TAPE);
		return '■'.repeat(k) + '·'.repeat(TAPE - k);
	});
	let raf = 0;
	let last = 0;

	function tick(ts: number) {
		raf = requestAnimationFrame(tick);
		if (ts - last < 60) return;
		last = ts;
		if (handle && playing) pos = handle.position();
		if (!handle || muted || !playing) {
			wave = (muted ? '·' : '▁').repeat(lv.length);
			return;
		}
		handle.levels(lv);
		let s = '';
		for (const v of lv) s += BARS[Math.max(1, Math.min(8, Math.round(v * 8.5)))];
		wave = s;
	}

	function setMeta(m: { title: string; author: string }) {
		const s = songMeta(m.title, m.author);
		title = s.title;
		artist = s.artist;
		onmeta?.(s);
	}

	function playPause() {
		if (!handle || failed) return;
		if (paused || !playing) {
			paused = false;
			handle.play();
			handle.setMuted(muted);
		} else {
			paused = true;
			handle.pause();
		}
	}

	onMount(() => {
		if (!host) return;
		const h = mountYouTubeClip(host, id, start, end);
		h.onstate = (p) => {
			playing = p;
			if (p) paused = false;
		};
		h.onmeta = setMeta;
		h.onerror = (c) => onerror?.(c);
		handle = h;
		raf = requestAnimationFrame(tick);
	});
	onDestroy(() => {
		cancelAnimationFrame(raf);
		handle?.stop();
	});
	$effect(() => {
		handle?.setVolume(vol);
	});
	const spin = $derived(playing && !muted && !paused);
</script>

<section class="deck" class:live class:failed aria-label="The song">
	<div class="lid">
		<span class="reel" class:spin aria-hidden="true">◎</span>
		<span class="lbl">side a · {formatTime(start)}–{formatTime(end)}</span>
		<span class="reel" class:spin aria-hidden="true">◎</span>
	</div>

	<div class="label">
		<span class="note" aria-hidden="true"><Icon name={failed ? 'close' : 'note'} size={20} /></span>
		<div class="words">
			{#if failed}
				<p class="title">Soft piano</p>
				<p class="artist">this video can’t play here · playing Soft piano instead</p>
			{:else}
				<p class="title" title={title}>{title || (live ? 'tuning in…' : 'a song for you')}</p>
				<p class="artist">{artist || 'from youtube'}</p>
			{/if}
		</div>
	</div>

	{#if !failed}
		<p class="tape" aria-label="{formatTime(Math.floor(pos))} of {formatTime(len)}">
			<span>{formatTime(Math.floor(Math.min(pos, len)))}</span>
			<span class="bar" aria-hidden="true">[{tape}]</span>
			<span>{formatTime(len)}</span>
		</p>
	{/if}

	<div class="ctl">
		<button type="button" class="b" onclick={playPause} disabled={failed || !handle} aria-label={paused || !playing ? 'Play' : 'Pause'}>
			<Icon name={paused || !playing ? 'play' : 'pause'} size={14} />
		</button>
		<button type="button" class="b alt" onclick={() => ontoggle?.()} aria-pressed={muted} aria-label={muted ? 'Sound on' : 'Mute'}>
			<Icon name={muted ? 'sound-off' : 'note'} size={16} />
		</button>
		<span class="wave" aria-hidden="true">{failed ? '·'.repeat(lv.length) : wave}</span>
		<label class="vol">
			<span class="sr">Volume</span>
			<input type="range" min="0" max="100" step="5" bind:value={vol} disabled={failed} />
		</label>
	</div>
	<div class="yt" bind:this={host}></div>
</section>

<style>
	.deck {
		width: min(100%, 420px);
		margin: 2rem auto 0;
		background: var(--pg-chip, #f1e9dc);
		color: var(--pg-chip-ink, #14110f);
		border: 2px solid var(--pg-chip-ink, #14110f);
		box-shadow: 5px 5px 0 var(--pg-accent, #ff5b2e);
		padding: 0.6rem;
		display: grid;
		gap: 0.5rem;
		font-family: var(--mono);
		opacity: 0;
		transition: opacity 0.6s ease;
	}
	.deck.live {
		opacity: 1;
	}
	.lid {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		font-size: 0.64rem;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		border: 1.5px dashed var(--pg-chip-ink, #14110f);
		padding: 0.25rem 0.45rem;
	}
	.reel {
		font-size: 1rem;
		color: var(--pg-accent, #ff5b2e);
		display: inline-block;
	}
	.reel.spin {
		animation: spin 2.4s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	/* The cassette's paper label: ruled lines, title in big caps, artist below. */
	.label {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		padding: 0.55rem 0.65rem;
		border: 2px solid var(--pg-chip-ink, #14110f);
		background:
			repeating-linear-gradient(to bottom, transparent 0 1.15rem, rgba(20, 17, 15, 0.12) 1.15rem calc(1.15rem + 1px)),
			#fffaf0;
		min-width: 0;
	}
	.note {
		flex: none;
		width: 2.2rem;
		height: 2.2rem;
		display: grid;
		place-items: center;
		background: var(--pg-chip-ink, #14110f);
		color: var(--pg-hl, #d7ff3d);
		font-size: 1.1rem;
	}
	.words {
		min-width: 0;
		flex: 1;
	}
	.words p {
		margin: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.title {
		font-size: 0.95rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}
	.artist {
		font-size: 0.68rem;
		letter-spacing: 0.12em;
		text-transform: lowercase;
		opacity: 0.72;
		margin-top: 0.15rem !important;
	}
	.tape {
		margin: 0;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.4rem;
		font-size: 0.66rem;
		letter-spacing: 0.04em;
	}
	.tape .bar {
		flex: 1;
		text-align: center;
		color: var(--pg-accent, #ff5b2e);
		overflow: hidden;
		white-space: nowrap;
	}
	.ctl {
		display: flex;
		align-items: center;
		gap: 0.45rem;
	}
	.b {
		min-width: 44px;
		min-height: 44px;
		border: 2px solid var(--pg-chip-ink, #14110f);
		background: var(--pg-chip-ink, #14110f);
		color: var(--pg-hl, #d7ff3d);
		font: inherit;
		cursor: pointer;
		box-shadow: 2px 2px 0 var(--pg-accent, #ff5b2e);
	}
	.b.alt {
		background: var(--pg-card, #fffaf0);
		color: var(--pg-chip-ink, #14110f);
	}
	.b.alt[aria-pressed='true'] {
		background: var(--pg-accent, #ff5b2e);
	}
	.b:disabled {
		opacity: 0.4;
		cursor: default;
		box-shadow: none;
	}
	.b:active:not(:disabled) {
		transform: translate(1px, 1px);
		box-shadow: 1px 1px 0 var(--pg-accent, #ff5b2e);
	}
	.wave {
		flex: 1;
		min-width: 0;
		color: var(--pg-accent, #ff5b2e);
		letter-spacing: 0;
		overflow: hidden;
		white-space: nowrap;
	}
	.vol input {
		width: 5.5rem;
		accent-color: var(--pg-accent, #ff5b2e);
		min-height: 44px;
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
	}
	@media (max-width: 360px) {
		.vol input {
			width: 4rem;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.reel.spin {
			animation: none;
		}
	}
</style>
