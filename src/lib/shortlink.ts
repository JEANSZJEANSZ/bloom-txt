/**
 * Short gift links: /g/<id> → a gift token.
 *
 * Storage is Cloudflare D1 (SQLite). Abuse / cost guards:
 *   - one short link per maker session: the first copy creates it (POST) and
 *     returns an edit secret; later copies after edits UPDATE the same link
 *     (PUT with the secret + session key). An unchanged gift writes nothing;
 *   - the same gift re-sent from the same session dedupes to the same id;
 *   - per-IP daily cap on new links, a global daily cap, a per-IP daily cap on
 *     updates, plus a per-minute in-memory limiter;
 *   - unopened links live 7 days; the first real open (not a link-preview bot)
 *     extends them to 1 year from that moment;
 *   - 64 KB token cap; a daily cron sweeps expired rows.
 * Shared by the worker (worker/index.ts) and the app; no DOM / Workers types.
 */

export const DAY = 24 * 3600 * 1000;
export const UNOPENED_TTL = 7 * DAY;
export const OPENED_TTL = 365 * DAY;
export const MAX_TOKEN = 64 * 1024;
export const TOKEN_RE = /^[A-Za-z0-9+\-$_.~]+$/;
export const ID_RE = /^[0-9A-Za-z]{6,10}$/;
export const SECRET_RE = /^[0-9A-Za-z]{16,40}$/;
export const RATE_PER_MIN = 30;
export const NEW_PER_IP_DAY = 20;
export const NEW_GLOBAL_DAY = 3000;
export const UPDATES_PER_IP_DAY = 300;
/** Legacy (KV, ≤ 1 year) links kept readable. */
export const KV_SHORT_TTL = 365 * 24 * 3600;

const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

export const SCHEMA = [
	`CREATE TABLE IF NOT EXISTS links (
		id TEXT PRIMARY KEY,
		token TEXT NOT NULL,
		hash TEXT NOT NULL,
		secret TEXT,
		owner TEXT,
		created INTEGER NOT NULL,
		updated INTEGER NOT NULL,
		opened INTEGER,
		expires INTEGER NOT NULL
	)`,
	`CREATE INDEX IF NOT EXISTS links_hash ON links(hash)`,
	`CREATE INDEX IF NOT EXISTS links_expires ON links(expires)`,
	`CREATE TABLE IF NOT EXISTS quota (k TEXT NOT NULL, day INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (k, day))`,
];

/** Minimal D1 surface (Cloudflare D1, or node:sqlite in tests). */
export interface D1Stmt {
	bind(...v: unknown[]): D1Stmt;
	first<T = Record<string, unknown>>(): Promise<T | null>;
	run(): Promise<{ meta?: { changes?: number } }>;
}
export interface D1Like {
	prepare(sql: string): D1Stmt;
}

/** `len` base62 characters from bytes (big-endian, deterministic). */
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
export async function hashHex(text: string): Promise<string> {
	return Array.from(await sha256(text), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Candidate ids for a token: content-addressed, longer on collision. */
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

/** Tiny per-isolate rate limiter (no storage writes). */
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

export function checkToken(token: unknown): string | null {
	if (typeof token !== 'string' || !token) return 'missing token';
	if (token.length > MAX_TOKEN) return 'too large';
	if (!TOKEN_RE.test(token)) return 'bad token';
	return null;
}

export type Result = { status: number; body: { id?: string; secret?: string; unchanged?: boolean; error?: string } };
type Ctx = { ip?: string; now?: number; limiter?: RateLimit };
const today = (now: number) => Math.floor(now / DAY);

async function quotaUsed(db: D1Like, k: string, day: number): Promise<number> {
	const r = await db.prepare('SELECT n FROM quota WHERE k = ? AND day = ?').bind(k, day).first<{ n: number }>();
	return r?.n ?? 0;
}
async function quotaBump(db: D1Like, k: string, day: number): Promise<void> {
	await db.prepare('INSERT INTO quota (k, day, n) VALUES (?, ?, 1) ON CONFLICT (k, day) DO UPDATE SET n = n + 1').bind(k, day).run();
}
const bad = (status: number, error: string): Result => ({ status, body: { error } });

/** POST /api/share {token, session} → {id, secret?}. */
export async function createLink(db: D1Like, input: { token?: unknown; session?: unknown }, ctx: Ctx = {}): Promise<Result> {
	const err = checkToken(input.token);
	if (err) return bad(err === 'too large' ? 413 : 400, err);
	const token = input.token as string;
	const session = typeof input.session === 'string' && SECRET_RE.test(input.session) ? input.session : '';
	const now = ctx.now ?? Date.now();
	const ip = ctx.ip ?? 'anon';
	if (ctx.limiter && !ctx.limiter.allow(ip, now)) return bad(429, 'slow down');
	const hash = await hashHex(token);
	const owner = session ? await hashHex(`o|${session}`) : null;
	// Same gift from the same maker session (still live) → same link, no new row.
	// (Only the same owner: another maker's link may later be edited.)
	const dup = await db.prepare('SELECT id, opened, expires FROM links WHERE hash = ? AND owner IS ? AND expires > ? LIMIT 1').bind(hash, owner, now).first<{ id: string; opened: number | null; expires: number }>();
	if (dup) {
		// Re-sharing an unopened link gives it a fresh week (at most one write a day).
		if (!dup.opened && dup.expires - now < UNOPENED_TTL - DAY) await db.prepare('UPDATE links SET expires = ? WHERE id = ?').bind(now + UNOPENED_TTL, dup.id).run();
		return { status: 200, body: { id: dup.id } };
	}
	const day = today(now);
	const ipKey = `n:${(await hashHex(`ip|${ip}`)).slice(0, 24)}`;
	if ((await quotaUsed(db, ipKey, day)) >= NEW_PER_IP_DAY) return bad(429, 'daily limit');
	if ((await quotaUsed(db, 'g', day)) >= NEW_GLOBAL_DAY) return bad(503, 'busy');
	const secret = randomId(24);
	const sHash = await hashHex(`s|${secret}`);
	// Random 8–9 character ids: never the 7-character content ids of legacy KV links.
	const ids = [randomId(8), randomId(8), randomId(9)];
	for (const id of ids) {
		const r = await db
			.prepare('INSERT OR IGNORE INTO links (id, token, hash, secret, owner, created, updated, opened, expires) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)')
			.bind(id, token, hash, sHash, owner, now, now, now + UNOPENED_TTL)
			.run();
		if ((r.meta?.changes ?? 0) > 0) {
			await quotaBump(db, ipKey, day);
			await quotaBump(db, 'g', day);
			return { status: 200, body: { id, secret } };
		}
	}
	return bad(503, 'no id');
}

/** PUT /api/share/<id> {token, secret, session} → {id} (same link, new gift). */
export async function updateLink(db: D1Like, id: string, input: { token?: unknown; secret?: unknown; session?: unknown }, ctx: Ctx = {}): Promise<Result> {
	if (!ID_RE.test(id)) return bad(404, 'not found');
	const err = checkToken(input.token);
	if (err) return bad(err === 'too large' ? 413 : 400, err);
	if (typeof input.secret !== 'string' || !SECRET_RE.test(input.secret)) return bad(403, 'not yours');
	const token = input.token as string;
	const now = ctx.now ?? Date.now();
	const ip = ctx.ip ?? 'anon';
	if (ctx.limiter && !ctx.limiter.allow(ip, now)) return bad(429, 'slow down');
	const row = await db.prepare('SELECT hash, secret, owner, opened, expires FROM links WHERE id = ? AND expires > ?').bind(id, now).first<{ hash: string; secret: string | null; owner: string | null; opened: number | null; expires: number }>();
	if (!row) return bad(404, 'expired');
	const session = typeof input.session === 'string' ? input.session : '';
	if (!row.secret || row.secret !== (await hashHex(`s|${input.secret}`))) return bad(403, 'not yours');
	if (row.owner && row.owner !== (await hashHex(`o|${session}`))) return bad(403, 'not yours');
	const hash = await hashHex(token);
	if (hash === row.hash) return { status: 200, body: { id, unchanged: true } };
	const day = today(now);
	const k = `u:${(await hashHex(`ip|${ip}`)).slice(0, 24)}`;
	if ((await quotaUsed(db, k, day)) >= UPDATES_PER_IP_DAY) return bad(429, 'daily limit');
	const expires = row.opened ? row.expires : now + UNOPENED_TTL;
	await db.prepare('UPDATE links SET token = ?, hash = ?, updated = ?, expires = ? WHERE id = ?').bind(token, hash, now, expires, id).run();
	await quotaBump(db, k, day);
	return { status: 200, body: { id } };
}

/** Link-preview fetchers (they shouldn't start the year). */
export const BOT_UA = /bot|crawl|spider|preview|facebookexternalhit|whatsapp|telegram|slack|discord|line\/|embedly|skype|vkshare|pinterest|curl|wget/i;

/** Read a link for opening; the first real open extends it to a year. */
export async function openLink(db: D1Like, id: string, ctx: { now?: number; bot?: boolean } = {}): Promise<string | null> {
	if (!ID_RE.test(id)) return null;
	const now = ctx.now ?? Date.now();
	const row = await db.prepare('SELECT token, opened FROM links WHERE id = ? AND expires > ?').bind(id, now).first<{ token: string; opened: number | null }>();
	if (!row) return null;
	if (!row.opened && !ctx.bot) await db.prepare('UPDATE links SET opened = ?, expires = ? WHERE id = ? AND opened IS NULL').bind(now, now + OPENED_TTL, id).run();
	return row.token;
}

/** Daily cron: drop expired links and old quota rows. */
export async function sweep(db: D1Like, now = Date.now()): Promise<void> {
	await db.prepare('DELETE FROM links WHERE expires <= ?').bind(now).run();
	await db.prepare('DELETE FROM quota WHERE day < ?').bind(today(now) - 2).run();
}

/** Path → short id, for /g/<id>. */
export function shortIdFromPath(path: string): string | null {
	const m = path.match(/^\/g\/([0-9A-Za-z]{6,10})\/?$/);
	return m ? m[1] : null;
}

/* ------------------------------------------------------------- client */

type Saved = { session: string; id?: string; secret?: string; tok?: string };
type StoreLike = { getItem(k: string): string | null; setItem(k: string, v: string): void };
const SAVE_KEY = 'bloom.short.v2';

/**
 * Client side: one short link per maker session (sessionStorage). Copying an
 * unchanged gift costs no request; copying after edits updates the same link;
 * concurrent copies share one request. Resolves null on any failure so the
 * caller silently keeps the long link.
 */
export class ShortLinker {
	private saved: Saved;
	private chain: Promise<unknown> = Promise.resolve();
	private inflight = new Map<string, Promise<string | null>>();
	requests = 0;
	constructor(
		private origin: string,
		private store: StoreLike | null = null,
		private fetcher: typeof fetch = (...a) => fetch(...a),
		private timeoutMs = 5000,
	) {
		let s: Saved | null = null;
		try {
			const raw = store?.getItem(SAVE_KEY);
			s = raw ? (JSON.parse(raw) as Saved) : null;
		} catch {
			s = null;
		}
		this.saved = s && typeof s.session === 'string' && SECRET_RE.test(s.session) ? s : { session: randomId(24) };
		this.persist();
	}
	private persist() {
		try {
			this.store?.setItem(SAVE_KEY, JSON.stringify(this.saved));
		} catch {
			/* private mode */
		}
	}
	/** The current short link if this session already has one for this exact gift. */
	known(token: string): string | null {
		return this.saved.id && this.saved.tok === token ? `${this.origin}/g/${this.saved.id}` : null;
	}
	/** This session's link id (stays the same across edits once made). */
	get id(): string | undefined {
		return this.saved.id;
	}
	get(token: string): Promise<string | null> {
		if (checkToken(token)) return Promise.resolve(null);
		const k = this.known(token);
		if (k) return Promise.resolve(k);
		const hit = this.inflight.get(token);
		if (hit) return hit;
		const p = this.chain.then(() => this.known(token) ?? this.send(token));
		this.chain = p.catch(() => null);
		this.inflight.set(token, p);
		p.finally(() => this.inflight.delete(token));
		return p;
	}
	private async call(method: string, path: string, body: unknown): Promise<{ status: number; json: Result['body'] } | null> {
		try {
			this.requests++;
			const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
			const timer = ctl ? setTimeout(() => ctl.abort(), this.timeoutMs) : 0;
			const r = await this.fetcher(`${this.origin}${path}`, {
				method,
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(body),
				signal: ctl?.signal,
			});
			if (timer) clearTimeout(timer);
			let json: Result['body'] = {};
			try {
				json = (await r.json()) as Result['body'];
			} catch {
				json = {};
			}
			return { status: r.status, json };
		} catch {
			return null;
		}
	}
	private async send(token: string): Promise<string | null> {
		const s = this.saved;
		if (s.id && s.secret) {
			const r = await this.call('PUT', `/api/share/${s.id}`, { token, secret: s.secret, session: s.session });
			if (r && r.status === 200) {
				this.saved = { ...s, tok: token };
				this.persist();
				return `${this.origin}/g/${s.id}`;
			}
			if (!r || (r.status !== 404 && r.status !== 403)) return null;
			// Expired or not ours any more: start a fresh link.
			this.saved = { session: s.session };
		}
		const r = await this.call('POST', '/api/share', { token, session: this.saved.session });
		if (!r || r.status !== 200 || !r.json.id || !ID_RE.test(r.json.id)) return null;
		this.saved = { session: this.saved.session, id: r.json.id, tok: token, ...(r.json.secret && SECRET_RE.test(r.json.secret) ? { secret: r.json.secret } : {}) };
		this.persist();
		return `${this.origin}/g/${r.json.id}`;
	}
}

/** Fetch the token behind a short id: token, 'expired' (404), or null (network trouble). */
export async function fetchShortToken(id: string, fetcher: typeof fetch = (...a) => fetch(...a)): Promise<string | 'expired' | null> {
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

/** Legacy KV links (made before D1): read-only. */
export interface KVLike {
	get(key: string): Promise<string | null>;
}
export async function legacyToken(kv: KVLike | undefined, id: string): Promise<string | null> {
	if (!kv || !ID_RE.test(id)) return null;
	try {
		return await kv.get(`g:${id}`);
	} catch {
		return null;
	}
}
