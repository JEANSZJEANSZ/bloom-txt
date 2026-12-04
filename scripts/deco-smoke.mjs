// Decoration smoke: a gift tag dragged far has no string back to the bouquet; draw a charm from a preset, add it, move it, reload and confirm it persists.
// Needs a dev server: npx vite --port 5179   then: node scripts/deco-smoke.mjs [url]   (SHOTS=dir for screenshots)
import { chromium } from 'playwright';

const base = (process.argv[2] || 'http://localhost:5179').replace(/\/$/, '');
const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'msedge' }));
const errors = [];
const out = {};
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(`${base}/?studio&intro=done#/`, { waitUntil: 'networkidle' });
await page.waitForTimeout(2500);
page.setDefaultTimeout(6000);
const draft = () => page.evaluate(() => JSON.parse(localStorage.getItem('bloom-txt:draft') || '{}'));
const sb = await page.locator('.studio-stage').boundingBox();
const shot = (n) => page.screenshot({ path: `${process.env.SHOTS || '.'}/${n}.png`, clip: sb });

const sur = page.getByRole('button', { name: /surprise/i }).first();
if (await sur.count()) await sur.click();
await page.waitForTimeout(9000);
out.flowers = (await draft()).flowers?.length;

// 1. Gift tag, shoved far to the right: nothing should reach back to the bouquet.
await page.locator('.decos button', { hasText: 'Gift tag' }).first().click();
await page.waitForTimeout(600);
for (let i = 0; i < 14; i++) await page.keyboard.press('Shift+ArrowRight');
await page.waitForTimeout(600);
out.tag = (await draft()).dress?.deco?.[0];
await shot('deco-1-tag-far');

// 2. Draw my own: preset, add it, move it.
await page.locator('.decos button', { hasText: 'Draw my own' }).first().click();
await page.waitForTimeout(800);
out.sketchOpen = await page.locator('[aria-labelledby="deco-title"]').count();
await page.getByRole('button', { name: 'Moon' }).click();
await page.waitForTimeout(1200);
await page.screenshot({ path: `${process.env.SHOTS || '.'}/deco-2-sketch.png` });
await page.getByRole('button', { name: /add it/i }).click();
await page.waitForTimeout(800);
for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowLeft');
await page.waitForTimeout(600);
const d1 = (await draft()).dress;
out.mine = d1?.deco?.find((d) => d.id === 'mine');
out.pool = d1?.art?.length;
await shot('deco-3-mine');

// 3. Reload: the draft carries both decorations and the drawing.
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(3000);
const d2 = (await draft()).dress;
out.afterReload = { decos: d2?.deco?.length, pool: d2?.art?.length, mine: d2?.deco?.some((d) => d.id === 'mine') };
await shot('deco-4-reload');

console.log(JSON.stringify(out, null, 1));
console.log('errors:', errors.length ? errors : 'none');
await browser.close();
