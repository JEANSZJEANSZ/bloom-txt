import { describe, expect, it } from 'vitest';
import {
	base62,
	createLink,
	DAY,
	fetchShortToken,
	idCandidates,
	legacyToken,
	MAX_TOKEN,
	NEW_PER_IP_DAY,
	OPENED_TTL,
	openLink,
	RateLimit,
	SCHEMA,
	ShortLinker,
	shortIdFromPath,
	sweep,
	UNOPENED_TTL,
	updateLink,
	type D1Like,
	type D1Stmt,
} from './shortlink';

/* A real SQLite (node:sqlite) behind the D1 surface, so the SQL itself is tested. */
type Sqlite = { exec(s: string): void; prepare(s: string): { get(...v: unknown[]): unknown; run(...v: unknown[]): { changes: number | bigint } } };
const SQLITE = 'node:sqlite';
const { DatabaseSync } = (await import(/* @vite-ignore */ SQLITE)) as { DatabaseSync: new (p: string) => Sqlite };
function fakeD1(): D1Like & { writes: number; raw: Sqlite } {
	const raw = new DatabaseSync(':memory:');
	for (const s of SCHEMA) raw.exec(s);
	const db = {
		writes: 0,
		raw,
		prepare(sql: string): D1Stmt {
			let args: unknown[] = [];
			const st: D1Stmt = {
				bind(...v) {
					args = v;
					return st;
				},
				async first<T>() {
					return ((raw.prepare(sql).get(...(args as never[])) as T) ?? null) as T | null;
				},
				async run() {
					const r = raw.prepare(sql).run(...(args as never[]));
					db.writes++;
					return { meta: { changes: Number(r.changes) } };
				},
			};
			return st;
		},
	};
	return db;
}
const tok = (n: number) => `N4Ig${'abc'.repeat(n)}`;
const SESSION = 'S'.repeat(24);
const T0 = 1_800_000_000_000;

describe('short links (D1)', () => {
	it('base62 / ids are deterministic', async () => {
		expect(base62(new Uint8Array([0, 0, 1]), 4)).toBe('1000');
		const a = await idCandidates('N4Igabc');
		expect(a).toEqual(await idCandidates('N4Igabc'));
		expect(a.map((s) => s.length)).toEqual([7, 8, 9, 10]);
	});

	it('creates a link with a secret; the same session re-copying dedupes with no new row', async () => {
		const db = fakeD1();
		const r = await createLink(db, { token: tok(3), session: SESSION }, { ip: '1.1.1.1', now: T0 });
		expect(r.status).toBe(200);
		expect(r.body.id).toMatch(/^[0-9A-Za-z]{8,9}$/);
		// never a legacy (KV) content id
		expect((await idCandidates(tok(3)))[0]).not.toBe(r.body.id);
		expect(r.body.secret).toMatch(/^[0-9A-Za-z]{24}$/);
		const w = db.writes;
		const again = await createLink(db, { token: tok(3), session: SESSION }, { ip: '1.1.1.1', now: T0 + 1000 });
		expect(again.body).toEqual({ id: r.body.id });
		expect(db.writes).toBe(w); // no write at all
		// the secret is stored hashed
		const row = db.raw.prepare('SELECT secret FROM links WHERE id = ?').get(r.body.id) as { secret: string };
		expect(row.secret).not.toBe(r.body.secret);
	});

	it('PUT updates the same link; unchanged gift = no write; wrong secret/session refused', async () => {
		const db = fakeD1();
		const { body } = await createLink(db, { token: tok(3), session: SESSION }, { ip: 'a', now: T0 });
		const id = body.id!;
		const ok = await updateLink(db, id, { token: tok(4), secret: body.secret, session: SESSION }, { ip: 'a', now: T0 + 5 });
		expect(ok).toEqual({ status: 200, body: { id } });
		expect(await openLink(db, id, { now: T0 + 10 })).toBe(tok(4));
		const w = db.writes;
		const same = await updateLink(db, id, { token: tok(4), secret: body.secret, session: SESSION }, { ip: 'a', now: T0 + 20 });
		expect(same.body.unchanged).toBe(true);
		expect(db.writes).toBe(w);
		expect((await updateLink(db, id, { token: tok(5), secret: 'x'.repeat(24), session: SESSION }, { ip: 'a', now: T0 })).status).toBe(403);
		expect((await updateLink(db, id, { token: tok(5), secret: body.secret, session: 'Z'.repeat(24) }, { ip: 'a', now: T0 })).status).toBe(403);
		expect((await updateLink(db, 'nope123', { token: tok(5), secret: body.secret, session: SESSION }, { ip: 'a', now: T0 })).status).toBe(404);
		expect(db.raw.prepare('SELECT COUNT(*) AS n FROM links').get()).toEqual({ n: 1 });
	});

	it('another session with the same gift gets its own link (edits never leak)', async () => {
		const db = fakeD1();
		const a = await createLink(db, { token: tok(3), session: SESSION }, { ip: 'a', now: T0 });
		const b = await createLink(db, { token: tok(3), session: 'B'.repeat(24) }, { ip: 'b', now: T0 });
		expect(b.body.id).not.toBe(a.body.id);
		await updateLink(db, a.body.id!, { token: tok(9), secret: a.body.secret, session: SESSION }, { ip: 'a', now: T0 + 1 });
		expect(await openLink(db, b.body.id!, { now: T0 + 2 })).toBe(tok(3));
	});

	it('unopened links last 7 days; the first real open extends to a year; bots do not count', async () => {
		const db = fakeD1();
		const { body } = await createLink(db, { token: tok(3), session: SESSION }, { ip: 'a', now: T0 });
		const id = body.id!;
		const exp = () => (db.raw.prepare('SELECT expires, opened FROM links WHERE id = ?').get(id) as { expires: number; opened: number | null });
		expect(exp().expires).toBe(T0 + UNOPENED_TTL);
		expect(await openLink(db, id, { now: T0 + DAY, bot: true })).toBe(tok(3));
		expect(exp().opened).toBeNull();
		expect(await openLink(db, id, { now: T0 + 2 * DAY })).toBe(tok(3));
		expect(exp()).toEqual({ opened: T0 + 2 * DAY, expires: T0 + 2 * DAY + OPENED_TTL });
		const w = db.writes;
		await openLink(db, id, { now: T0 + 3 * DAY });
		expect(db.writes).toBe(w); // later opens are reads only
		expect(await openLink(db, id, { now: T0 + 2 * DAY + OPENED_TTL + 1 })).toBeNull();
		// never opened → gone after a week, and swept
		const other = await createLink(db, { token: tok(6), session: SESSION }, { ip: 'a', now: T0 });
		expect(await openLink(db, other.body.id!, { now: T0 + UNOPENED_TTL + 1 })).toBeNull();
		await sweep(db, T0 + UNOPENED_TTL + 1);
		expect(db.raw.prepare('SELECT COUNT(*) AS n FROM links').get()).toEqual({ n: 1 });
	});

	it('caps new links per IP per day; size and format checks', async () => {
		const db = fakeD1();
		for (let i = 0; i < NEW_PER_IP_DAY; i++) expect((await createLink(db, { token: tok(i + 1), session: SESSION }, { ip: 'x', now: T0 })).status).toBe(200);
		const w = db.writes;
		expect((await createLink(db, { token: tok(99), session: SESSION }, { ip: 'x', now: T0 })).status).toBe(429);
		expect(db.writes).toBe(w); // refusals don't write
		expect((await createLink(db, { token: tok(99), session: SESSION }, { ip: 'y', now: T0 })).status).toBe(200);
		expect((await createLink(db, { token: tok(98), session: SESSION }, { ip: 'x', now: T0 + DAY })).status).toBe(200);
		expect((await createLink(db, { token: 'a'.repeat(MAX_TOKEN + 1) }, { now: T0 })).status).toBe(413);
		expect((await createLink(db, { token: 'bad token!' }, { now: T0 })).status).toBe(400);
		expect((await createLink(db, {}, { now: T0 })).status).toBe(400);
	});

	it('per-minute limiter', async () => {
		const db = fakeD1();
		const limiter = new RateLimit(2);
		const s = [] as number[];
		for (let i = 0; i < 3; i++) s.push((await createLink(db, { token: tok(i + 1) }, { ip: 'z', now: T0, limiter })).status);
		expect(s).toEqual([200, 200, 429]);
		expect(limiter.allow('z', T0 + 61_000)).toBe(true);
	});

	it('legacy KV links still open; paths parse', async () => {
		const kv = { get: async (k: string) => (k === 'g:abcdefg' ? 'N4Igold' : null) };
		expect(await legacyToken(kv, 'abcdefg')).toBe('N4Igold');
		expect(await legacyToken(kv, 'zzzzzzz')).toBeNull();
		expect(await legacyToken(undefined, 'abcdefg')).toBeNull();
		expect(shortIdFromPath('/g/abc1234')).toBe('abc1234');
		expect(shortIdFromPath('/g/abc1234/')).toBe('abc1234');
		expect(shortIdFromPath('/g/ab')).toBeNull();
		expect(shortIdFromPath('/x/abc1234')).toBeNull();
	});
});

/* The client against the real handlers. */
function server(db: D1Like) {
	const calls: string[] = [];
	const f = (async (url: string, init?: RequestInit) => {
		const path = url.replace('https://b.test', '');
		const body = JSON.parse(String(init?.body ?? '{}'));
		calls.push(`${init?.method} ${path}`);
		const m = path.match(/^\/api\/share\/(\w+)$/);
		const r = m ? await updateLink(db, m[1], body, { ip: 'c' }) : await createLink(db, body, { ip: 'c' });
		return new Response(JSON.stringify(r.body), { status: r.status });
	}) as unknown as typeof fetch;
	return { f, calls };
}
function mem() {
	const m = new Map<string, string>();
	return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe('ShortLinker (client)', () => {
	it('one link per session: copy, edit+copy updates, unchanged copy sends nothing', async () => {
		const db = fakeD1();
		const { f, calls } = server(db);
		const store = mem();
		const l = new ShortLinker('https://b.test', store, f);
		const u1 = await l.get(tok(3));
		expect(u1).toMatch(/^https:\/\/b\.test\/g\/\w+$/);
		expect(await l.get(tok(3))).toBe(u1);
		expect(calls).toEqual(['POST /api/share']);
		const u2 = await l.get(tok(4));
		expect(u2).toBe(u1);
		expect(calls[1]).toMatch(/^PUT \/api\/share\/\w+$/);
		// spam-copying the same gift: no more requests
		await Promise.all([l.get(tok(4)), l.get(tok(4)), l.get(tok(4))]);
		expect(calls.length).toBe(2);
		// a reload in the same tab keeps the same link
		const l2 = new ShortLinker('https://b.test', store, f);
		expect(l2.known(tok(4))).toBe(u1);
		expect(await l2.get(tok(5))).toBe(u1);
		expect(db.raw.prepare('SELECT COUNT(*) AS n FROM links').get()).toEqual({ n: 1 });
	});

	it('concurrent copies of a new gift share one request', async () => {
		const db = fakeD1();
		const { f, calls } = server(db);
		const l = new ShortLinker('https://b.test', mem(), f);
		const [a, b] = await Promise.all([l.get(tok(3)), l.get(tok(3))]);
		expect(a).toBe(b);
		expect(calls.length).toBe(1);
	});

	it('falls back (null) on network errors and limits; starts fresh when the link expired', async () => {
		const down = new ShortLinker('https://b.test', mem(), (async () => {
			throw new Error('offline');
		}) as unknown as typeof fetch);
		expect(await down.get(tok(3))).toBeNull();
		const limited = new ShortLinker('https://b.test', mem(), (async () => new Response('{"error":"daily limit"}', { status: 429 })) as unknown as typeof fetch);
		expect(await limited.get(tok(3))).toBeNull();
		expect(await limited.get('not a token!')).toBeNull();
		const db = fakeD1();
		const { f, calls } = server(db);
		const l = new ShortLinker('https://b.test', mem(), f);
		const u1 = await l.get(tok(3));
		db.raw.exec('DELETE FROM links');
		const u2 = await l.get(tok(4));
		expect(u2).not.toBeNull();
		expect(u2).not.toBe(u1);
		expect(calls.map((c) => c.split(' ')[0])).toEqual(['POST', 'PUT', 'POST']);
	});

	it('fetchShortToken maps statuses', async () => {
		const ok = (async () => new Response('{"token":"N4Igabc"}')) as unknown as typeof fetch;
		const gone = (async () => new Response('{}', { status: 404 })) as unknown as typeof fetch;
		const err = (async () => new Response('', { status: 500 })) as unknown as typeof fetch;
		expect(await fetchShortToken('abc1234', ok)).toBe('N4Igabc');
		expect(await fetchShortToken('abc1234', gone)).toBe('expired');
		expect(await fetchShortToken('abc1234', err)).toBeNull();
	});
});
