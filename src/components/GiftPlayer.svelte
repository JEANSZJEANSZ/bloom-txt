<script lang="ts">
	import Icon from './Icon.svelte';
	import { onDestroy } from 'svelte';
	import type { SongHandle } from '../lib/music';
	import type { IconName } from '../lib/icons';

	let {
		name,
		icon = 'note',
		song,
		muted = $bindable(false),
		failed = false,
		ontoggle,
	}: {
		name: string;
		icon?: IconName;
		song: SongHandle | null;
		muted?: boolean;
		failed?: boolean;
		ontoggle?: () => void;
	} = $props();

	const BARS = ' ▁▂▃▄▅▆▇█';
	const N = 10;
	const lv = new Float32Array(N);
	let wave = $state('▁'.repeat(N));
	let raf = 0;
	let last = 0;

	function tick(ts: number) {
		raf = requestAnimationFrame(tick);
		if (ts - last < 33) return;
		last = ts;
		if (!song || muted) {
			wave = muted ? '·'.repeat(N) : '▁'.repeat(N);
			return;
		}
		song.levels(lv);
		let s = '';
		for (let i = 0; i < N; i++) s += BARS[Math.max(1, Math.min(8, Math.round(lv[i] * 8.5)))];
		wave = s;
	}

	$effect(() => {
		if (song && !raf) raf = requestAnimationFrame(tick);
	});

	onDestroy(() => cancelAnimationFrame(raf));
</script>

<button
	type="button"
	class="player"
	class:muted
	onclick={() => ontoggle?.()}
	aria-pressed={!muted}
	aria-label={failed ? `${name} could not load` : muted ? `Play ${name}` : `Mute ${name}`}
	title={failed ? 'The song could not load' : muted ? 'Sound on' : 'Sound off'}
>
	<span class="g" aria-hidden="true"><Icon name={icon} size={14} /></span>
	<span class="wave" aria-hidden="true">{failed ? '×'.repeat(N) : wave}</span>
	<span class="name">{name}</span>
	<span class="st" aria-hidden="true"><Icon name={muted ? 'play' : 'pause'} size={12} /></span>
</button>

<style>
	.player {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		font-family: var(--mono);
		font-size: 0.68rem;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--pg-fg, #f1e9dc);
		background: var(--pg-glass, rgba(20, 17, 15, 0.82));
		border: 1.5px solid var(--pg-glass-line, rgba(241, 233, 220, 0.3));
		padding: 0.3rem 0.55rem;
		cursor: pointer;
		backdrop-filter: blur(4px);
	}
	.player:hover {
		border-color: var(--pg-hl, #d7ff3d);
	}
	.player:focus-visible {
		outline: 2px solid var(--pg-hl, #d7ff3d);
		outline-offset: 2px;
	}
	.g {
		color: var(--pg-accent, #ff5b2e);
		font-size: 0.9rem;
	}
	.wave {
		color: var(--pg-hl, #d7ff3d);
		letter-spacing: 0;
		font-size: 0.8rem;
		min-width: 10ch;
	}
	.muted .wave {
		color: var(--pg-fg-faint, rgba(241, 233, 220, 0.4));
	}
	.st {
		color: var(--pg-fg-soft, rgba(241, 233, 220, 0.65));
		font-size: 0.6rem;
	}
	@media (pointer: coarse) {
		.player {
			min-height: 44px;
		}
	}
	@media (max-width: 520px) {
		.name {
			display: none;
		}
	}
</style>
