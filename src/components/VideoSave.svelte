<script lang="ts">
	import Icon from './Icon.svelte';
	import { onDestroy } from 'svelte';
	import type { Gift } from '../lib/types';
	import { extFor, loadVideoFonts, recordGiftVideo, videoDuration, videoSupport, type RecordHandle } from '../lib/videoExport';

	let { gift }: { gift: Gift } = $props();

	let busy = $state(false);
	let progress = $state(0);
	let file = $state<File | null>(null);
	let url = $state('');
	let msg = $state('');
	let rec: RecordHandle | null = null;
	const secs = $derived(Math.round(videoDuration(gift)));
	const bar = $derived.by(() => {
		const n = 16;
		const k = Math.round(progress * n);
		return `${'█'.repeat(k)}${'░'.repeat(n - k)}`;
	});
	const canShareFile = $derived(!!file && typeof navigator !== 'undefined' && !!navigator.canShare?.({ files: [file] }));

	function reset() {
		if (url) URL.revokeObjectURL(url);
		url = '';
		file = null;
	}

	async function make() {
		if (busy) return;
		msg = '';
		reset();
		const sup = videoSupport();
		if (!sup.ok) {
			msg = sup.reason;
			return;
		}
		const light = matchMedia('(pointer: coarse)').matches || innerWidth < 900 || (navigator.hardwareConcurrency ?? 8) <= 4;
		busy = true;
		progress = 0;
		try {
			await document.fonts?.ready;
			await loadVideoFonts();
			rec = recordGiftVideo(gift, { light, mime: sup.mime, onprogress: (u) => (progress = u) });
			const blob = await rec.done;
			(window as unknown as { __bloomVideo?: unknown }).__bloomVideo = { ...rec.stats, duration: rec.duration, fps: rec.fps, mime: rec.mime };
			const name = `bloom-${(gift.letter.to || 'bouquet').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'bouquet'}.${extFor(sup.mime)}`;
			file = new File([blob], name, { type: blob.type });
			url = URL.createObjectURL(blob);
		} catch (e) {
			if ((e as Error).message !== 'cancelled') msg = 'The recording didn’t work on this device. The PNG still does.';
		} finally {
			busy = false;
			rec = null;
		}
	}

	function cancel() {
		rec?.cancel();
	}

	async function share() {
		if (!file) return;
		try {
			await navigator.share({ files: [file], title: 'A bouquet for you', text: 'grown in bloom.txt' });
		} catch (e) {
			if ((e as Error).name !== 'AbortError') msg = 'Sharing didn’t open — use Download instead.';
		}
	}

	onDestroy(() => {
		rec?.cancel();
		reset();
	});
</script>

<div class="vid">
	<div class="head">
		<span class="k"><Icon name="record" size={14} /> save as video</span>
	</div>
	{#if busy}
		<p class="prog" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} aria-label="Recording the video">
			<span aria-hidden="true">[{bar}]</span> {Math.round(progress * 100)}% · recording {secs}s
		</p>
		<button type="button" class="b ghost" onclick={cancel}><Icon name="close" size={14} /> Cancel</button>
	{:else if file}
		<div class="row">
			{#if canShareFile}<button type="button" class="b" onclick={share}><Icon name="share" size={14} /> Share video</button>{/if}
			<a class="b" class:ghost={canShareFile} href={url} download={file.name}><Icon name="download" size={14} /> Download {file.name.split('.').pop()?.toUpperCase()}</a>
			<button type="button" class="b ghost" onclick={make}><Icon name="refresh" size={14} /> Again</button>
		</div>
	{:else}
		<button type="button" class="b" onclick={make}><Icon name="record" size={14} /> Make a {secs}s video</button>
	{/if}
	{#if msg}<p class="note err" role="status">{msg}</p>{/if}
</div>

<style>
	.vid {
		margin: 1.2rem auto 0;
		max-width: 30rem;
		border: 2px solid var(--pg-fg, #f1e9dc);
		box-shadow: 4px 4px 0 var(--pg-accent, #ff5b2e);
		padding: 0.7rem;
		display: grid;
		gap: 0.55rem;
		text-align: left;
		background: var(--pg-glass, rgba(20, 17, 15, 0.6));
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.k,
	.prog,
	.note {
		font-family: var(--mono);
		font-size: 0.7rem;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		margin: 0;
	}
	.prog span {
		color: var(--pg-hl, #d7ff3d);
		letter-spacing: 0;
	}
	.note {
		opacity: 0.75;
		text-transform: none;
		letter-spacing: 0.02em;
	}
	.err {
		color: #ffb199;
		opacity: 1;
	}
	.row {
		display: flex;
		gap: 0.45rem;
		flex-wrap: wrap;
	}
	.b {
		font-family: var(--mono);
		font-size: 0.75rem;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		min-height: 44px;
		padding: 0 0.9rem;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border: 2px solid var(--pg-chip-ink, #14110f);
		background: var(--pg-accent, #ff5b2e);
		color: var(--pg-chip-ink, #14110f);
		text-decoration: none;
		cursor: pointer;
		box-shadow: 3px 3px 0 var(--pg-hl, #d7ff3d);
	}
	.b.ghost {
		background: transparent;
		color: var(--pg-fg, #f1e9dc);
		border-color: var(--pg-fg, #f1e9dc);
		box-shadow: none;
	}
	.b:focus-visible {
		outline: 2px solid var(--pg-hl, #d7ff3d);
		outline-offset: 2px;
	}
</style>
