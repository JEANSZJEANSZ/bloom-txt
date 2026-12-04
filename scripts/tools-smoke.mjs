// Stage tools smoke (no screenshots): select-only clicks, G/R gizmos, axis drag,
// live drop preview, layers. node scripts/tools-smoke.mjs
import { preview } from 'vite';
import { chromium } from 'playwright';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const server = await preview({ root, preview: { port: 4196, host: '127.0.0.1', strictPort: true } });
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await chromium.launch();
const errors = [];
const out = {};
const ok = (k, v) => (out[k] = v);
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(`${base}/?studio&intro=done#/`, { waitUntil: 'networkidle' });
await page.waitForTimeout(2500);
const draft = () => page.evaluate(() => JSON.parse(localStorage.getItem('bloom-txt:draft') || '{}'));
const vis = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return !!e && getComputedStyle(e).visibility !== 'hidden'; }, sel);

// 1. live drop preview
const n0 = (await draft()).flowers?.length ?? (await page.locator('.stems button').count());
const pb = await page.locator('.packet:not(.draw)').nth(2).boundingBox();
const sb = await page.locator('.studio-stage').boundingBox();
await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
await page.mouse.down();
const tx = sb.x + sb.width * 0.3;
const ty = sb.y + sb.height * 0.35;
for (let i = 1; i <= 20; i++) await page.mouse.move(pb.x + pb.width / 2 + ((tx - pb.x - pb.width / 2) * i) / 20, pb.y + ((ty - pb.y) * i) / 20);
await page.waitForTimeout(900);
ok('dropReticle', await page.locator('.drop-at').count());
ok('ghostHiddenOverStage', await page.locator('.seed-ghost[data-over="1"]').count());
const reticle = await page.locator('.drop-at').boundingBox();
ok('reticleNearPointer', reticle ? Math.round(Math.hypot(reticle.x - tx, reticle.y - (ty - 18))) : null);
await page.mouse.up();
await page.waitForTimeout(900);
let d = await draft();
ok('flowersAfterDrop', `${n0} → ${d.flowers.length}`);
ok('droppedT', JSON.stringify(d.flowers.at(-1).t ?? null));

// 2. select only: click a flower, drag on it → no move
await page.keyboard.press('Escape');
await page.keyboard.press('Escape');
await page.keyboard.press('.');
await page.waitForTimeout(300);
ok('moverHiddenOnSelect', await page.locator('svg.mover').count());
ok('rotateHiddenOnSelect', await page.locator('svg.gizmo:not(.mover)').count());
ok('cardButtons', await page.locator('.inspector .card .irow').last().locator('button').allInnerTexts());

// 3. G → move gizmo, drag X arrow
await page.keyboard.press('g');
await page.waitForTimeout(400);
ok('moverOnG', await page.locator('svg.mover').count());
const sel = (await draft()).flowers;
const idx = 0;
const t0 = sel[idx].t ?? {};
const arrow = await page.locator('svg.mover g.arrow.x polygon').boundingBox();
const center = await page.locator('svg.mover circle.free').boundingBox();
if (arrow && center) {
	const ax = arrow.x + arrow.width / 2;
	const ay = arrow.y + arrow.height / 2;
	const cx = center.x + center.width / 2;
	const cy = center.y + center.height / 2;
	const ux = (ax - cx) / Math.hypot(ax - cx, ay - cy);
	const uy = (ay - cy) / Math.hypot(ax - cx, ay - cy);
	const sx = cx + (ax - cx) * 0.8;
	const sy = cy + (ay - cy) * 0.8;
	await page.mouse.move(sx, sy);
	await page.mouse.down();
	for (let i = 1; i <= 10; i++) await page.mouse.move(sx + ux * i * 5, sy + uy * i * 5);
	ok('readoutDuringDrag', await page.locator('svg.mover text.read').textContent().catch(() => null));
	await page.mouse.up();
	await page.waitForTimeout(700);
	const t1 = (await draft()).flowers[idx].t ?? {};
	ok('xDrag', { x: [t0.x ?? 0, t1.x ?? 0], y: [t0.y ?? 0, t1.y ?? 0], z: [t0.z ?? 0, t1.z ?? 0] });
}
// 4. R → rotate gizmo instead
await page.keyboard.press('r');
await page.waitForTimeout(300);
ok('afterR', { mover: await page.locator('svg.mover').count(), rings: await page.locator('svg.gizmo ellipse.ring').count() });
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
ok('afterEsc', { mover: await page.locator('svg.mover').count(), rings: await page.locator('svg.gizmo ellipse.ring').count(), card: await page.locator('.inspector .card').count() });
// 5. layers
await page.keyboard.press('l');
await page.waitForTimeout(200);
const items = page.locator('.layers li button');
ok('layersItems', await items.count());
await items.nth(2).click();
await page.waitForTimeout(200);
ok('layersSelects', await page.locator('.layers li button.on').count());
// 6. more menu
await page.keyboard.press('Escape');
ok('moreBtn', await page.locator('.inspector .more-btn').count()); await page.locator('.inspector .more-btn').first().click({ timeout: 3000 }).catch((e) => ok('moreErr', e.message.slice(0, 300)));
await page.waitForTimeout(200);
ok('moreMenu', await page.locator('.irow.more button').allInnerTexts()); ok('moreExp', await page.locator('.inspector .more-btn').first().getAttribute('aria-expanded')); await page.locator('.inspector .more-btn').first().click(); await page.waitForTimeout(200); ok('more2', await page.locator('.irow.more button').allInnerTexts());

console.log(JSON.stringify(out, null, 1));
console.log('errors', errors);
await browser.close();
server.httpServer.close();
