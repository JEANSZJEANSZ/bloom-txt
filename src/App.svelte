<script lang="ts">
	import BuilderPage from './components/BuilderPage.svelte';
	import RevealPage from './components/RevealPage.svelte';
	import ExpiredPage from './components/ExpiredPage.svelte';
	import { parseRoute } from './lib/share';
	import { fetchShortToken, shortIdFromPath } from './lib/shortlink';

	type Route = ReturnType<typeof parseRoute> | { page: 'expired' } | { page: 'loading' };

	/** /g/<id>: the worker puts the token (or "expired") in a meta tag; else ask the API. */
	function initialRoute(): Route {
		if (typeof location === 'undefined') return { page: 'builder' };
		const id = !location.hash || location.hash === '#' ? shortIdFromPath(location.pathname) : null;
		if (!id) return parseRoute(location.hash);
		const tok = document.querySelector('meta[name="bloom-token"]')?.getAttribute('content');
		if (tok) return { page: 'gift', token: tok };
		if (document.querySelector('meta[name="bloom-expired"]')) return { page: 'expired' };
		fetchShortToken(id).then((t) => {
			route = t && t !== 'expired' ? { page: 'gift', token: t } : { page: 'expired' };
		});
		return { page: 'loading' };
	}

	let route = $state<Route>(initialRoute());

	function onHash() {
		route = parseRoute(location.hash);
		window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
	}

	const title = $derived(
		route.page === 'gift' || route.page === 'loading'
			? 'A bloom, for you'
			: route.page === 'expired'
				? 'This bloom.txt link has expired'
				: 'Bloom.txt — handmade ASCII wildflowers',
	);

	$effect(() => {
		if (typeof document === 'undefined') return;
		document.body.dataset.scene = route.page === 'gift' || route.page === 'loading' ? 'night' : 'paper';
	});
</script>

<svelte:window onhashchange={onHash} />

<svelte:head>
	<title>{title}</title>
	{#if route.page === 'gift'}
		<meta name="theme-color" content="#07080f" />
	{:else}
		<meta name="theme-color" content="#07080f" />
	{/if}
</svelte:head>

<a class="skip" href="#main">Skip to the bouquet</a>

<div class="shell" data-page={route.page === 'loading' ? 'gift' : route.page}>
	<main id="main">
		{#if route.page === 'gift'}
			<RevealPage token={route.token} />
		{:else if route.page === 'expired'}
			<ExpiredPage />
		{:else if route.page === 'loading'}
			<p class="loading" aria-live="polite">opening your bloom…</p>
		{:else}
			<BuilderPage />
		{/if}
	</main>
</div>

<style>
	.skip {
		position: absolute;
		left: 0.75rem;
		top: -4rem;
		background: var(--ink);
		color: #fffaf5;
		padding: 0.4rem 0.8rem;
		border-radius: 8px;
		z-index: 10;
	}
	.skip:focus {
		top: 0.75rem;
	}
	.shell {
		min-height: 100svh;
		display: flex;
		flex-direction: column;
	}
	.shell[data-page='gift'] {
		background: var(--night);
		color: var(--moon);
	}
	main {
		flex: 1;
	}
	.loading {
		margin: 40vh auto 0;
		text-align: center;
		font-family: var(--mono, monospace);
		letter-spacing: 0.12em;
		opacity: 0.7;
	}
</style>
