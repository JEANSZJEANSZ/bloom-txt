<script lang="ts">
	import Icon from './Icon.svelte';
	const art = [
		'      .--.      ',
		'   .-(    )-.   ',
		'  (  wilted  )  ',
		"   '-.____.-'   ",
		'       ||       ',
		'      \\||/      ',
		'       ||       ',
	].join('\n');
</script>

<section class="expired" aria-labelledby="exp-title">
	<p class="kicker">bloom.txt · short link</p>
	<pre class="art" aria-hidden="true">{art}</pre>
	<h1 id="exp-title">This short link has <em>expired</em></h1>
	<p class="lede">Short links last a year. Ask the sender for the <b>long link</b>: it never expires and opens the very same bouquet.</p>
	<a class="cta" href="/">Make a bouquet of your own <Icon name="arrow-right" /></a>
</section>

<style>
	.expired {
		min-height: 100svh;
		box-sizing: border-box;
		display: grid;
		place-content: center;
		justify-items: center;
		gap: 0.9rem;
		padding: 2rem 1.2rem;
		text-align: center;
		background: var(--s-paper, #f4ece3);
		color: var(--s-ink, #1b1410);
	}
	.kicker {
		margin: 0;
		font-family: var(--mono, monospace);
		font-size: 0.72rem;
		letter-spacing: 0.18em;
		text-transform: uppercase;
		color: var(--s-accent, #ff5b2e);
	}
	.art {
		margin: 0;
		font-family: var(--mono, monospace);
		font-size: clamp(0.8rem, 3vw, 1rem);
		line-height: 1.15;
		opacity: 0.75;
	}
	h1 {
		margin: 0;
		font-family: var(--serif, serif);
		font-weight: 400;
		font-size: clamp(2rem, 7vw, 3.4rem);
		line-height: 0.95;
		letter-spacing: -0.03em;
		max-width: 14ch;
	}
	h1 em {
		color: var(--s-accent, #ff5b2e);
	}
	.lede {
		margin: 0;
		max-width: 34ch;
		font-size: 1rem;
		line-height: 1.5;
	}
	.cta {
		display: inline-block;
		margin-top: 0.4rem;
		padding: 0.8rem 1.2rem;
		min-height: 44px;
		box-sizing: border-box;
		border: 2px solid var(--s-ink, #1b1410);
		background: var(--s-accent, #ff5b2e);
		color: var(--s-ink, #1b1410);
		font-family: var(--mono, monospace);
		font-weight: 700;
		text-decoration: none;
		box-shadow: 4px 4px 0 var(--s-ink, #1b1410);
	}
</style>
