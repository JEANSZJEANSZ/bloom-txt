<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { copyPlainText, downloadPng } from '../lib/export';
	import { DEFAULT_DETAIL, DEFAULT_STYLE, styleOf } from '../lib/look';
	import { DEFAULT_MUSIC, TUNES, YOUTUBE_FALLBACK, playSong, prefetchTune, unlockAudio, type SongHandle } from '../lib/music';
	import type { YtClipHandle } from '../lib/ytPlayer';
	import YtDeck from './YtDeck.svelte';
	import VideoSave from './VideoSave.svelte';
	import { DEFAULT_RIBBON } from '../lib/ribbon';
	import { decodeGift } from '../lib/share';
	import { paintOf, petalOf } from '../lib/palette';
	import { sfx, unlockSfx, type Sfx } from '../lib/sfx';
	import { envelopeArt } from '../lib/envelopeArt';
	import { createFx, type FxHandle, type Target } from '../lib/giftFx';
	import { createField, type FieldHandle } from '../lib/glyphField';
	import { decodeFrame, graphemes } from '../lib/glyphs';
	import GiftStage, { type GiftStageHandle } from './GiftStage.svelte';
	import FloatLetter, { type FloatLetterHandle } from './FloatLetter.svelte';
	import GiftPlayer from './GiftPlayer.svelte';
	import { pageTheme, themeVars } from '../lib/pageTheme';

	let { token }: { token: string } = $props();

	const gift = $derived(decodeGift(token));
	/** Page theme from the backdrop; applied once the seal breaks (classic look before, and for old links). */
	const theme = $derived(pageTheme(gift?.bg));
	const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	const autoOpen = typeof window !== 'undefined' && new URLSearchParams(location.search).has('open');

	/** Growth the bunch is assembled at: stems and leaves, before any bloom opens. */
	const G0 = 0.32;

	type Phase = 'gate' | 'opening' | 'bloom' | 'letter' | 'keep';
	let phase = $state<Phase>(autoOpen ? 'opening' : 'gate');
	const themed = $derived(!!theme && phase !== 'gate');
	// Overscroll / safe areas take the backdrop too.
	$effect(() => {
		if (typeof document === 'undefined') return;
		const b = document.body.style;
		if (themed && theme) b.setProperty('--night', theme.bg);
		else b.removeProperty('--night');
		return () => b.removeProperty('--night');
	});
	let gateGone = $state(autoOpen);
	/** The gate stays mounted while it fades out over the burst. */
	let gateMounted = $state(!autoOpen);
	let stageShown = $state(false);
	let letterShown = $state(false);
	let keepShown = $state(false);
	let barShown = $state(autoOpen);
	let sequencing = $state(false);
	let status = $state('');
	let title = $state('');

	const flowers = $derived(gift?.flowers ?? []);
	const letter = $derived(gift?.letter);
	const music = $derived(gift?.music ?? DEFAULT_MUSIC);
	const yt = $derived(music.kind === 'youtube' ? music : null);
	/** The built-in song to play: the chosen one, or Soft piano when a YouTube clip can't play. */
	let ytFailed = $state(false);
	const tuneId = $derived(music.kind === 'tune' ? music.id : yt && ytFailed ? YOUTUBE_FALLBACK : null);
	const hasSong = $derived(!!tuneId || !!yt);
	let ytMeta = $state<{ title: string; artist: string } | null>(null);
	const songName = $derived(tuneId ? TUNES[tuneId].name : ytMeta?.title || 'Your song');
	const songGlyph = $derived(tuneId ? TUNES[tuneId].glyph : '▶');
	let ytHandle = $state<YtClipHandle | null>(null);
	const ribbon = $derived(gift?.ribbon ?? DEFAULT_RIBBON);
	const dress = $derived(gift?.dress);
	const toName = $derived(letter?.to?.trim() ?? '');
	const fromName = $derived(letter?.from?.trim() ?? '');
	const titleFull = $derived(toName ? `For ${toName}` : 'For you');
	const hasMessage = $derived(Boolean(letter && (letter.message || letter.to || letter.from)));

	let fieldCanvas: HTMLCanvasElement | undefined = $state();
	let fxCanvas: HTMLCanvasElement | undefined = $state();
	let envBox: HTMLButtonElement | undefined = $state();
	let letterSec: HTMLElement | undefined = $state();
	let keepSec: HTMLElement | undefined = $state();
	let stageSec: HTMLElement | undefined = $state();
	let topBar: HTMLElement | undefined = $state();
	let stage = $state<GiftStageHandle | undefined>(undefined);
	let paper = $state<FloatLetterHandle | undefined>(undefined);
	let fx: FxHandle | null = null;
	let field: FieldHandle | null = null;

	let song = $state<SongHandle | null>(null);
	let muted = $state(false);
	let songFailed = $state(false);
	const lv = new Float32Array(6);
	let lvAt = -1;
	let lvVal = 0;
	function level(): number {
		if (!song || muted) return 0;
		const t = performance.now();
		if (t - lvAt > 14) {
			lvAt = t;
			song.levels(lv);
			lvVal = (lv[0] * 0.5 + lv[1] * 0.3 + lv[2] * 0.2) * 0.9;
		}
		return lvVal;
	}

	let envSize = $state({ w: 0, h: 0 });
	let bloomSources: Target[] = [];

	/* ----------------------------------------------------------- timing */
	let fast = false;
	const sleepers = new Set<() => void>();
	function sleep(ms: number): Promise<void> {
		if (fast || reduced) return Promise.resolve();
		return new Promise((res) => {
			const done = () => {
				sleepers.delete(done);
				clearTimeout(id);
				res();
			};
			const id = setTimeout(done, ms);
			sleepers.add(done);
		});
	}

	let titleRaf = 0;
	function decodeTitle(ms = 1100) {
		cancelAnimationFrame(titleRaf);
		const g = graphemes(titleFull);
		if (reduced || fast) {
			title = titleFull;
			return;
		}
		const t0 = performance.now();
		const step = () => {
			const t = Math.min(1, (performance.now() - t0) / ms);
			title = decodeFrame(g, t, (t * 24) | 0);
			if (t < 1) titleRaf = requestAnimationFrame(step);
		};
		step();
	}

	/* ------------------------------------------------------------ music */
	/** Little sounds follow the song's mute (without touching the studio's saved mute). */
	function ping(kind: Sfx, pitch = 1) {
		if (!muted) sfx(kind, pitch);
	}
	/**
	 * Letter landing blips: a quiet 8-bit pitter-patter. Throttled so hundreds
	 * of landing characters stay gentle, with a soft pentatonic random walk.
	 */
	let lastBlip = 0;
	let blipStep = 0.4;
	function landBlip(_i: number, ch: string) {
		if (muted || fast || reduced || ch.trim() === '') return;
		const t = performance.now();
		if (t - lastBlip < 85) return;
		if (t - lastBlip < 160 && Math.random() < 0.45) return;
		lastBlip = t;
		blipStep = Math.max(0, Math.min(0.99, blipStep + (Math.random() - 0.5) * 0.36));
		sfx('blip', blipStep);
	}
	let musicStarted = false;
	function startMusic() {
		musicStarted = true;
		if (yt && !ytFailed) {
			if (song || !ytHandle) return;
			unlockAudio();
			const h = ytHandle;
			// Inside the tap: iOS allows sound only from a gesture.
			h.play();
			h.setMuted(muted);
			song = h;
			h.loaded.then((ok) => {
				if (!ok) ytFallback();
			});
			return;
		}
		if (!tuneId || song) return;
		unlockAudio();
		const s = playSong(tuneId, { fadeIn: 2.4, volume: 0.75 });
		song = s;
		s.setMuted(muted);
		s.ready.then((ok) => {
			if (!ok) songFailed = true;
		});
	}
	/** The video is gone or refuses embedding: play Soft piano and say so quietly. */
	function ytFallback() {
		if (ytFailed) return;
		ytFailed = true;
		if (song && song === ytHandle) song = null;
		ytHandle?.stop(0);
		prefetchTune(YOUTUBE_FALLBACK).catch(() => (songFailed = true));
		if (musicStarted) startMusic();
	}
	function ytError(code: number) {
		if (code === 2 || code === 5 || code === 100 || code === 101 || code === 150 || code === 153 || code === -1) ytFallback();
	}
	function toggleMute() {
		if (!song) {
			muted = false;
			startMusic();
			return;
		}
		muted = !muted;
		song.setMuted(muted);
	}

	/* --------------------------------------------------------- sequence */
	function stageCenter() {
		const r = stage?.rect();
		if (!r) return { x: innerWidth / 2, y: innerHeight / 2 };
		return { x: r.left + r.width / 2, y: r.top + r.height * 0.45 };
	}

	function bouquetSource() {
		const r = stage?.rect();
		if (!r || !bloomSources.length) return { x: innerWidth * Math.random(), y: -20, color: '#ff5b2e' };
		const t = bloomSources[(Math.random() * bloomSources.length) | 0];
		return { x: r.left + t.x, y: r.top + t.y, color: t.color };
	}

	function petalColors(): string[] {
		const out = new Set<string>();
		for (const f of flowers) {
			const p = petalOf(paintOf(f));
			if (p) out.add(p.bright);
		}
		return [...out, '#ff5b2e', '#d7ff3d', '#f1e9dc'];
	}

	/**
	 * Bring a chapter into view: centred in the space under the top bar, or
	 * top-aligned when it is taller than that. Smooth unless reduced motion.
	 * Resolves once the scroll should have landed.
	 */
	async function centerOn(el: HTMLElement | undefined, settle = 650, onlyIfHidden = false) {
		if (!el || typeof window === 'undefined') return;
		const r = el.getBoundingClientRect();
		const bar = topBar?.getBoundingClientRect().height ?? 0;
		const vh = window.visualViewport?.height ?? innerHeight;
		const avail = vh - bar;
		const pad = 10;
		const want = r.height + pad * 2 <= avail ? bar + (avail - r.height) / 2 : bar + pad;
		const dy = r.top - want;
		if (Math.abs(dy) < 6) return;
		if (onlyIfHidden && r.top >= bar && r.bottom <= vh) return;
		const instant = reduced || fast;
		window.scrollTo({ top: Math.max(0, scrollY + dy), behavior: instant ? 'auto' : 'smooth' });
		if (!instant) await sleep(settle);
	}

	async function assembleBouquet(from: 'swirl' | 'field') {
		if (!stage || !fx) return;
		stage.hold(true);
		stage.setYaw(0.35);
		stage.setGrowth(G0);
		await tick();
		// The bloom happens in the bouquet panel: make sure it is on screen.
		await centerOn(stageSec, 450);
		fx.setAnchor('stage', () => stage?.rect() ?? null);
		if (!fast && !reduced && flowers.length) {
			fx.setAttractor(stageCenter);
			await sleep(from === 'swirl' ? 600 : 200);
			const snap = stage.snapshot(G0);
			if (snap && snap.targets.length && !fast) {
				const coarse = matchMedia('(pointer: coarse)').matches;
				await fx.assemble(snap.targets, {
					anchor: 'stage',
					size: snap.size,
					spread: 1.25,
					flight: 1.1,
					maxParticles: coarse ? 1100 : 2400,
					from,
				});
			}
			fx.setAttractor(null);
		}
		stageShown = true;
		await sleep(260);
		fx.fadeAll(420);
		stage.hold(false);
	}

	async function bloomOpen() {
		if (!stage) return;
		phase = 'bloom';
		await centerOn(stageSec, 350);
		await stage.grow(1, fast ? 0 : 3.6);
		const snap = stage.snapshot(1);
		bloomSources = (snap?.targets ?? []).filter((t) => !/[|/\\]/.test(t.ch));
		if (!fast) {
			stage.kick(0.07);
			ping('chime');
		}
	}

	async function letterArrive() {
		if (!hasMessage) return;
		phase = 'letter';
		letterShown = true;
		field?.setIntensity(0.32);
		await tick();
		await sleep(80);
		await centerOn(letterSec, 700, innerWidth >= 1000);
		const dearP = paper?.revealDear();
		if (fast || reduced) paper?.showAll();
		await sleep(400);
		const m = paper?.measure();
		if (m && m.chars.length && fx && !reduced) {
			fx.setAnchor('letter', () => paper?.anchor() ?? null);
			await fx.letter(m.chars, { anchor: 'letter', font: m.font, color: m.color, sources: bouquetSource, instant: fast || reduced, onland: landBlip });
			// Final lock: whatever moved during the flight, every glyph ends on its spot.
			relayoutLetter();
		}
		await dearP;
		if (fast || reduced) paper?.showAll();
		else await paper?.revealSign();
	}

	async function finale() {
		phase = 'keep';
		keepShown = true;
		field?.setIntensity(0.6);
		if (!fast && !reduced) {
			fx?.rain(petalColors(), innerWidth < 700 ? 40 : 80, 4.5, true);
			ping('chime', 1.5);
		}
	}

	async function run(from: 'swirl' | 'field') {
		sequencing = true;
		try {
			barShown = true;
			decodeTitle();
			await assembleBouquet(from);
			await bloomOpen();
			await sleep(500);
			await letterArrive();
			await sleep(400);
			await finale();
		} finally {
			sequencing = false;
		}
	}

	async function open() {
		if (phase !== 'gate' || !fx) return;
		unlockSfx();
		startMusic();
		phase = 'opening';
		if (reduced) {
			fx.clearEnvelope();
			gateGone = true;
			gateMounted = false;
			fast = true;
			await run('field');
			return;
		}
		ping('thud');
		field?.setIntensity(1);
		await fx.crack();
		fx.burst();
		ping('whoosh');
		gateGone = true;
		setTimeout(() => (gateMounted = false), 800);
		field?.setIntensity(0.55);
		await run('swirl');
	}

	/** Tap / space during the show: jump to the end of the sequence. */
	function skip() {
		if (phase === 'gate') {
			void open();
			return;
		}
		if (!sequencing) return;
		fast = true;
		fx?.finish();
		fx?.fadeAll(250);
		stage?.setGrowth(1);
		paper?.showAll();
		title = titleFull;
		for (const s of [...sleepers]) s();
	}

	async function replay() {
		if (sequencing || !stage || !fx) return;
		fast = false;
		sequencing = true;
		const back = phase;
		try {
			startMusic();
			const snap = stage.snapshot();
			fx.setAnchor('stage', () => stage?.rect() ?? null);
			if (snap && !reduced) {
				fx.fromCells(snap.targets, { anchor: 'stage', size: snap.size, max: 1600 });
				stageShown = false;
				const c = stageCenter();
				fx.burst({ x: c.x, y: c.y + 120 });
				ping('whoosh');
			}
			stageSec?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
			await assembleBouquet('swirl');
			await bloomOpen();
			const r = paper?.anchor();
			if (r) fx.ripple(r.left + r.width / 2, r.top);
			fx.rain(petalColors(), 50, 3);
		} finally {
			sequencing = false;
			if (phase === 'bloom') phase = back;
		}
	}

	/* ---------------------------------------------------------- actions */
	async function copyText() {
		if (!gift || !stage) return;
		const ok = await copyPlainText(stage.getGrid(), gift.letter.note);
		status = ok ? 'Copied the bouquet as plain text.' : 'Could not copy this time.';
	}
	async function savePng() {
		if (!gift || !stage) return;
		await downloadPng(stage.getGrid(), gift.letter.note, 'bloom.txt.png', { plain: styleOf(gift.style) === 'retro', bg: gift.bg ?? undefined });
		status = 'Saved a PNG of the bouquet.';
	}
	function jump(el: HTMLElement | undefined) {
		el?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
	}

	function onkey(e: KeyboardEvent) {
		const t = e.target as HTMLElement | null;
		if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'BUTTON' || t.tagName === 'A')) return;
		if (e.key === ' ' || e.key === 'Enter') {
			if (phase === 'gate' || sequencing) {
				e.preventDefault();
				skip();
			}
		}
	}

	function onPointerMove(e: PointerEvent) {
		field?.pointer(e.clientX, e.clientY, true);
		fx?.setPointer(e.clientX, e.clientY, true);
		if (phase === 'gate' && envBox) {
			const r = envBox.getBoundingClientRect();
			fx?.hoverSeal(e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom);
		}
	}
	function onPointerLeave() {
		field?.pointer(-9999, -9999, false);
		fx?.setPointer(-9999, -9999, false);
	}
	function onPointerDown(e: PointerEvent) {
		field?.ring(e.clientX, e.clientY);
		if (phase === 'letter' || phase === 'keep') fx?.ripple(e.clientX, e.clientY);
		if (e.pointerType !== 'mouse') {
			// touch: let the glyphs react where the finger is, then relax
			fx?.setPointer(e.clientX, e.clientY, true);
			setTimeout(() => fx?.setPointer(-9999, -9999, false), 600);
		}
	}

	function relayoutLetter() {
		const m = paper?.measure();
		if (m) fx?.relayoutLetter(m.chars);
	}

	function sizeEnvelope() {
		if (!gift || !fx || !envBox) return;
		const vw = innerWidth;
		const narrow = vw < 560;
		const cols = narrow ? 32 : 44;
		const rows = narrow ? 16 : 19;
		const byW = (Math.min(vw - 48, 660) - 12) / (cols + 1);
		const byH = Math.max(120, innerHeight - 330) / (rows + 1) / 1.72;
		const cw = Math.max(5.5, Math.min(14.5, byW, byH));
		const chh = Math.round(cw * 1.72 * 10) / 10;
		envSize = { w: Math.round(cw * (cols + 1)), h: Math.round(chh * (rows + 1)) };
		fx.setAnchor('env', () => envBox?.getBoundingClientRect() ?? null);
		fx.envelope(envelopeArt(toName, fromName, cols, rows), cw, chh);
	}

	onMount(() => {
		if (!gift || !fieldCanvas || !fxCanvas) return;
		field = createField(fieldCanvas, {
			reduced,
			level,
			colors: () => (themed && theme ? { ink: theme.fgFaint, hot: theme.accent, hot2: theme.hl } : null),
		});
		fx = createFx(fxCanvas, { reduced, level });
		// keep floating letters out from under the fixed top bar
		fx.setClipTop(() => (barShown && gateGone ? 46 : 0));
		if (tuneId) prefetchTune(tuneId).catch(() => (songFailed = true));
		if (phase === 'gate') {
			title = reduced ? titleFull : '';
			decodeTitle(1400);
			field.setIntensity(0.85);
			sizeEnvelope();
		} else {
			// ?open=1 (automation / stills): no gate, straight into the bloom
			void run('field');
		}
		const onResize = () => {
			if (phase === 'gate') sizeEnvelope();
		};
		addEventListener('resize', onResize);
		return () => removeEventListener('resize', onResize);
	});

	onDestroy(() => {
		cancelAnimationFrame(titleRaf);
		for (const s of [...sleepers]) s();
		song?.stop(0.3);
		fx?.destroy();
		field?.destroy();
	});

	const chapters = $derived([
		{ n: '01', label: 'seal', on: phase === 'gate' || phase === 'opening', el: undefined },
		{ n: '02', label: 'bloom', on: phase === 'bloom', el: stageSec },
		{ n: '03', label: 'letter', on: phase === 'letter', el: letterSec },
		{ n: '04', label: 'keep', on: phase === 'keep', el: keepSec },
	]);
	const reached = $derived({ gate: 0, opening: 0, bloom: 1, letter: 2, keep: 3 }[phase]);
</script>

<svelte:window onkeydown={onkey} onpointermove={onPointerMove} onpointerdown={onPointerDown} />
<svelte:document onpointerleave={onPointerLeave} />

<div class="page" class:themed data-phase={phase} style={themed && theme ? themeVars(theme) : undefined}>
	<div class="tint" class:on={themed} aria-hidden="true"></div>
	<canvas class="field" bind:this={fieldCanvas} aria-hidden="true"></canvas>

	{#if !gift}
		<section class="wilted">
			<pre aria-hidden="true">{`   .  ·  .
    \\ | /      the stems
   -- ✿ --     came loose
    / | \\
   '  ·  '`}</pre>
			<p class="kick">error · 404 petals</p>
			<h2>This bloom wilted</h2>
			<p>The gift link looks broken or incomplete. Ask them to send it again — or grow a new one.</p>
			<a href="#/" class="cta">✎ Make a bouquet →</a>
		</section>
	{:else}
		<header class="top" class:on={barShown && gateGone} bind:this={topBar}>
			<a class="mark" href="#/" aria-label="Bloom.txt home">BLOOM<span>.TXT</span></a>
			<nav class="chapters" aria-label="Chapters">
				{#each chapters as c, i (c.n)}
					<button type="button" class:on={c.on} disabled={i > reached || !c.el} onclick={() => jump(c.el)}>
						<small>{c.n}</small>{c.label}
					</button>
				{/each}
			</nav>
			{#if hasSong}
				<GiftPlayer name={songName} glyph={songGlyph} {song} {muted} failed={songFailed} ontoggle={toggleMute} />
			{:else}
				<span></span>
			{/if}
		</header>

		<main class="show" class:live={gateGone}>
			<h1 class="title" aria-label={titleFull}>{title || '\u00a0'}</h1>
			<div class="grid" class:has-letter={hasMessage}>
				<section class="stage-sec" class:ghost={!stageShown} bind:this={stageSec} aria-label="The bouquet">
					<GiftStage
						bind:handle={stage}
						{flowers}
						critters={gift.critters}
						renderStyle={gift.style ?? DEFAULT_STYLE}
						detail={gift.detail ?? DEFAULT_DETAIL}
						{ribbon}
						{dress}
						bg={gift.bg ?? ''}
						note={gift.letter.note}
						label={toName ? `bouquet.txt — for ${toName}` : 'bouquet.txt'}
						startGrowth={G0}
						live={gateGone}
						flat={themed}
						onadvance={skip}
					/>
				</section>
				{#if hasMessage}
					<section class="letter-sec" class:shown={letterShown} bind:this={letterSec} aria-label="The letter">
						<FloatLetter letter={gift.letter} floating={!reduced} bind:handle={paper} onrelayout={relayoutLetter} />
					</section>
				{/if}
			</div>

			{#if yt}
				<YtDeck id={yt.id} start={yt.start} end={yt.end} bind:handle={ytHandle} {muted} failed={ytFailed} live={gateGone} ontoggle={toggleMute} onerror={ytError} onmeta={(m) => (ytMeta = m)} />
			{/if}

			<section class="keep" class:shown={keepShown} bind:this={keepSec} aria-label="Keep it">
				<p class="kick"><span>04</span> keep it</p>
				<div class="actions">
					<button type="button" onclick={replay} disabled={sequencing}>↻ Replay the bloom</button>
					<button type="button" onclick={copyText}>⧉ Copy as text</button>
					<button type="button" onclick={savePng}>↓ Save PNG</button>
					<a href="#/" class="cta">✎ Make one back →</a>
				</div>
				{#if status}<p class="status" role="status">{status}</p>{/if}
				<VideoSave {gift} />
				<p class="fine">Grown in Bloom.txt · the whole gift lives in this link</p>
			</section>
		</main>

		{#if sequencing && !reduced}
			<button type="button" class="skip" onclick={skip}>skip ›</button>
		{/if}

		{#if gateMounted}
			<section class="gate" class:opening={phase === 'opening'} aria-label="A sealed letter">
				<div class="gate-top">
					<span>BLOOM<b>.TXT</b></span>
					<span>№ 01 · air mail</span>
				</div>
				<p class="incoming"><i aria-hidden="true"></i> incoming · a letter in flowers</p>
				<h1 class="gate-title" aria-label={titleFull}>{title || '\u00a0'}</h1>
				<button
					type="button"
					class="env"
					bind:this={envBox}
					style:width="{envSize.w}px"
					style:height="{envSize.h}px"
					onclick={open}
					aria-label="Break the seal and open your letter"
				></button>
				<button type="button" class="seal-cta" onclick={open}>✿ Break the seal</button>
				<p class="hint">
					{#if fromName}from <b>{fromName}</b> · {/if}tap the seal{#if !reduced} or press space{/if}
					{#if hasSong}<br /><span class="snd">♪ sound on — a song came with it</span>{/if}
				</p>
			</section>
		{/if}
	{/if}

	<canvas class="fx" bind:this={fxCanvas} aria-hidden="true"></canvas>
</div>

<style>
	.page {
		position: relative;
		min-height: 100svh;
		color: #f1e9dc;
		background:
			radial-gradient(circle at 1px 1px, rgba(241, 233, 220, 0.07) 1px, transparent 1.5px) 0 0 / 22px 22px,
			radial-gradient(120% 80% at 50% 0%, #1d1815 0%, #0e0c0b 60%);
		background-attachment: fixed;
		overflow-x: clip;
		isolation: isolate;
	}
	/* Backdrop-driven page: fades in under the field as the seal breaks. */
	.tint {
		position: fixed;
		inset: 0;
		z-index: 0;
		pointer-events: none;
		opacity: 0;
		transition: opacity 1.4s ease;
		background:
			radial-gradient(circle at 1px 1px, var(--pg-dot, rgba(241, 233, 220, 0.07)) 1px, transparent 1.5px) 0 0 / 22px 22px,
			radial-gradient(120% 80% at 50% 0%, var(--pg-bg-hi, #1d1815) 0%, var(--pg-bg, #0e0c0b) 60%);
	}
	.tint.on {
		opacity: 1;
	}
	.page.themed {
		color: var(--pg-fg);
	}
	.keep .cta {
		background: var(--pg-accent, #ff5b2e);
		color: var(--pg-accent-ink, #14110f);
		border-color: var(--pg-accent-ink, #14110f);
	}
	.field,
	.fx {
		position: fixed;
		inset: 0;
		pointer-events: none;
	}
	.field {
		z-index: 0;
	}
	.fx {
		z-index: 30;
	}

	/* ------------------------------------------------------------- gate */
	.gate {
		position: fixed;
		inset: 0;
		z-index: 20;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		justify-content: safe center;
		gap: 0.9rem;
		padding: 3.2rem 1rem 1.5rem;
		background: radial-gradient(90% 70% at 50% 45%, rgba(29, 24, 21, 0.4), rgba(14, 12, 11, 0.92));
		transition: opacity 0.7s ease;
		overflow-x: hidden;
		overflow-y: auto;
	}
	.gate.opening {
		opacity: 0;
		pointer-events: none;
	}
	.gate-top {
		position: absolute;
		top: 0.9rem;
		left: 1rem;
		right: 1rem;
		display: flex;
		justify-content: space-between;
		font-family: var(--mono);
		font-size: 0.68rem;
		letter-spacing: 0.16em;
		text-transform: uppercase;
		color: rgba(241, 233, 220, 0.6);
	}
	.gate-top b {
		color: #ff5b2e;
		font-weight: 400;
	}
	.incoming {
		margin: 0;
		font-family: var(--mono);
		font-size: 0.72rem;
		letter-spacing: 0.2em;
		text-transform: uppercase;
		color: #d7ff3d;
		display: flex;
		align-items: center;
		gap: 0.55rem;
	}
	.incoming i {
		width: 8px;
		height: 8px;
		background: #ff5b2e;
		border-radius: 50%;
		animation: blink 1.2s steps(2, jump-none) infinite;
	}
	@keyframes blink {
		50% {
			opacity: 0.2;
		}
	}
	.gate-title,
	.title {
		margin: 0;
		font-family: var(--serif);
		font-style: italic;
		font-weight: 500;
		letter-spacing: -0.035em;
		line-height: 0.95;
		text-align: center;
		max-width: 100%;
		overflow-wrap: anywhere;
	}
	.gate-title {
		font-size: clamp(2.4rem, 8vw, 5.2rem);
		color: #f1e9dc;
	}
	.env {
		display: block;
		flex: none;
		max-width: calc(100vw - 2rem);
		background: transparent;
		border: 0;
		padding: 0;
		cursor: pointer;
		margin: 0.4rem 0 0.2rem;
	}
	.env:focus-visible {
		outline: 3px dashed #d7ff3d;
		outline-offset: 8px;
	}
	.seal-cta,
	.cta {
		font-family: var(--mono);
		font-weight: 600;
		font-size: 0.92rem;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		background: #ff5b2e;
		color: #14110f;
		border: 3px solid #14110f;
		box-shadow: 5px 5px 0 #d7ff3d;
		padding: 0.8rem 1.3rem;
		cursor: pointer;
		text-decoration: none;
		display: inline-block;
		transition:
			transform 0.14s ease,
			box-shadow 0.14s ease;
	}
	.seal-cta:hover,
	.cta:hover {
		transform: translate(-2px, -2px);
		box-shadow: 7px 7px 0 #d7ff3d;
	}
	.seal-cta:active,
	.cta:active {
		transform: translate(3px, 3px);
		box-shadow: 1px 1px 0 #d7ff3d;
	}
	.seal-cta:focus-visible,
	.cta:focus-visible {
		outline: 3px solid #f1e9dc;
		outline-offset: 3px;
	}
	.hint {
		margin: 0.2rem 0 0;
		text-align: center;
		font-family: var(--mono);
		font-size: 0.7rem;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: rgba(241, 233, 220, 0.55);
		line-height: 1.8;
	}
	.hint b {
		color: #f1e9dc;
		font-weight: 600;
		text-transform: none;
		letter-spacing: 0.02em;
	}
	.snd {
		color: #d7ff3d;
	}

	/* -------------------------------------------------------------- bar */
	.top {
		position: fixed;
		top: 0;
		left: 0;
		right: 0;
		z-index: 25;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.8rem;
		padding: max(0.6rem, env(safe-area-inset-top)) max(0.9rem, env(safe-area-inset-right)) 0.6rem max(0.9rem, env(safe-area-inset-left));
		opacity: 0;
		transform: translateY(-6px);
		transition:
			opacity 1.4s ease 0.4s,
			transform 1.4s ease 0.4s;
		pointer-events: none;
		background: linear-gradient(180deg, var(--pg-bar, rgba(14, 12, 11, 0.85)), transparent);
	}
	.top.on {
		opacity: 1;
		transform: none;
		pointer-events: auto;
	}
	.mark {
		font-family: var(--mono);
		font-size: 0.72rem;
		letter-spacing: 0.16em;
		color: var(--pg-fg, #f1e9dc);
		text-decoration: none;
	}
	.mark span {
		color: var(--pg-accent, #ff5b2e);
	}
	.chapters {
		display: flex;
		gap: 0.2rem;
	}
	.chapters button {
		font-family: var(--mono);
		font-size: 0.66rem;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		background: transparent;
		color: var(--pg-fg-soft, rgba(241, 233, 220, 0.55));
		border: 1.5px solid transparent;
		padding: 0.25rem 0.5rem;
		cursor: pointer;
		display: flex;
		gap: 0.35rem;
		align-items: baseline;
	}
	.chapters button small {
		color: var(--pg-accent, #ff5b2e);
		font-size: 0.6rem;
	}
	.chapters button.on {
		color: var(--pg-chip-ink, #14110f);
		background: var(--pg-chip, #f1e9dc);
		border-color: var(--pg-chip-ink, #14110f);
		box-shadow: 3px 3px 0 var(--pg-accent, #ff5b2e);
	}
	.chapters button.on small {
		color: var(--pg-accent, #ff5b2e);
	}
	.chapters button:disabled {
		cursor: default;
		opacity: 0.35;
	}
	.chapters button:focus-visible {
		outline: 2px solid var(--pg-hl, #d7ff3d);
	}

	/* ------------------------------------------------------------- show */
	.show {
		position: relative;
		z-index: 1;
		width: min(1320px, 100% - 2rem);
		margin: 0 auto;
		padding: 4.2rem 0 4rem;
		visibility: hidden;
	}
	.show.live {
		visibility: visible;
	}
	.title {
		font-size: clamp(2.3rem, 6.5vw, 4.8rem);
		margin: 0.4rem 0 1.6rem;
		color: var(--pg-fg, #f1e9dc);
		text-shadow: 4px 4px 0 var(--pg-title-shadow, rgba(255, 91, 46, 0.55));
	}
	.grid {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 2.4rem;
		align-items: start;
	}
	@media (min-width: 1000px) {
		.grid.has-letter {
			grid-template-columns: minmax(0, 1.18fr) minmax(0, 0.82fr);
			gap: 2.8rem;
		}
		.stage-sec {
			position: sticky;
			top: 4rem;
		}
	}
	.stage-sec {
		min-width: 0;
		display: flex;
		justify-content: center;
	}
	.stage-sec :global(.stage) {
		width: 100%;
	}
	.stage-sec.ghost :global(canvas) {
		opacity: 0;
	}
	.stage-sec :global(canvas) {
		transition: opacity 0.35s ease;
	}
	.letter-sec {
		min-width: 0;
		scroll-margin-top: 4rem;
		opacity: 0;
		transform: translate(16px, 16px);
		transition:
			opacity 0.5s ease,
			transform 0.6s cubic-bezier(0.2, 1.4, 0.4, 1);
	}
	.letter-sec.shown {
		opacity: 1;
		transform: none;
	}

	/* ------------------------------------------------------------- keep */
	.keep {
		margin: 3.2rem auto 0;
		max-width: 880px;
		text-align: center;
		opacity: 0;
		transform: translateY(18px);
		transition:
			opacity 0.7s ease,
			transform 0.7s ease;
		scroll-margin-top: 4rem;
	}
	.keep.shown {
		opacity: 1;
		transform: none;
	}
	.kick {
		font-family: var(--mono);
		font-size: 0.7rem;
		letter-spacing: 0.18em;
		text-transform: uppercase;
		color: var(--pg-fg-soft, rgba(241, 233, 220, 0.6));
		margin: 0 0 0.9rem;
	}
	.kick span {
		color: var(--pg-bg, #14110f);
		background: var(--pg-hl, #d7ff3d);
		padding: 0.1rem 0.35rem;
		margin-right: 0.4rem;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 0.7rem;
	}
	.actions button {
		font-family: var(--mono);
		font-size: 0.8rem;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		background: var(--pg-chip, #f1e9dc);
		color: var(--pg-chip-ink, #14110f);
		border: 3px solid var(--pg-chip-ink, #14110f);
		box-shadow: 4px 4px 0 var(--pg-accent, #ff5b2e);
		padding: 0.7rem 1rem;
		cursor: pointer;
		transition:
			transform 0.14s ease,
			box-shadow 0.14s ease;
	}
	.actions button:hover:not(:disabled) {
		transform: translate(-2px, -2px);
		box-shadow: 6px 6px 0 var(--pg-accent, #ff5b2e);
	}
	.actions button:active:not(:disabled) {
		transform: translate(2px, 2px);
		box-shadow: 1px 1px 0 var(--pg-accent, #ff5b2e);
	}
	.actions button:disabled {
		opacity: 0.5;
		cursor: progress;
	}
	.actions button:focus-visible {
		outline: 3px solid var(--pg-hl, #d7ff3d);
		outline-offset: 2px;
	}
	.status {
		margin: 0.9rem 0 0;
		font-family: var(--mono);
		font-size: 0.78rem;
		color: var(--pg-hl, #d7ff3d);
	}
	.fine {
		margin: 1.6rem 0 0;
		font-family: var(--mono);
		font-size: 0.64rem;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: var(--pg-fg-faint, rgba(241, 233, 220, 0.4));
	}
	.skip {
		position: fixed;
		right: max(1rem, env(safe-area-inset-right));
		bottom: max(1rem, env(safe-area-inset-bottom));
		min-height: 44px;
		min-width: 64px;
		z-index: 26;
		font-family: var(--mono);
		font-size: 0.7rem;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		background: var(--pg-glass, rgba(20, 17, 15, 0.8));
		color: var(--pg-fg-soft, rgba(241, 233, 220, 0.75));
		border: 1.5px solid var(--pg-glass-line, rgba(241, 233, 220, 0.3));
		padding: 0.35rem 0.7rem;
		cursor: pointer;
	}
	.skip:hover {
		color: var(--pg-hl, #d7ff3d);
		border-color: var(--pg-hl, #d7ff3d);
	}

	/* ----------------------------------------------------------- wilted */
	.wilted {
		position: relative;
		z-index: 2;
		text-align: center;
		max-width: 30rem;
		margin: 0 auto;
		padding: 7rem 1.4rem 4rem;
	}
	.wilted pre {
		margin: 0 auto 1rem;
		font-family: var(--mono);
		color: #d7ff3d;
		font-size: 0.9rem;
		line-height: 1.25;
		display: inline-block;
		text-align: left;
	}
	.wilted h2 {
		margin: 0;
		font-family: var(--serif);
		font-style: italic;
		font-weight: 500;
		font-size: 2.4rem;
	}
	.wilted p {
		color: rgba(241, 233, 220, 0.7);
		margin: 0.6rem auto 1.4rem;
	}

	@media (max-width: 760px) {
		.chapters {
			display: none;
		}
		.show {
			padding-top: 3.6rem;
		}
		.title {
			margin-bottom: 1.1rem;
		}
		.actions button,
		.actions .cta {
			flex: 1 1 calc(50% - 0.7rem);
			padding: 0.7rem 0.6rem;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.letter-sec,
		.keep,
		.top,
		.gate {
			transition: none;
		}
	}
</style>
