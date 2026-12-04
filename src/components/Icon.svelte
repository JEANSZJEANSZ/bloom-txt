<script lang="ts">
	import { ICONS, type IconName } from '../lib/icons';

	let { name, size = 16, label }: { name: IconName; size?: number; label?: string } = $props();
</script>

<svg
	class="icon"
	width={size}
	height={size}
	viewBox="0 0 16 16"
	fill="none"
	stroke="currentColor"
	stroke-width="1.5"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden={label ? undefined : 'true'}
	role={label ? 'img' : undefined}
	aria-label={label}
>
	{#each ICONS[name] as p}
		{#if typeof p === 'string'}
			<path d={p} />
		{:else}
			<path d={p.d} fill="currentColor" />
		{/if}
	{/each}
</svg>

<style>
	.icon {
		display: inline-block;
		vertical-align: -0.15em;
		flex: none;
	}
</style>
