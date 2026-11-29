<script lang="ts">
	import { onDestroy } from 'svelte';
	import type { Gift } from '../lib/types';
	import { extFor, recordGiftVideo, totalDuration, videoSupport, type RecordHandle } from '../lib/videoExport';

	let { gift }: { gift: Gift } = $props();

	let format = $state<'vertical' | 'square'>('vertical');
	let busy = $state(false);
	let progress = $state(0);
	let file = $state<File | null>(null);
	let url = $state('');
	let msg = $state('');
	let note = $state('');
	let rec: RecordHandle | null = null;
	const secs = $derived(Math.round(totalDuration(!!gift.letter.message?.trim())));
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
			rec = recordGiftVideo(gift, { format, light, mime: sup.mime, onprogress: (u) => (progress = u) });
			note = rec.songNote;
			const blob = await rec.done;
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
		<span class="k">◉ save as video</span>
		<div class="fmt" role="radiogroup" aria-label="Video shape">
			<button type="button" role="radio" aria-checked={format === 'vertical'} class:on={format === 'vertical'} disabled={busy} onclick={() => (format = 'vertical')}>▯ 9:16</button>
			<button type="button" role="radio" aria-checked={format === 'square'} class:on={format === 'square'} disabled={busy} onclick={() => (format = 'square')}>□ 1:1</button>
		</div>
	</div>
	{#if busy}
		<p class="prog" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} aria-label="Recording the video">
			<span aria-hidden="true">[{bar}]</span> {Math.round(progress * 100)}% · recording {secs}s
		</p>
		<button type="button" class="b ghost" onclick={cancel}>✕ Cancel</button>
	{:else if file}
		<div class="row">
			{#if canShareFile}<button type="button" class="b" onclick={share}>↗ Share video</button>{/if}
			<a class="b" class:ghost={canShareFile} href={url} download={file.name}>↓ Download {file.name.split('.').pop()?.toUpperCase()}</a>
			<button type="button" class="b ghost" onclick={make}>↻ Again</button>
		</div>
	{:else}
		<button type="button" class="b" onclick={make}>◉ Make a {secs}s video</button>
	{/if}
	{#if note}<p class="note">{note}</p>{/if}
	{#if msg}<p class="note err" role="status">{msg}</p>{/if}
</div>

<style>
	.vid {
		margin: 1.2rem auto 0;
		max-width: 30rem;
		border: 2px solid #f1e9dc;
		box-shadow: 4px 4px 0 #ff5b2e;
		padding: 0.7rem;
		display: grid;
		gap: 0.55rem;
		text-align: left;
		background: rgba(20, 17, 15, 0.6);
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
		color: #d7ff3d;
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
	.fmt {
		display: flex;
		border: 2px solid #f1e9dc;
	}
	.fmt button {
		font-family: var(--mono);
		font-size: 0.7rem;
		background: transparent;
		color: #f1e9dc;
		border: 0;
		min-height: 44px;
		min-width: 64px;
		padding: 0 0.6rem;
		cursor: pointer;
	}
	.fmt button.on {
		background: #f1e9dc;
		color: #14110f;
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
		border: 2px solid #14110f;
		background: #ff5b2e;
		color: #14110f;
		text-decoration: none;
		cursor: pointer;
		box-shadow: 3px 3px 0 #d7ff3d;
	}
	.b.ghost {
		background: transparent;
		color: #f1e9dc;
		border-color: #f1e9dc;
		box-shadow: none;
	}
	.b:focus-visible,
	.fmt button:focus-visible {
		outline: 2px solid #d7ff3d;
		outline-offset: 2px;
	}
</style>
