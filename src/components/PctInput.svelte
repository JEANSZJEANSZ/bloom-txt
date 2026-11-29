<script lang="ts">
	import { parsePct } from '../lib/pct';

	let {
		value,
		min,
		max,
		onchange,
		label = 'Size',
	}: {
		value: number;
		min: number;
		max: number;
		onchange: (s: number) => void;
		label?: string;
	} = $props();

	const shown = $derived(`${Math.round(value * 100)}%`);
	let text = $state('');
	let editing = $state(false);
	let cancelled = false;

	function focus(e: FocusEvent) {
		editing = true;
		cancelled = false;
		text = String(Math.round(value * 100));
		const el = e.currentTarget as HTMLInputElement;
		requestAnimationFrame(() => el.select());
	}
	function apply() {
		if (!editing) return;
		editing = false;
		if (cancelled) return;
		const s = parsePct(text, min, max);
		if (s !== null && Math.abs(s - value) > 0.0005) onchange(s);
	}
	function key(e: KeyboardEvent) {
		const el = e.currentTarget as HTMLInputElement;
		if (e.key === 'Enter') {
			e.preventDefault();
			apply();
			el.blur();
		} else if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			cancelled = true;
			editing = false;
			el.blur();
		}
		// Keep stage shortcuts (D, Delete, arrows…) from firing while typing.
		e.stopPropagation();
	}
</script>

<input
	class="pct"
	type="text"
	inputmode="numeric"
	enterkeyhint="done"
	autocomplete="off"
	spellcheck="false"
	maxlength="6"
	aria-label="{label} in percent, {Math.round(min * 100)} to {Math.round(max * 100)}"
	title="Type a size, {Math.round(min * 100)}–{Math.round(max * 100)}%"
	value={editing ? text : shown}
	oninput={(e) => (text = (e.currentTarget as HTMLInputElement).value)}
	onfocus={focus}
	onblur={apply}
	onkeydown={key}
	onpointerdown={(e) => e.stopPropagation()}
/>

<style>
	.pct {
		font: inherit;
		font-family: var(--mono);
		font-size: 0.72rem;
		width: 3.4rem;
		min-width: 0;
		height: 1.9rem;
		padding: 0 0.2rem;
		text-align: center;
		color: inherit;
		background: transparent;
		border: 1px dashed currentColor;
		border-radius: 0;
		cursor: text;
	}
	.pct:hover {
		border-style: solid;
	}
	.pct:focus {
		outline: none;
		border-style: solid;
		background: var(--s-paper, #fff);
		color: var(--s-ink, #111);
		box-shadow: 2px 2px 0 var(--s-accent, #ff6a1a);
	}
	@media (pointer: coarse) {
		.pct {
			height: 44px;
			width: 4.2rem;
			font-size: 16px;
		}
	}
</style>
