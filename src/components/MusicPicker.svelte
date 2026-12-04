<script lang="ts">
	import Icon from './Icon.svelte';
	import { onDestroy } from 'svelte';
	import {
		TUNES,
		TUNE_IDS,
		YT_DEFAULT_CLIP,
		YT_MAX_CLIP,
		cleanClip,
		clipError,
		formatTime,
		parseTime,
		parseYouTubeUrl,
		playSong,
		songMeta,
		unlockAudio,
		type Music,
		type SongHandle,
		type TuneId,
	} from '../lib/music';
	import { mountYouTubeClip, type YtClipHandle } from '../lib/ytPlayer';

	let { music = $bindable() }: { music: Music } = $props();

	let previewing = $state<TuneId | null>(null);
	let err = $state('');
	let handle: SongHandle | null = null;
	let raf = 0;
	const lv = new Float32Array(8);
	let bars = $state('▁▁▁▁▁▁▁▁');
	const BLOCKS = ' ▁▂▃▄▅▆▇█';

	/* ---------------------------------------------------- your song (YouTube) */
	const initYt = music.kind === 'youtube' ? music : null;
	let ytUrl = $state(initYt ? `https://youtu.be/${initYt.id}` : '');
	let ytStart = $state(initYt ? formatTime(initYt.start) : '0:00');
	let ytEnd = $state(initYt ? formatTime(initYt.end) : formatTime(YT_DEFAULT_CLIP));
	let ytOpen = $state(!!initYt);
	let ytPrev = $state(false);
	let ytMeta = $state<{ title: string; artist: string } | null>(null);
	let ytPlaying = $state(false);
	let ytBox: HTMLDivElement | undefined = $state();
	let ytH: YtClipHandle | null = null;
	let ytNote = $state('');
	const parsed = $derived(parseYouTubeUrl(ytUrl));
	const sSec = $derived(parseTime(ytStart));
	const eSec = $derived(parseTime(ytEnd));
	const ytErr = $derived(!ytUrl.trim() ? '' : !parsed ? 'That doesn’t look like a YouTube link.' : clipError(sSec, eSec));
	let lastId = initYt?.id ?? '';

	// A new link: take its ?t= as the start and default to a 90 s clip.
	$effect(() => {
		const p = parsed;
		if (!p || p.id === lastId) return;
		lastId = p.id;
		const st = p.start ?? 0;
		ytStart = formatTime(st);
		ytEnd = formatTime(st + YT_DEFAULT_CLIP);
	});
	// Valid input → it becomes the gift's music.
	$effect(() => {
		if (!ytOpen || !parsed || ytErr || sSec == null || eSec == null) return;
		const c = cleanClip(sSec, eSec);
		const cur = music;
		if (cur.kind === 'youtube' && cur.id === parsed.id && cur.start === c.start && cur.end === c.end) return;
		music = { kind: 'youtube', id: parsed.id, ...c };
	});

	function openYt() {
		stopPreview();
		ytOpen = true;
	}
	function previewYt() {
		if (ytPrev) {
			stopYt();
			return;
		}
		if (!parsed || ytErr || sSec == null || eSec == null || !ytBox) return;
		stopPreview();
		ytPrev = true;
		ytNote = '';
		const c = cleanClip(sSec, eSec);
		const h = mountYouTubeClip(ytBox, parsed.id, c.start, c.end);
		ytH = h;
		h.onmeta = (m) => (ytMeta = songMeta(m.title, m.author));
		h.onstate = (p) => (ytPlaying = p);
		h.onerror = (code) => {
			ytNote = code === 101 || code === 150 || code === 153 ? 'The owner blocks embedding — the gift will play Soft piano instead.' : 'This video can’t play — the gift will fall back to Soft piano.';
		};
		h.play();
	}
	function stopYt() {
		ytH?.stop();
		ytH = null;
		ytPrev = false;
		ytPlaying = false;
		ytBox?.replaceChildren();
	}
	function nudge(which: 's' | 'e', d: number) {
		const v = (which === 's' ? sSec : eSec) ?? 0;
		const n = formatTime(Math.max(0, v + d));
		if (which === 's') ytStart = n;
		else ytEnd = n;
	}

	function chooseNone() {
		ytOpen = false;
		stopYt();
		stopPreview();
		music = { kind: 'none' };
	}

	function chooseTune(id: TuneId) {
		ytOpen = false;
		stopYt();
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

	onDestroy(() => {
		stopPreview();
		stopYt();
	});
</script>

<section class="music" aria-labelledby="music-title">
	<div class="head">
		<h2 id="music-title">A song for the bloom</h2>
		<p>It starts when they break the seal and plays softly through the letter. Pick an original song, or loop a part of one from YouTube.</p>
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
					<i aria-hidden="true">{#if TUNES[id].icon}<Icon name={TUNES[id].icon} size={16} />{:else}{TUNES[id].glyph}{/if}</i>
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
					{#if previewing === id}<span class="bars" aria-hidden="true">{bars}</span><Icon name="stop" size={14} />{:else}<Icon name="play" size={14} />{/if}
				</button>
			</div>
		{/each}
		<div class="row yt-row" class:on={music.kind === 'youtube' && ytOpen}>
			<button type="button" class="pick" role="radio" aria-checked={music.kind === 'youtube' && ytOpen} onclick={openYt}>
				<i aria-hidden="true"><Icon name="play" size={16} /></i>
				<span class="title">Your song</span>
				<span class="blurb">Paste a YouTube link, loop the best part.</span>
			</button>
		</div>
	</div>
	{#if ytOpen}
		<div class="ytbox">
			<label class="f">
				<span>youtube link</span>
				<input type="url" inputmode="url" autocomplete="off" placeholder="https://youtu.be/… (watch, shorts, music, ?t= ok)" bind:value={ytUrl} />
			</label>
			<div class="times">
				<label class="f">
					<span>start</span>
					<span class="tf">
						<button type="button" onclick={() => nudge('s', -5)} aria-label="Start 5 seconds earlier"><Icon name="minus" size={14} /></button>
						<input type="text" inputmode="numeric" placeholder="0:45" bind:value={ytStart} aria-invalid={sSec == null} />
						<button type="button" onclick={() => nudge('s', 5)} aria-label="Start 5 seconds later"><Icon name="plus" size={14} /></button>
					</span>
				</label>
				<label class="f">
					<span>end</span>
					<span class="tf">
						<button type="button" onclick={() => nudge('e', -5)} aria-label="End 5 seconds earlier"><Icon name="minus" size={14} /></button>
						<input type="text" inputmode="numeric" placeholder="1:30" bind:value={ytEnd} aria-invalid={eSec == null} />
						<button type="button" onclick={() => nudge('e', 5)} aria-label="End 5 seconds later"><Icon name="plus" size={14} /></button>
					</span>
				</label>
			</div>
			<p class="fine">
				{#if ytErr}<b>{ytErr}</b>{:else if parsed && sSec != null && eSec != null}loops {formatTime(sSec)} → {formatTime(eSec)} · {eSec - sSec}s (max {YT_MAX_CLIP / 60} min){:else}mm:ss · up to {YT_MAX_CLIP / 60} minutes{/if}
			</p>
			<button type="button" class="ytplay" onclick={previewYt} disabled={!parsed || !!ytErr} aria-pressed={ytPrev}>
				<Icon name={ytPrev ? 'stop' : 'play'} size={13} /> {ytPrev ? 'Stop preview' : 'Preview the clip'}
			</button>
			{#if ytPrev && !ytNote}
				<p class="ytnow" role="status">
					<span class="ic" aria-hidden="true">{#if ytPlaying}<Icon name="note" size={14} />{:else}…{/if}</span>
					<span class="w"><b>{ytMeta?.title || 'loading the song…'}</b>{#if ytMeta?.artist}<i>{ytMeta.artist}</i>{/if}</span>
				</p>
			{/if}
			<div bind:this={ytBox}></div>
			{#if ytNote}<p class="err" role="status">{ytNote}</p>{/if}
			<p class="fine">Plays inside the gift’s music box (the YouTube player stays hidden). If the video can’t be embedded, they hear Soft piano.</p>
		</div>
	{/if}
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
	.ytbox {
		margin-top: 0.6rem;
		border: 2px solid #14110f;
		background: #fff8ec;
		color: #14110f;
		box-shadow: 4px 4px 0 #ff5b2e;
		padding: 0.6rem;
		display: grid;
		gap: 0.5rem;
	}
	.f {
		display: grid;
		gap: 0.25rem;
		min-width: 0;
	}
	.f > span:first-child,
	.fine {
		font-family: var(--mono);
		font-size: 0.66rem;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		margin: 0;
	}
	.fine {
		opacity: 0.75;
	}
	.fine b {
		color: #a43333;
		opacity: 1;
	}
	.ytbox input {
		font-family: var(--mono);
		font-size: max(16px, 0.9rem);
		border: 2px solid #14110f;
		border-radius: 0;
		background: #fff;
		color: #14110f;
		padding: 0.45rem 0.5rem;
		min-height: 44px;
		box-sizing: border-box;
		width: 100%;
		min-width: 0;
	}
	.ytbox input[aria-invalid='true'] {
		border-color: #a43333;
	}
	.times {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.5rem;
	}
	.tf {
		display: grid;
		grid-template-columns: 44px 1fr 44px;
	}
	.tf input {
		text-align: center;
		border-left: 0;
		border-right: 0;
	}
	.tf button,
	.ytplay {
		min-height: 44px;
		border: 2px solid #14110f;
		background: #14110f;
		color: #d7ff3d;
		font-family: var(--mono);
		font-size: 0.9rem;
		cursor: pointer;
		border-radius: 0;
	}
	.ytplay {
		font-size: 0.72rem;
		letter-spacing: 0.1em;
		text-transform: uppercase;
	}
	.ytplay:disabled {
		opacity: 0.45;
		cursor: default;
	}
	.ytplay[aria-pressed='true'] {
		background: #ff5b2e;
		color: #14110f;
	}
	/* YouTube needs at least a 200×200 viewport. */
	.ytnow {
		margin: 0;
		display: flex;
		align-items: center;
		gap: 0.55rem;
		padding: 0.4rem 0.5rem;
		border: 2px solid #14110f;
		background: #fffaf0;
		color: #14110f;
		box-shadow: 3px 3px 0 #ff5b2e;
		min-width: 0;
	}
	.ytnow .ic {
		flex: none;
		width: 1.8rem;
		height: 1.8rem;
		display: grid;
		place-items: center;
		background: #14110f;
		color: #d7ff3d;
	}
	.ytnow .w {
		display: grid;
		min-width: 0;
	}
	.ytnow b,
	.ytnow i {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.ytnow b {
		font-size: 0.8rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.ytnow i {
		font-style: normal;
		font-size: 0.66rem;
		opacity: 0.7;
		letter-spacing: 0.1em;
	}
	@media (max-width: 380px) {
		.times {
			grid-template-columns: 1fr;
		}
	}
	.err {
		margin: 0.4rem 0 0;
		font-size: 0.82rem;
		color: #a43333;
	}
</style>
