import { describe, expect, it } from 'vitest';
import {
	base62,
	fetchShortToken,
	ID_RE,
	idCandidates,
	lookupToken,
	MAX_TOKEN,
	RateLimit,
	randomId,
	REFRESH_AFTER,
	requestShortLink,
	shareToken,
	SHORT_TTL,
	shortIdFromPath,
	type KVLike,
} from './shortlink';
import worker from '../../worker/index';
import { encodeGift } from './share';
import { sampleGift } from './defaults';

class FakeKV implements KVLike {
	m = new Map<string, { value: string; metadata: unknown; ttl?: number }>();
	puts = 0;
	async getWithMetadata<M>(k: string) {
		const e = this.m.get(k);
		return { value: e?.value ?? null, metadata: (e?.metadata ?? null) as M | null };
	}
	async put(k: string, value: string, o?: { expirationTtl?: number; metadata?: unknown }) {
		this.puts++;
		this.m.set(k, { value, metadata: o?.metadata, ttl: o?.expirationTtl });
	}
}

const TOKEN = encodeGift(sampleGift());

describe('ids', () => {
	it('base62 is deterministic, fixed length and url-safe', () => {
		const b = new Uint8Array([1, 2, 3, 250, 255, 7, 9, 11]);
		expect(base62(b, 7)).toBe(base62(b, 7));
		expect(base62(b, 7)).toMatch(/^[0-9A-Za-z]{7}$/);
		expect(base62(new Uint8Array([0]), 6)).toBe('000000');
		expect(randomId()).toMatch(ID_RE);
	});
	it('same token → same candidates; different token → different', async () => {
		const a = await idCandidates(TOKEN);
		expect(a).toEqual(await idCandidates(TOKEN));
		expect(a[0]).not.toBe((await idCandidates(TOKEN + 'x'))[0]);
		expect(a.map((x) => x.length)).toEqual([7, 8, 9, 10]);
	});
	it('reads /g/<id> paths only', () => {
		expect(shortIdFromPath('/g/Ab3dE9x')).toBe('Ab3dE9x');
		expect(shortIdFromPath('/g/Ab3dE9x/')).toBe('Ab3dE9x');
		expect(shortIdFromPath('/g/ab')).toBeNull();
		expect(shortIdFromPath('/x/Ab3dE9x')).toBeNull();
	});
});

describe('share / lookup handlers', () => {
	it('stores with a 1-year TTL and dedupes by content', async () => {
		const kv = new FakeKV();
		const a = await shareToken(kv, TOKEN, { now: 1000 });
		expect(a.status).toBe(200);
		expect(a.body.id).toMatch(/^[0-9A-Za-z]{7}$/);
		expect(kv.m.get(`g:${a.body.id}`)?.ttl).toBe(SHORT_TTL);
		const b = await shareToken(kv, TOKEN, { now: 2000 });
		expect(b.body.id).toBe(a.body.id);
		expect(kv.puts).toBe(1); // fresh dedupe hit: no rewrite
		await shareToken(kv, TOKEN, { now: 1000 + REFRESH_AFTER + 1 });
		expect(kv.puts).toBe(2); // old hit: renews the year
		expect(await lookupToken(kv, a.body.id!)).toBe(TOKEN);
		expect(await lookupToken(kv, 'nope00')).toBeNull();
		expect(await lookupToken(kv, '../etc')).toBeNull();
	});
	it('handles a collision by growing the id', async () => {
		const kv = new FakeKV();
		const [c7, c8] = await idCandidates(TOKEN);
		await kv.put(`g:${c7}`, 'someoneElse');
		const r = await shareToken(kv, TOKEN);
		expect(r.body.id).toBe(c8);
	});
	it('validates size, charset and rate', async () => {
		const kv = new FakeKV();
		expect((await shareToken(kv, '')).status).toBe(400);
		expect((await shareToken(kv, 'a b<')).status).toBe(400);
		expect((await shareToken(kv, 'a'.repeat(MAX_TOKEN + 1))).status).toBe(413);
		const lim = new RateLimit(2);
		expect((await shareToken(kv, 'aa', { ip: '1', limiter: lim, now: 0 })).status).toBe(200);
		expect((await shareToken(kv, 'ab', { ip: '1', limiter: lim, now: 1 })).status).toBe(200);
		expect((await shareToken(kv, 'ac', { ip: '1', limiter: lim, now: 2 })).status).toBe(429);
		expect((await shareToken(kv, 'ad', { ip: '2', limiter: lim, now: 3 })).status).toBe(200);
		expect((await shareToken(kv, 'ae', { ip: '1', limiter: lim, now: 61000 })).status).toBe(200);
	});
});

describe('worker routes', () => {
	const env = () => {
		const kv = new FakeKV();
		return { kv, env: { LINKS: kv, ASSETS: { fetch: async () => new Response('<html></html>') } } };
	};
	it('POST /api/share → id, GET /api/g/<id> → token, unknown → 404', async () => {
		const { env: e } = env();
		const r = await worker.fetch(new Request('https://x.test/api/share', { method: 'POST', body: JSON.stringify({ token: TOKEN }) }), e as never);
		expect(r.status).toBe(200);
		const { id } = (await r.json()) as { id: string };
		const g = await worker.fetch(new Request(`https://x.test/api/g/${id}`), e as never);
		expect(((await g.json()) as { token: string }).token).toBe(TOKEN);
		expect((await worker.fetch(new Request('https://x.test/api/g/zzzzzzz'), e as never)).status).toBe(404);
		expect((await worker.fetch(new Request('https://x.test/api/share'), e as never)).status).toBe(405);
		expect((await worker.fetch(new Request('https://x.test/api/share', { method: 'POST', body: '{' }), e as never)).status).toBe(400);
		expect(await (await worker.fetch(new Request('https://x.test/anything'), e as never)).text()).toBe('<html></html>');
	});
});

describe('client side + fallback', () => {
	it('returns the short url, or null on any failure (caller keeps the long link)', async () => {
		const ok = (async () => new Response(JSON.stringify({ id: 'Ab3dE9x' }), { status: 200 })) as unknown as typeof fetch;
		expect(await requestShortLink(TOKEN, 'https://b.test', ok)).toBe('https://b.test/g/Ab3dE9x');
		const down = (async () => new Response('nope', { status: 500 })) as unknown as typeof fetch;
		expect(await requestShortLink(TOKEN, 'https://b.test', down)).toBeNull();
		const boom = (async () => {
			throw new Error('offline');
		}) as unknown as typeof fetch;
		expect(await requestShortLink(TOKEN, 'https://b.test', boom)).toBeNull();
		const weird = (async () => new Response(JSON.stringify({ id: '../x' }))) as unknown as typeof fetch;
		expect(await requestShortLink(TOKEN, 'https://b.test', weird)).toBeNull();
		const hang = ((_: unknown, o: { signal?: AbortSignal }) =>
			new Promise((_r, rej) => o.signal?.addEventListener('abort', () => rej(new Error('abort'))))) as unknown as typeof fetch;
		expect(await requestShortLink(TOKEN, 'https://b.test', hang, 30)).toBeNull();
	});
	it('reads a token back, flags expired links', async () => {
		const ok = (async () => new Response(JSON.stringify({ token: TOKEN }))) as unknown as typeof fetch;
		expect(await fetchShortToken('Ab3dE9x', ok)).toBe(TOKEN);
		const gone = (async () => new Response('{}', { status: 404 })) as unknown as typeof fetch;
		expect(await fetchShortToken('Ab3dE9x', gone)).toBe('expired');
	});
});
