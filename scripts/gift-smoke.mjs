// Gift page functional smoke test (no screenshots): runs the opening
// sequence on desktop and mobile, records phases, frame times, requests,
// console errors and horizontal overflow.  node scripts/gift-smoke.mjs <token>
import { preview } from 'vite';
import { chromium } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const token = process.argv[2] ? fs.readFileSync(process.argv[2], 'utf8').trim() : '';
const port = 4193;
const server = await preview({ root, preview: { port, host: '127.0.0.1', strictPort: true } });
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const errors = [];

async function run(label, viewport, mobile, extra = '', tok = token, reducedMotion = 'no-preference') {
	const ctx = await browser.newContext({ viewport, deviceScaleFactor: mobile ? 2 : 1, hasTouch: mobile, isMobile: mobile, reducedMotion });
	const page = await ctx.newPage();
	const reqs = [];
	page.on('request', (r) => reqs.push(r.url()));
	page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
	page.on('console', (m) => m.type() === 'error' && errors.push(`${label}: ${m.text()}`));
	await page.goto(`${base}/${extra}#/gift/${tok}`, { waitUntil: 'networkidle' });
	await page.evaluate(() => document.fonts.ready);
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
	const phases = [];
	const ph = async () => phases.push(await page.evaluate(() => document.querySelector('.page')?.getAttribute('data-phase')));
	await ph();
	if (await page.locator('.seal-cta').count()) {
		await page.waitForTimeout(600);
		if (mobile) await page.locator('.seal-cta').tap();
		else await page.locator('.seal-cta').click();
	}
	for (let i = 0; i < (mobile ? 36 : 26); i++) {
		await page.waitForTimeout(500);
		const p = await page.evaluate(() => document.querySelector('.page')?.getAttribute('data-phase'));
		if (phases[phases.length - 1] !== p) phases.push(p);
		if (!mobile && i === 10) await page.mouse.move(viewport.width * 0.7, viewport.height * 0.5, { steps: 8 });
	}
	const ft = await page.evaluate(() => window.__ft.slice(5));
	ft.sort((a, b) => a - b);
	const pct = (q) => ft[Math.floor(ft.length * q)]?.toFixed(1);
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	const keep = await page.locator('.keep.shown').count();
	const audio = reqs.filter((u) => /music\//.test(u)).map((u) => u.replace(base, ''));
	const foreign = reqs.filter((u) => !u.startsWith(base) && !u.startsWith('data:'));
	const letterChars = await page.evaluate(() => document.querySelectorAll('[data-g]').length);
	console.log(label, JSON.stringify({ phases, frames: ft.length, p50: pct(0.5), p95: pct(0.95), p99: pct(0.99), overflow, keep, audio, foreign, letterChars }));
	if (keep) {
		await page.locator('.actions button', { hasText: 'Replay' }).click();
		await page.waitForTimeout(6500);
		console.log(label, 'after replay phase', await page.evaluate(() => document.querySelector('.page')?.getAttribute('data-phase')));
	}
	await ctx.close();
}

await run('desktop', { width: 1440, height: 900 }, false);
await run('mobile', { width: 390, height: 844 }, true);
await run('desktop-open1', { width: 1280, height: 800 }, false, '?open=1');
await run('reduced', { width: 1280, height: 800 }, false, '', token, 'reduce');
if (process.argv[3]) await run('plain', { width: 1024, height: 700 }, false, '', fs.readFileSync(process.argv[3], 'utf8').trim());
await run('broken', { width: 800, height: 600 }, false, '', 'garbage');
console.log('errors', JSON.stringify(errors, null, 1));
await browser.close();
server.httpServer.close();
