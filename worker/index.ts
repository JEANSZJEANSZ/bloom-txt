/**
 * Bloom.txt worker: static app + short gift links.
 *   POST /api/share {token}  → {id}          (KV, 1-year TTL, deduped by content)
 *   GET  /api/g/<id>         → {token} | 404
 *   GET  /g/<id>             → the app, with the token (or "expired") in a meta tag
 * Everything else is served from the static assets.
 */
import { decompressFromEncodedURIComponent } from 'lz-string';
import { lookupToken, RateLimit, shareToken, shortIdFromPath, type KVLike } from '../src/lib/shortlink';

// Minimal Workers runtime types (wrangler bundles this file; no workers-types dependency).
type Fetcher = { fetch(req: Request): Promise<Response> };
type RewriterEl = { prepend(c: string, o?: { html: boolean }): void; append(c: string, o?: { html: boolean }): void; setInnerContent(c: string): void; setAttribute(n: string, v: string): void };
declare const HTMLRewriter: { new (): { on(sel: string, h: { element(el: RewriterEl): void }): InstanceType<typeof HTMLRewriter>; transform(r: Response): Response } };
interface Env {
	ASSETS: Fetcher;
	LINKS: unknown;
}

const limiter = new RateLimit();
const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

function recipient(token: string): string {
	try {
		const raw = decompressFromEncodedURIComponent(token);
		const to = raw ? (JSON.parse(raw) as { t?: unknown }).t : '';
		return typeof to === 'string' ? to.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
	} catch {
		return '';
	}
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export default {
	async fetch(req: Request, env: Env): Promise<Response> {
		const url = new URL(req.url);
		const kv = env.LINKS as unknown as KVLike;

		if (url.pathname === '/api/share') {
			if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
			const len = Number(req.headers.get('content-length') ?? 0);
			if (len > 70 * 1024) return json({ error: 'too large' }, 413);
			let token: unknown;
			try {
				token = ((await req.json()) as { token?: unknown }).token;
			} catch {
				return json({ error: 'bad json' }, 400);
			}
			const r = await shareToken(kv, token, { ip: req.headers.get('cf-connecting-ip') ?? 'anon', limiter });
			return json(r.body, r.status);
		}

		const api = url.pathname.match(/^\/api\/g\/([0-9A-Za-z]{6,10})$/);
		if (api) {
			const token = await lookupToken(kv, api[1]);
			return token ? json({ token }) : json({ error: 'expired' }, 404);
		}

		const id = shortIdFromPath(url.pathname);
		if (id) {
			const token = await lookupToken(kv, id);
			const page = await env.ASSETS.fetch(new Request(new URL('/', url), { headers: req.headers }));
			const to = token ? recipient(token) : '';
			const title = token ? (to ? `A letter in flowers for ${to}` : 'A letter in flowers, for you') : 'This bloom.txt link has expired';
			const desc = token ? 'Someone sent you a little ASCII bouquet and a letter. Open it slowly.' : 'Short links last a year. Ask the sender for the long link.';
			const out = new HTMLRewriter()
				.on('head', {
					element(el) {
						// The built app uses relative asset paths; resolve them from the root.
						el.prepend('<base href="/">', { html: true });
						el.append(token ? `<meta name="bloom-token" content="${esc(token)}">` : '<meta name="bloom-expired" content="1">', { html: true });
						el.append(`<meta name="twitter:card" content="summary">`, { html: true });
					},
				})
				.on('title', {
					element(el) {
						el.setInnerContent(title);
					},
				})
				.on('meta[property="og:title"]', {
					element(el) {
						el.setAttribute('content', title);
					},
				})
				.on('meta[property="og:description"]', {
					element(el) {
						el.setAttribute('content', desc);
					},
				})
				.transform(page);
			const headers = new Headers(out.headers);
			headers.set('cache-control', 'no-store');
			return new Response(out.body, { status: token ? 200 : 404, headers });
		}

		return env.ASSETS.fetch(req);
	},
};
