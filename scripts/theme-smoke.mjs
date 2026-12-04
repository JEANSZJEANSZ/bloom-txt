// Receiver theme smoke (no screenshots): page/letter colours and contrast per backdrop.
import { preview } from 'vite';
import { chromium } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const server = await preview({ root, preview: { port: 4197, host: '127.0.0.1', strictPort: true } });
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await chromium.launch();
const errors = [];
for (const f of process.argv.slice(2)) {
	const tok = fs.readFileSync(f, 'utf8').trim();
	const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
	page.on('pageerror', (e) => errors.push(`${f}: ${e.message}`));
	page.on('console', (m) => m.type() === 'error' && errors.push(`${f}: ${m.text()}`));
	await page.goto(`${base}/?open=1#/gift/${tok}`);
	await page.waitForTimeout(9000);
	const r = await page.evaluate(() => {
		const lum = (c) => {
			const m = c.match(/[\d.]+/g).map(Number);
			const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
			return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]);
		};
		const cr = (a, b) => { const x = lum(a), y = lum(b); return +((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)).toFixed(2); };
		const pg = document.querySelector('.page');
		const L = document.querySelector('.letter');
		const st = document.querySelector('.stage');
		const ps = getComputedStyle(pg);
		const out = { themed: pg.classList.contains('themed'), pageVar: ps.getPropertyValue('--pg-bg').trim(), body: getComputedStyle(document.body).backgroundColor };
		if (L) { const ls = getComputedStyle(L); out.letter = [ls.backgroundColor, ls.color, cr(ls.backgroundColor, ls.color)]; }
		if (st) out.stageBorder = getComputedStyle(st).borderTopColor + ' ' + getComputedStyle(st).borderTopWidth;
		const t = document.querySelector('h1, .title');
		if (t && out.pageVar) out.title = [getComputedStyle(t).color, cr(getComputedStyle(t).color, ps.getPropertyValue('--pg-bg').trim().startsWith('#') ? 'rgb(' + ps.getPropertyValue('--pg-bg').trim().slice(1).match(/../g).map((h) => parseInt(h, 16)).join(',') + ')' : 'rgb(0,0,0)')];
		return out;
	});
	console.log(path.basename(f), JSON.stringify(r));
	await page.close();
}
console.log('errors', errors);
await browser.close();
server.httpServer.close();
