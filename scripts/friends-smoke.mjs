// Little friends smoke: add snail, dragonfly, firefly; draw a crawler and a flyer from presets; reload and confirm they persist; open the gift preview and confirm critters render there.
// Needs a dev server: npx vite --port 5179   then: node scripts/friends-smoke.mjs [url]   (SHOTS=dir for screenshots)
import { chromium } from 'playwright';

const base = (process.argv[2] || 'http://localhost:5179').replace(/\/$/, '');
const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'msedge' }));
const errors = [];
const out = {};
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(`${base}/?studio&intro=done#/`, { waitUntil: 'networkidle' });
await page.waitForTimeout(2500);
page.setDefaultTimeout(6000);
const dir = process.env.SHOTS || '.';
const draft = () => page.evaluate(() => JSON.parse(localStorage.getItem('bloom-txt:draft') || '{}'));
const ids = async () => ((await draft()).critters ?? []).map((c) => (c.id === 'custom' ? `custom:${c.custom.motion}` : c.id));

const sur = page.getByRole('button', { name: /surprise/i }).first();
if (await sur.count()) await sur.click();
await page.waitForTimeout(9000);

// Start from an empty friend list.
for (let i = 0; i < 8; i++) {
	const rm = page.getByRole('button', { name: /^Remove /i }).last();
	if (!(await rm.count())) break;
	await rm.click().catch(() => {});
}
await page.waitForTimeout(400);

// 1. Presets.
for (const name of ['Snail', 'Dragonfly', 'Firefly']) await page.locator('.pick', { hasText: name }).first().click();
await page.waitForTimeout(600);
out.presets = await ids();
await page.locator('.friends').scrollIntoViewIfNeeded();
await page.screenshot({ path: `${dir}/friends-1-picker.png` });

// 2. Draw a crawler and a flyer from presets.
await page.locator('.friends button.draw').click();
await page.waitForTimeout(600);
out.sketchOpen = await page.locator('[aria-labelledby="friend-title"]').count();
await page.getByRole('button', { name: 'Bug', exact: true }).click();
await page.getByRole('button', { name: 'Crawls', exact: true }).click();
await page.locator('input.name').fill('Spot');
await page.waitForTimeout(500);
await page.screenshot({ path: `${dir}/friends-2-sketch-crawl.png` });
await page.getByRole('button', { name: /add it/i }).click();
await page.waitForTimeout(500);
await page.locator('.friends button.draw').click();
await page.getByRole('button', { name: 'Bird', exact: true }).click();
await page.getByRole('button', { name: 'Flies', exact: true }).click();
await page.locator('input.name').fill('Wren');
await page.screenshot({ path: `${dir}/friends-3-sketch-fly.png` });
await page.getByRole('button', { name: /add it/i }).click();
await page.waitForTimeout(1500);
out.afterDraw = await ids();
out.names = await page.locator('.bunch .name').allTextContents();
out.drawDisabledAtTwoDesigns = await page.locator('.friends button.draw').isDisabled();
await page.locator('.friends').scrollIntoViewIfNeeded();
await page.screenshot({ path: `${dir}/friends-4-bunch.png` });

// 3. Reload: the draft keeps them.
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(3000);
out.afterReload = await ids();
await page.screenshot({ path: `${dir}/friends-5-reload.png` });

// 4. Gift preview: critters render on the reveal route.
await page.locator('button', { hasText: /^\s*(04)?\s*Send\s*$/ }).first().click();
await page.waitForTimeout(400);
await page.getByRole('button', { name: /preview gift/i }).click();
await page.waitForTimeout(500);
out.route = await page.evaluate(() => location.hash.slice(0, 12));
await page.getByText(/break the seal/i).first().click();
await page.waitForTimeout(14000);
await page.screenshot({ path: `${dir}/friends-6-gift.png` });
await page.waitForTimeout(4000);
await page.screenshot({ path: `${dir}/friends-7-gift.png` });
out.giftCanvas = await page.locator('canvas').count();

console.log(JSON.stringify(out, null, 1));
console.log('errors:', errors.length ? errors : 'none');
await browser.close();
