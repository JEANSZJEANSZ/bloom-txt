/**
 * Bloom.txt worker: static app + short gift links.
 *   POST /api/share {token, session}            → {id, secret}   (D1; 7 days until first opened)
 *   PUT  /api/share/<id> {token, secret, session} → {id}          (same link, edited gift)
 *   GET  /api/g/<id>         → {token} | 404      (first real open → 1 year)
 *   cron (daily)             → sweep expired rows
 *   GET  /g/<id>             → the app, with the token (or "expired") in a meta tag
 * Everything else is served from the static assets.
 */
import { decompressFromEncodedURIComponent } from 'lz-string';
import { BOT_UA, createLink, legacyToken, openLink, RateLimit, shortIdFromPath, sweep, updateLink, type D1Like, type KVLike } from '../src/lib/shortlink';

// Minimal Workers runtime types (wrangler bundles this file; no workers-types dependency).
type Fetcher = { fetch(req: Request): Promise<Response> };
type RewriterEl = { prepend(c: string, o?: { html: boolean }): void; append(c: string, o?: { html: boolean }): void; setInnerContent(c: string): void; setAttribute(n: string, v: string): void };
declare const HTMLRewriter: { new (): { on(sel: string, h: { element(el: RewriterEl): void }): InstanceType<typeof HTMLRewriter>; transform(r: Response): Response } };
interface Env {
	ASSETS: Fetcher;
	LINKS?: unknown;
	DB: unknown;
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
		const kv = env.LINKS as unknown as KVLike | undefined;
		const db = env.DB as unknown as D1Like;
		const ip = req.headers.get('cf-connecting-ip') ?? 'anon';
		const bot = BOT_UA.test(req.headers.get('user-agent') ?? '');
		const open = async (id: string) => (await openLink(db, id, { bot })) ?? (await legacyToken(kv, id));

		const share = url.pathname.match(/^\/api\/share(?:\/([0-9A-Za-z]{6,10}))?$/);
		if (share) {
			const put = !!share[1];
			if (req.method !== (put ? 'PUT' : 'POST')) return json({ error: put ? 'PUT only' : 'POST only' }, 405);
			const len = Number(req.headers.get('content-length') ?? 0);
			if (len > 70 * 1024) return json({ error: 'too large' }, 413);
			let body: { token?: unknown; secret?: unknown; session?: unknown };
			try {
				body = (await req.json()) as typeof body;
			} catch {
				return json({ error: 'bad json' }, 400);
			}
			const r = put ? await updateLink(db, share[1], body, { ip, limiter }) : await createLink(db, body, { ip, limiter });
			return json(r.body, r.status);
		}

		const api = url.pathname.match(/^\/api\/g\/([0-9A-Za-z]{6,10})$/);
		if (api) {
			const token = await open(api[1]);
			return token ? json({ token }) : json({ error: 'expired' }, 404);
		}

		const id = shortIdFromPath(url.pathname);
		if (id) {
			const token = await open(id);
			const page = await env.ASSETS.fetch(new Request(new URL('/', url), { headers: req.headers }));
			const to = token ? recipient(token) : '';
			const title = token ? (to ? `A letter in flowers for ${to}` : 'A letter in flowers, for you') : 'This bloom.txt link has expired';
			const desc = token ? 'Someone sent you a little ASCII bouquet and a letter. Open it slowly.' : 'Short links last a year after first opened. Ask the sender for the long link.';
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

	async scheduled(_ev: unknown, env: Env): Promise<void> {
		await sweep(env.DB as unknown as D1Like);
	},
};
