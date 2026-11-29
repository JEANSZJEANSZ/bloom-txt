// Studio smoke test: layout, drag-in, select, sketch → 3D, overflow. Screenshots to argv[2].
import { preview } from 'vite';
import { chromium } from 'playwright';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = process.argv[2] || '/tmp';
const port = 4191;
const server = await preview({ root, preview: { port, host: '127.0.0.1', strictPort: true } });
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await chromium.launch();
const errors = [];

async function run(label, viewport, mobile) {
	const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, hasTouch: mobile, isMobile: mobile });
	const page = await ctx.newPage();
	page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
	page.on('console', (m) => m.type() === 'error' && errors.push(`${label}: ${m.text()}`));
	await page.goto(`${base}/?studio&intro=done#/`, { waitUntil: 'networkidle' });
	await page.evaluate(() => document.fonts.ready);
	await page.waitForTimeout(700);
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	const stage = await page.locator('.studio-stage').boundingBox();
	const canvas = await page.locator('.studio-stage canvas').boundingBox();
	const cw = await page.locator('.studio-stage canvas').evaluate((c) => [c.width, c.height]);
	console.log(label, 'overflow', overflow, 'stage', stage, 'canvas', canvas, 'backing', cw);
	await page.screenshot({ path: `${out}/${label}-studio.png` });

	if (!mobile) {
		// Drag a seed packet onto the stage.
		const before = await page.locator('.stems button').count();
		const packet = page.locator('.packet:not(.draw)').nth(2);
		const pb = await packet.boundingBox();
		await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
		await page.mouse.down();
		for (let i = 1; i <= 12; i++) await page.mouse.move(pb.x + pb.width / 2 + i * 10, pb.y - i * 30);
		await page.waitForTimeout(120);
		await page.mouse.up();
		await page.waitForTimeout(500);
		const after = await page.locator('.stems button').count();
		console.log(label, 'drag-add stems', before, '→', after, 'inspector', await page.locator('.inspector .card').count());
		await page.screenshot({ path: `${out}/${label}-added.png` });
		// Undo via keyboard
		await page.keyboard.press('Control+z');
		await page.waitForTimeout(200);
		console.log(label, 'after undo stems', await page.locator('.stems button').count());
		await page.keyboard.press('Control+Shift+z');
		await page.waitForTimeout(200);
		console.log(label, 'after redo stems', await page.locator('.stems button').count());
		// Click a flower head on the stage via selection then move it
		await page.keyboard.press('.');
		await page.waitForTimeout(200);
		await page.keyboard.press('ArrowLeft');
		await page.keyboard.press('+');
		await page.waitForTimeout(300);
		const sel = await page.evaluate(() => JSON.parse(localStorage.getItem('bloom-txt:draft')).flowers[0].t);
		console.log(label, 'nudged t', JSON.stringify(sel));
		// Click on stage centre (pick)
		await page.keyboard.press('Escape');
		const sb = await page.locator('.studio-stage').boundingBox();
		let picked = -1;
		for (const [fx, fy] of [[0.5, 0.35], [0.45, 0.3], [0.55, 0.4], [0.5, 0.25]]) {
			await page.mouse.click(sb.x + sb.width * fx, sb.y + sb.height * fy);
			await page.waitForTimeout(150);
			if (await page.locator('.inspector .card').count()) {
				picked = 1;
				break;
			}
		}
		console.log(label, 'stage click picked', picked);
		await page.locator('.drawer .tabs button').nth(0).click();
		await page.locator('.bgp .swatches button').nth(8).click(); // paper
		await page.waitForTimeout(400);
		await page.screenshot({ path: `${out}/${label}-paper.png` });
		await page.keyboard.press('?');
		await page.waitForTimeout(300);
		await page.screenshot({ path: `${out}/${label}-cheats.png` });
		await page.keyboard.press('Escape');
	}

	// Sketchbook: template + a free stroke, then add.
	await page.locator(mobile ? '.tools .draw-btn' : '.tools .draw-btn').click();
	await page.waitForTimeout(300);
	const pad = await page.locator('.pad').boundingBox();
	const cx = pad.x + pad.width / 2;
	const cy = pad.y + pad.height / 2;
	if (mobile) {
		await page.locator('.tpl button').nth(1).click();
	} else {
		await page.mouse.move(cx, cy);
		await page.mouse.down();
		for (let i = 0; i <= 40; i++) {
			const t = (i / 40) * Math.PI * 2;
			await page.mouse.move(cx + Math.sin(t) * Math.sin(t / 2) * pad.width * 0.14, cy - (0.5 - 0.5 * Math.cos(t)) * pad.height * 0.44);
		}
		await page.mouse.up();
	}
	await page.waitForTimeout(900);
	await page.screenshot({ path: `${out}/${label}-sketch.png` });
	await page.locator('.add').click();
	await page.waitForTimeout(800);
	const draftT = await page.evaluate(() => {
		const d = JSON.parse(localStorage.getItem('bloom-txt:draft'));
		return { customs: d.flowers.filter((f) => f.custom).length, sketches: d.sketches.length, bg: d.bg };
	});
	console.log(label, 'after sketch', JSON.stringify(draftT));
	await page.screenshot({ path: `${out}/${label}-custom.png` });
	if (mobile) {
		await page.locator('.sheet .tabs button').nth(3).click();
		await page.waitForTimeout(300);
		await page.screenshot({ path: `${out}/${label}-sheet.png` });
	}
	const overflow2 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	console.log(label, 'overflow end', overflow2);
	await ctx.close();
}

await run('desk', { width: 1440, height: 900 }, false);
await run('phone', { width: 390, height: 844 }, true);
console.log('ERRORS', JSON.stringify(errors));
await browser.close();
server.httpServer.close();
