<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { formatTime } from '../lib/music';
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
	}: {
		id: string;
		start: number;
		end: number;
		handle?: YtClipHandle | null;
		muted?: boolean;
		failed?: boolean;
		/** Shown once the seal is broken (kept mounted and loading before). */
		live?: boolean;
		ontoggle?: () => void;
		onerror?: (code: number) => void;
	} = $props();

	let host: HTMLDivElement | undefined = $state();
	let vol = $state(80);
	let playing = $state(false);
	let title = $state('');
	let wave = $state('▁'.repeat(12));
	const lv = new Float32Array(12);
	const BARS = ' ▁▂▃▄▅▆▇█';
	let raf = 0;
	let last = 0;

	function tick(ts: number) {
		raf = requestAnimationFrame(tick);
		if (ts - last < 50) return;
		last = ts;
		if (!handle || muted || !playing) {
			wave = (muted ? '·' : '▁').repeat(12);
			return;
		}
		handle.levels(lv);
		let s = '';
		for (const v of lv) s += BARS[Math.max(1, Math.min(8, Math.round(v * 8.5)))];
		wave = s;
	}

	onMount(() => {
		if (!host) return;
		const h = mountYouTubeClip(host, id, start, end);
		h.onstate = (p) => {
			playing = p;
			if (p && !title) title = h.title();
		};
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
</script>

<section class="deck" class:live class:failed aria-label="The song">
	<div class="lid">
		<span class="reel" class:spin={playing && !muted} aria-hidden="true">◎</span>
		<span class="lbl">side a · {formatTime(start)}–{formatTime(end)}</span>
		<span class="reel" class:spin={playing && !muted} aria-hidden="true">◎</span>
	</div>
	<div class="screen">
		<div class="yt" bind:this={host}></div>
	</div>
	<div class="ctl">
		<button type="button" class="tog" onclick={() => ontoggle?.()} aria-pressed={!muted} aria-label={muted ? 'Sound on' : 'Sound off'}>
			{muted ? '▶' : '❚❚'}
		</button>
		<span class="wave" aria-hidden="true">{failed ? '×'.repeat(12) : wave}</span>
		<label class="vol">
			<span class="sr">Volume</span>
			<input type="range" min="0" max="100" step="5" bind:value={vol} disabled={failed} />
		</label>
	</div>
	<p class="name">{failed ? 'this video can’t play here · Soft piano instead' : title || 'a song from youtube'}</p>
</section>

<style>
	.deck {
		width: min(100%, 420px);
		margin: 2rem auto 0;
		background: #f1e9dc;
		color: #14110f;
		border: 2px solid #14110f;
		box-shadow: 5px 5px 0 #ff5b2e;
		padding: 0.55rem;
		display: grid;
		gap: 0.45rem;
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
		border: 1.5px dashed #14110f;
		padding: 0.25rem 0.45rem;
	}
	.reel {
		font-size: 1rem;
		color: #ff5b2e;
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
	/* YouTube's minimum player viewport is 200×200: never smaller. */
	.screen {
		border: 2px solid #14110f;
		background: #14110f;
		min-height: 200px;
		aspect-ratio: 16 / 9;
		min-width: 200px;
	}
	.yt,
	.yt :global(iframe) {
		width: 100%;
		height: 100%;
		min-height: 200px;
		display: block;
		border: 0;
	}
	.ctl {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.tog {
		min-width: 44px;
		min-height: 44px;
		border: 2px solid #14110f;
		background: #14110f;
		color: #d7ff3d;
		font: inherit;
		cursor: pointer;
	}
	.wave {
		flex: 1;
		color: #ff5b2e;
		letter-spacing: 0;
		overflow: hidden;
		white-space: nowrap;
	}
	.vol input {
		width: 6.5rem;
		accent-color: #ff5b2e;
		min-height: 44px;
	}
	.name {
		margin: 0;
		font-size: 0.66rem;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		opacity: 0.8;
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
	}
	@media (prefers-reduced-motion: reduce) {
		.reel.spin {
			animation: none;
		}
	}
</style>
