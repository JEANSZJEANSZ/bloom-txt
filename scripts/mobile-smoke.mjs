// Phone / tablet functional audit (no screenshots): Playwright device
// emulation with touch, mobile UA and DPR 2–3. Measures overflow, whether the
// bouquet is centred and fully visible during the bloom, the letter fits, tap
// targets, modal fit, and frame times under 4× CPU throttling.
//   node scripts/mobile-smoke.mjs /tmp/gift-token.txt [/tmp/gift-yt.txt]
import { preview } from 'vite';
import { chromium, devices } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const token = fs.readFileSync(process.argv[2], 'utf8').trim();
const ytToken = process.argv[3] ? fs.readFileSync(process.argv[3], 'utf8').trim() : '';
const port = 4195;
const server = await preview({ root, preview: { port, host: '127.0.0.1', strictPort: true } });
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const errors = [];

const DEV = {
	'iphone-13': devices['iPhone 13'],
	'android-small': { ...devices['Galaxy S9+'], viewport: { width: 360, height: 740 }, deviceScaleFactor: 3 },
	'iphone-land': devices['iPhone 13 landscape'],
	'ipad-portrait': { ...devices['iPad Pro 11'], viewport: { width: 820, height: 1180 } },
	'ipad-land': { ...devices['iPad Pro 11 landscape'], viewport: { width: 1180, height: 820 } },
};

async function smallTargets(page, sel) {
	return page.evaluate((sel) => {
		const out = [];
		for (const el of document.querySelectorAll(sel)) {
			const r = el.getBoundingClientRect();
			const cs = getComputedStyle(el);
			if (!r.width || !r.height || cs.visibility === 'hidden' || cs.display === 'none' || el.closest('[aria-hidden="true"]')) continue;
			if (r.bottom < 0 || r.top > innerHeight * 3) continue;
			if (Math.min(r.width, r.height) < 40) out.push(`${(el.getAttribute('aria-label') || el.textContent || el.className).trim().slice(0, 24)} ${Math.round(r.width)}x${Math.round(r.height)}`);
		}
		return out.slice(0, 14);
	}, sel);
}

async function receiver(label, dev, tok, throttle = false) {
	const ctx = await browser.newContext({ ...dev });
	const page = await ctx.newPage();
	page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
	page.on('console', (m) => m.type() === 'error' && !/youtube|ERR_|net::|Failed to load resource/i.test(m.text()) && errors.push(`${label}: ${m.text()}`));
	if (throttle) {
		const cdp = await ctx.newCDPSession(page);
		await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
	}
	await page.goto(`${base}/#/gift/${tok}`, { waitUntil: 'domcontentloaded' });
	await page.waitForTimeout(1500);
	await page.evaluate(() => {
		window.__ft = [];
		let last = performance.now();
		const f = (t) => {
			window.__ft.push(t - last);
			last = t;
			requestAnimationFrame(f);
		};
		requestAnimationFrame(f);
	});
	const gate = await page.evaluate(() => {
		const b = document.querySelector('.seal-cta')?.getBoundingClientRect();
		const e = document.querySelector('.env')?.getBoundingClientRect();
		return { cta: b && [Math.round(b.width), Math.round(b.height), Math.round(b.bottom)], env: e && [Math.round(e.width), Math.round(e.height)], vh: innerHeight };
	});
	await page.locator('.seal-cta').tap();
	let bloom = null;
	let letter = null;
	for (let i = 0; i < 60; i++) {
		await page.waitForTimeout(400);
		const st = await page.evaluate(() => {
			const ph = document.querySelector('.page')?.getAttribute('data-phase');
			const bar = document.querySelector('.top')?.getBoundingClientRect().height ?? 0;
			const vh = window.visualViewport?.height ?? innerHeight;
			const r = (s) => {
				const b = document.querySelector(s)?.getBoundingClientRect();
				return b ? { top: Math.round(b.top), bottom: Math.round(b.bottom), h: Math.round(b.height) } : null;
			};
			return { ph, bar: Math.round(bar), vh: Math.round(vh), stage: r('.stage-sec'), letter: r('.letter-sec'), card: r('.letter-sec article') };
		});
		if (st.ph === 'bloom' && !bloom) {
			await page.waitForTimeout(700);
			bloom = await page.evaluate(() => {
				const b = document.querySelector('.stage-sec').getBoundingClientRect();
				const bar = document.querySelector('.top')?.getBoundingClientRect().height ?? 0;
				const vh = innerHeight;
				return { top: Math.round(b.top), bottom: Math.round(b.bottom), bar: Math.round(bar), vh, visible: b.top >= bar - 2 && b.bottom <= vh + 2, centreOff: Math.round((b.top + b.bottom) / 2 - (bar + vh) / 2) };
			});
		}
		if (st.ph === 'letter' && !letter) {
			await page.waitForTimeout(1400);
			letter = await page.evaluate(() => {
				const a = document.querySelector('.letter-sec article')?.getBoundingClientRect();
				const ink = document.querySelector('.letter-sec .ink');
				const fsz = ink ? parseFloat(getComputedStyle(ink).fontSize) : 0;
				return a ? { top: Math.round(a.top), bottom: Math.round(a.bottom), vh: innerHeight, w: Math.round(a.width), vw: innerWidth, font: fsz, topVisible: a.top >= 0 && a.top < innerHeight } : null;
			});
		}
		if (st.ph === 'keep') break;
	}
	const ft = (await page.evaluate(() => window.__ft.slice(5))).sort((a, b) => a - b);
	const pct = (q) => ft[Math.floor(ft.length * q)]?.toFixed(1);
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	const phase = await page.evaluate(() => document.querySelector('.page')?.getAttribute('data-phase'));
	const small = await smallTargets(page, '.keep button, .keep a, .top button, .vid button, .deck button, .skip');
	const yt = await page.evaluate(() => {
		const deck = document.querySelector('.deck');
		if (!deck) return null;
		const d = deck.getBoundingClientRect();
		const f = document.querySelector('.deck iframe');
		const fr = f?.getBoundingClientRect();
		const hostCs = f ? getComputedStyle(f.parentElement) : null;
		return {
			deck: [Math.round(d.width), Math.round(d.height)],
			iframe: fr ? [Math.round(fr.width), Math.round(fr.height), hostCs.opacity, hostCs.pointerEvents, hostCs.display, hostCs.position] : null,
			title: document.querySelector('.deck .title')?.textContent,
			artist: document.querySelector('.deck .artist')?.textContent,
			tape: document.querySelector('.deck .tape')?.textContent?.replace(/\s+/g, ' '),
		};
	});
	const safe = await page.evaluate(() => getComputedStyle(document.querySelector('.top')).paddingTop);
	console.log(label, JSON.stringify({ gate, bloom, letter, phase, overflow, p50: pct(0.5), p95: pct(0.95), small, yt, topPad: safe }));
	await ctx.close();
}

async function maker(label, dev) {
	const ctx = await browser.newContext({ ...dev });
	const page = await ctx.newPage();
	page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
	page.on('console', (m) => m.type() === 'error' && errors.push(`${label}: ${m.text()}`));
	await page.goto(`${base}/?studio&intro=done#/`, { waitUntil: 'networkidle' });
	await page.waitForTimeout(900);
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	const small = await smallTargets(page, '.hud button, .sheet button, .tabs button, .chap button');
	// Letter tab
	const tabs = await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => /letter/i.test(b.textContent || '')).map((b) => b.textContent.trim()).slice(0, 4));
	const letterTab = page.locator('button', { hasText: /letter/i }).first();
	let letterInfo = null;
	if (await letterTab.count()) {
		const sheetHandle = page.locator('.handle');
		if (await sheetHandle.count()) await sheetHandle.first().tap().catch(() => {});
		await letterTab.tap().catch(() => {});
		await page.waitForTimeout(400);
		letterInfo = await page.evaluate(() => {
			const ed = document.querySelector('.editor');
			if (!ed) return null;
			const ins = [...ed.querySelectorAll('input, textarea')].map((i) => [Math.round(i.getBoundingClientRect().height), parseFloat(getComputedStyle(i).fontSize)]);
			const btns = [...ed.querySelectorAll('button')].map((b) => Math.round(b.getBoundingClientRect().height));
			return { inputs: ins, minBtn: Math.min(...btns), overflowX: ed.scrollWidth - ed.clientWidth };
		});
	}
	// Bow modal fit
	await page.goto(`${base}/?studio&intro=done#/`, { waitUntil: 'networkidle' });
	await page.waitForTimeout(600);
	// Select a flower: where does the edit card go?
	let card = null;
	const pickBtn = page.locator('.stems button').first();
	if (await pickBtn.count()) {
		await pickBtn.click({ force: true }).catch(() => {});
		await page.waitForTimeout(500);
		card = await page.evaluate(() => {
			const i = document.querySelector('.inspector');
			const c = i?.querySelector('.card')?.getBoundingClientRect();
			const st = document.querySelector('.studio-stage')?.getBoundingClientRect();
			return c && st ? { side: i.dataset.side, vis: getComputedStyle(i).visibility, card: [Math.round(c.left), Math.round(c.top), Math.round(c.right), Math.round(c.bottom)], stage: [Math.round(st.left), Math.round(st.top), Math.round(st.right), Math.round(st.bottom)] } : null;
		});
	}
	const sheetH = page.locator('.handle');
	if (await sheetH.count()) await sheetH.first().click({ force: true }).catch(() => {});
	await page.waitForTimeout(300);
	const modal = await page.evaluate(async () => {
		const btn = [...document.querySelectorAll('.opts button')].find((b) => /draw|drawn|your own/i.test(b.textContent || ''));
		return btn ? btn.textContent.trim() : null;
	});
	let bowFit = null;
	if (modal) {
		await page.locator('.opts button', { hasText: modal }).first().click({ force: true }).catch(() => {});
		await page.waitForTimeout(600);
		bowFit = await page.evaluate(() => {
			const d = document.querySelector('.book') ?? document.querySelector('[role="dialog"]');
			if (!d) return 'no dialog';
			const r = d.getBoundingClientRect();
			const pad = document.querySelector('.book canvas')?.getBoundingClientRect();
			return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom), vw: innerWidth, vh: innerHeight, scroll: d.scrollHeight > d.clientHeight + 2, pad: pad && [Math.round(pad.width), Math.round(pad.height)] };
		});
	}
	// Flower-draw modal
	await page.goto(`${base}/?studio&intro=done#/`, { waitUntil: 'networkidle' });
	await page.waitForTimeout(600);
	let flowerFit = null;
	const drawBtn = page.locator('.draw-btn, .packet.draw').first();
	if (await drawBtn.count()) {
		await drawBtn.click({ force: true }).catch(() => {});
		await page.waitForTimeout(700);
		flowerFit = await page.evaluate(() => {
			const d = document.querySelector('[role="dialog"]');
			if (!d) return 'no dialog';
			const r = d.getBoundingClientRect();
			return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom), vw: innerWidth, vh: innerHeight };
		});
	}
	console.log(label, 'maker', JSON.stringify({ overflow, small, tabs, letterInfo, card, bowBtn: modal, bowFit, flowerFit }));
	await ctx.close();
}

const only = process.env.ONLY;
for (const [name, dev] of Object.entries(DEV)) {
	if (only && !name.includes(only)) continue;
	await receiver(`${name}`, dev, token);
	await maker(name, dev);
}
await receiver('iphone-13-cpu4x', DEV['iphone-13'], token, true);
if (ytToken) await receiver('iphone-13-youtube', DEV['iphone-13'], ytToken);
console.log('errors', JSON.stringify(errors, null, 1));
await browser.close();
server.httpServer.close();
