<script lang="ts">
	import Icon from './Icon.svelte';
	import { hexHsl, hslHex } from '../lib/backdrop';
	import { cleanHex } from '../lib/hexInput';

	/**
	 * The "+" rainbow swatch: opens a small maker-styled picker (hue / sat /
	 * light sliders, hex field, system colour picker). Changes apply live.
	 * `value` is a 6-digit hex without '#', or '' when a preset is chosen.
	 */
	let {
		value = '',
		seed = 'ff5b2e',
		label = 'Custom colour',
		size = 'md',
		onchange,
	}: {
		value?: string;
		seed?: string;
		label?: string;
		size?: 'sm' | 'md';
		onchange: (hex: string) => void;
	} = $props();

	let open = $state(false);
	let btn = $state<HTMLButtonElement>();
	let panel = $state<HTMLDivElement>();
	let pos = $state({ x: 0, y: 0 });
	let hue = $state(0);
	let sat = $state(70);
	let light = $state(55);
	let hexText = $state('');
	const cur = $derived(value || seed);

	function syncFrom(hex: string, text = true) {
		const h = hexHsl(hex);
		hue = Math.round(h.h);
		sat = Math.round(h.s * 100);
		light = Math.round(h.l * 100);
		if (text) hexText = hex;
	}

	function place() {
		if (!btn) return;
		const r = btn.getBoundingClientRect();
		const w = Math.min(272, window.innerWidth - 16);
		const h = panel?.offsetHeight ?? 210;
		let x = r.left + r.width / 2 - w / 2;
		x = Math.max(8, Math.min(window.innerWidth - w - 8, x));
		let y = r.bottom + 8;
		if (y + h > window.innerHeight - 8) y = Math.max(8, r.top - h - 8);
		pos = { x, y };
	}

	function toggle(e: Event) {
		e.stopPropagation();
		if (open) return close();
		syncFrom(cur);
		open = true;
		place();
		requestAnimationFrame(place);
	}
	function close() {
		open = false;
	}

	function apply(hex: string) {
		hexText = hex;
		onchange(hex);
	}
	function fromSliders() {
		apply(hslHex(hue, sat / 100, light / 100));
	}
	function fromHex(commitNow = false) {
		const h = cleanHex(hexText);
		if (h && (commitNow || /^#?[0-9a-fA-F]{6}$/.test(hexText.trim()))) {
			syncFrom(h, commitNow);
			if (h !== value) onchange(h);
		} else if (commitNow) hexText = cur;
	}
	function fromNative(e: Event) {
		const h = (e.currentTarget as HTMLInputElement).value.slice(1).toLowerCase();
		syncFrom(h);
		onchange(h);
	}

	/** Render the panel at body level so transformed / clipped ancestors don't trap it. */
	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return { destroy: () => node.remove() };
	}

	$effect(() => {
		if (!open) return;
		const away = (e: PointerEvent) => {
			const t = e.target as Node;
			if (panel?.contains(t) || btn?.contains(t)) return;
			close();
		};
		const esc = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				close();
				btn?.focus();
			}
		};
		const re = () => place();
		window.addEventListener('pointerdown', away, true);
		window.addEventListener('keydown', esc);
		window.addEventListener('resize', re);
		window.addEventListener('scroll', re, true);
		return () => {
			window.removeEventListener('pointerdown', away, true);
			window.removeEventListener('keydown', esc);
			window.removeEventListener('resize', re);
			window.removeEventListener('scroll', re, true);
		};
	});

	const stop = (e: Event) => e.stopPropagation();
</script>

<button
	bind:this={btn}
	type="button"
	class="cp {size}"
	class:on={!!value}
	style:--c="#{cur}"
	aria-label={label}
	aria-haspopup="dialog"
	aria-expanded={open}
	title={value ? `#${value} · pick any colour` : 'Pick any colour'}
	onpointerdown={stop}
	onpointerup={stop}
	onkeydown={(e) => {
		e.stopPropagation();
		if (e.key === 'Escape' && open) close();
	}}
	onclick={toggle}
><span aria-hidden="true">{value ? '' : '+'}</span></button>

{#if open}
	<div
		use:portal
		bind:this={panel}
		class="cpp"
		role="dialog"
		aria-label={label}
		tabindex="-1"
		style:left="{pos.x}px"
		style:top="{pos.y}px"
		onpointerdown={stop}
		onpointermove={stop}
		onpointerup={stop}
		ontouchstart={stop}
		ontouchmove={stop}
		onwheel={stop}
		onclick={stop}
		onkeydown={(e) => {
			e.stopPropagation();
			if (e.key === 'Escape') {
				close();
				btn?.focus();
			}
		}}
	>
		<div class="head">
			<span class="prev" style:--c="#{cur}"></span>
			<label class="hex">
				<span>#</span>
				<input
					type="text"
					maxlength="7"
					spellcheck="false"
					autocomplete="off"
					aria-label="Hex colour"
					bind:value={hexText}
					oninput={() => fromHex(false)}
					onblur={() => fromHex(true)}
					onkeydown={(e) => {
						if (e.key === 'Enter') {
							fromHex(true);
							close();
							btn?.focus();
						}
					}}
				/>
			</label>
			<label class="native" title="System colour picker">
				<span class="sr">System colour picker</span>
				<input type="color" value="#{cur}" oninput={fromNative} />
			</label>
			<button type="button" class="ok" onclick={close} aria-label="Done"><Icon name="check" /></button>
		</div>
		<label class="sl">
			<span>Hue</span>
			<input class="hue" type="range" min="0" max="359" bind:value={hue} oninput={fromSliders} />
		</label>
		<label class="sl">
			<span>Sat</span>
			<input class="sat" type="range" min="0" max="100" bind:value={sat} oninput={fromSliders} style:--h={hue} style:--l="{light}%" />
		</label>
		<label class="sl">
			<span>Light</span>
			<input class="light" type="range" min="8" max="94" bind:value={light} oninput={fromSliders} style:--h={hue} style:--s="{sat}%" />
		</label>
	</div>
{/if}

<style>
	.cp {
		position: relative;
		width: var(--cp-size, 1.2rem);
		height: var(--cp-size, 1.2rem);
		padding: 0;
		border: 2px solid var(--s-ink, #222);
		border-radius: 50%;
		cursor: pointer;
		background: conic-gradient(from 0deg, #ff5b2e, #ffd23d, #6be07a, #3dc9ff, #8a5bff, #ff4dcf, #ff5b2e);
		display: inline-grid;
		place-items: center;
		flex: none;
		font: 700 14px/1 var(--mono, monospace);
		color: #fff;
		text-shadow: 0 0 2px #000, 0 0 2px #000;
	}
	.cp.sm {
		width: 12px;
		height: 12px;
		font-size: 10px;
		border-width: 1.5px;
	}
	.cp.on {
		background:
			radial-gradient(circle, var(--c) 0 52%, transparent 54%),
			conic-gradient(from 0deg, #ff5b2e, #ffd23d, #6be07a, #3dc9ff, #8a5bff, #ff4dcf, #ff5b2e);
		outline: 2px solid var(--s-accent, #ff5b2e);
		outline-offset: 2px;
	}
	.cp::before {
		content: '';
		position: absolute;
		inset: -6px;
	}
	@media (pointer: coarse) {
		.cp::before {
			inset: -11px;
		}
		.cp.sm::before {
			inset: -8px;
		}
	}
	.cpp {
		position: fixed;
		z-index: 1000;
		width: min(272px, calc(100vw - 16px));
		box-sizing: border-box;
		display: grid;
		gap: 0.5rem;
		padding: 0.7rem;
		background: var(--s-paper, #fff8ea);
		color: var(--s-ink, #222);
		border: 2px solid var(--s-ink, #222);
		box-shadow: 4px 4px 0 var(--s-ink, #222);
		font-family: var(--mono, monospace);
	}
	.head {
		display: flex;
		align-items: center;
		gap: 0.45rem;
	}
	.prev {
		width: 28px;
		height: 28px;
		flex: none;
		background: var(--c);
		border: 2px solid var(--s-ink, #222);
	}
	.hex {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 0.15rem;
		border: 2px dashed var(--s-ink, #222);
		padding: 0 0.35rem;
		height: 32px;
		box-sizing: border-box;
	}
	.hex input {
		width: 100%;
		min-width: 0;
		border: 0;
		background: transparent;
		font: inherit;
		font-size: 0.9rem;
		color: inherit;
		outline: none;
		text-transform: lowercase;
	}
	.native,
	.ok {
		position: relative;
		width: 32px;
		height: 32px;
		flex: none;
		border: 2px solid var(--s-ink, #222);
		box-sizing: border-box;
		cursor: pointer;
		overflow: hidden;
	}
	.native {
		background: conic-gradient(from 0deg, #ff5b2e, #ffd23d, #6be07a, #3dc9ff, #8a5bff, #ff4dcf, #ff5b2e);
	}
	.native input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		opacity: 0;
		cursor: pointer;
	}
	.ok {
		background: var(--s-ink, #222);
		color: var(--s-paper, #fff);
		font: 700 0.95rem/1 var(--mono, monospace);
		padding: 0;
	}
	.sl {
		display: grid;
		grid-template-columns: 3rem 1fr;
		align-items: center;
		font-size: 0.66rem;
		letter-spacing: 0.12em;
		text-transform: uppercase;
	}
	.sl input {
		appearance: none;
		-webkit-appearance: none;
		height: 14px;
		width: 100%;
		margin: 0;
		border: 2px solid var(--s-ink, #222);
		border-radius: 2px;
	}
	.hue {
		background: linear-gradient(90deg, #f44, #fd4, #4e6, #4df, #64f, #f4d, #f44);
	}
	.sat {
		background: linear-gradient(90deg, hsl(calc(var(--h) * 1deg) 0% var(--l)), hsl(calc(var(--h) * 1deg) 100% var(--l)));
	}
	.light {
		background: linear-gradient(90deg, #000, hsl(calc(var(--h) * 1deg) var(--s) 50%), #fff);
	}
	.sl input::-webkit-slider-thumb {
		-webkit-appearance: none;
		width: 12px;
		height: 24px;
		background: var(--s-paper, #fff);
		border: 2px solid var(--s-ink, #222);
		cursor: ew-resize;
	}
	.sl input::-moz-range-thumb {
		width: 10px;
		height: 22px;
		background: var(--s-paper, #fff);
		border: 2px solid var(--s-ink, #222);
		border-radius: 0;
	}
	@media (pointer: coarse) {
		.sl input {
			height: 22px;
		}
		.sl input::-webkit-slider-thumb {
			width: 22px;
			height: 34px;
		}
		.hex,
		.native,
		.ok {
			height: 44px;
		}
		.native,
		.ok {
			width: 44px;
		}
		.hex input {
			font-size: 16px;
		}
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
	}
</style>
