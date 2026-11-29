/**
 * Short gift links: /g/<id> → a gift token kept in Workers KV for a year.
 * Shared by the worker (worker/index.ts) and the app; no DOM / Workers types.
 */

export const SHORT_TTL = 365 * 24 * 3600;
/** A dedupe hit rewrites the entry (renewing its year) at most this often. */
export const REFRESH_AFTER = 30 * 24 * 3600 * 1000;
export const MAX_TOKEN = 64 * 1024;
export const TOKEN_RE = /^[A-Za-z0-9+\-$_.~]+$/;
export const ID_RE = /^[0-9A-Za-z]{6,10}$/;
export const RATE_PER_MIN = 30;

const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** Minimal KV surface (Workers KV, or a Map-backed fake in tests). */
export interface KVLike {
	getWithMetadata<M = unknown>(key: string): Promise<{ value: string | null; metadata: M | null }>;
	put(key: string, value: string, opts?: { expirationTtl?: number; metadata?: unknown }): Promise<void>;
}

/** `len` base62 characters from a byte string (big-endian, deterministic). */
export function base62(bytes: Uint8Array, len: number): string {
	const digits = Array.from(bytes);
	let out = '';
	while (out.length < len) {
		let rem = 0;
		let zero = true;
		for (let i = 0; i < digits.length; i++) {
			const v = rem * 256 + digits[i];
			digits[i] = Math.floor(v / 62);
			rem = v % 62;
			if (digits[i]) zero = false;
		}
		out += B62[rem];
		if (zero) break;
	}
	return out.padEnd(len, '0');
}

export async function sha256(text: string): Promise<Uint8Array> {
	return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

/** Candidate ids for a token: content-addressed (same gift → same id), longer on collision. */
export async function idCandidates(token: string): Promise<string[]> {
	const h = await sha256(token);
	return [7, 8, 9, 10].map((n) => base62(h, n));
}

export function randomId(len = 10): string {
	const b = new Uint8Array(len);
	crypto.getRandomValues(b);
	let s = '';
	for (const v of b) s += B62[v % 62];
	return s;
}

/** Tiny per-isolate rate limiter (no KV writes): `RATE_PER_MIN` shares per IP per minute. */
export class RateLimit {
	private hits = new Map<string, { at: number; n: number }>();
	constructor(private perMin = RATE_PER_MIN) {}
	allow(ip: string, now = Date.now()): boolean {
		const minute = Math.floor(now / 60000);
		const h = this.hits.get(ip);
		if (!h || h.at !== minute) {
			if (this.hits.size > 5000) this.hits.clear();
			this.hits.set(ip, { at: minute, n: 1 });
			return true;
		}
		h.n++;
		return h.n <= this.perMin;
	}
}

export type ShareResult = { status: number; body: { id?: string; error?: string } };

export function checkToken(token: unknown): string | null {
	if (typeof token !== 'string' || !token) return 'missing token';
	if (token.length > MAX_TOKEN) return 'too large';
	if (!TOKEN_RE.test(token)) return 'bad token';
	return null;
}

type Meta = { t?: number };

/** Store a token and return its short id (status 200), or an error status. */
export async function shareToken(kv: KVLike, token: unknown, opts: { ip?: string; limiter?: RateLimit; now?: number } = {}): Promise<ShareResult> {
	const bad = checkToken(token);
	if (bad) return { status: bad === 'too large' ? 413 : 400, body: { error: bad } };
	const t = token as string;
	if (opts.limiter && !opts.limiter.allow(opts.ip ?? 'anon', opts.now)) return { status: 429, body: { error: 'slow down' } };
	const now = opts.now ?? Date.now();
	for (const id of await idCandidates(t)) {
		const hit = await kv.getWithMetadata<Meta>(`g:${id}`);
		if (hit.value === t) {
			if (now - (hit.metadata?.t ?? 0) > REFRESH_AFTER) await kv.put(`g:${id}`, t, { expirationTtl: SHORT_TTL, metadata: { t: now } });
			return { status: 200, body: { id } };
		}
		if (hit.value === null) {
			await kv.put(`g:${id}`, t, { expirationTtl: SHORT_TTL, metadata: { t: now } });
			return { status: 200, body: { id } };
		}
	}
	const id = randomId(10);
	await kv.put(`g:${id}`, t, { expirationTtl: SHORT_TTL, metadata: { t: now } });
	return { status: 200, body: { id } };
}

export async function lookupToken(kv: KVLike, id: string): Promise<string | null> {
	if (!ID_RE.test(id)) return null;
	const hit = await kv.getWithMetadata<Meta>(`g:${id}`);
	return hit.value;
}

/** Path → short id, for /g/<id>. */
export function shortIdFromPath(path: string): string | null {
	const m = path.match(/^\/g\/([0-9A-Za-z]{6,10})\/?$/);
	return m ? m[1] : null;
}

/**
 * Ask the server for a short link; resolves to null on any failure so the
 * caller silently keeps the long link.
 */
export async function requestShortLink(token: string, origin: string, fetcher: typeof fetch = fetch, timeoutMs = 4000): Promise<string | null> {
	if (checkToken(token)) return null;
	try {
		const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
		const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : 0;
		const r = await fetcher(`${origin}/api/share`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ token }),
			signal: ctl?.signal,
		});
		if (timer) clearTimeout(timer);
		if (!r.ok) return null;
		const j = (await r.json()) as { id?: string };
		return j.id && ID_RE.test(j.id) ? `${origin}/g/${j.id}` : null;
	} catch {
		return null;
	}
}

/** Fetch the token behind a short id: token, 'expired' (404), or null (network trouble). */
export async function fetchShortToken(id: string, fetcher: typeof fetch = fetch): Promise<string | 'expired' | null> {
	try {
		const r = await fetcher(`/api/g/${id}`);
		if (r.status === 404) return 'expired';
		if (!r.ok) return null;
		const j = (await r.json()) as { token?: string };
		return typeof j.token === 'string' && !checkToken(j.token) ? j.token : null;
	} catch {
		return null;
	}
}
