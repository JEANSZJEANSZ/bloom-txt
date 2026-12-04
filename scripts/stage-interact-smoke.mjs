// Stage interaction smoke: move tool drag, move gizmo, rotate gizmo, spin, tilt, shift-pan, ctrl-wheel zoom.
// Prints a result map; every moved/changed value should be non-empty/true. Needs a dev server: npx vite --port 5179   then: node scripts/stage-interact-smoke.mjs [url]
import { chromium } from 'playwright';

const base = (process.argv[2] || 'http://localhost:5179').replace(/\/$/, '');
const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'msedge' }));
const errors = [];
const out = {};
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(`${base}/?studio&intro=done#/`, { waitUntil: 'networkidle' });
await page.waitForTimeout(2500);
page.setDefaultTimeout(5000);
const draft = () => page.evaluate(() => JSON.parse(localStorage.getItem('bloom-txt:draft') || '{}'));
const sb = await page.locator('.studio-stage').boundingBox();
const cx = sb.x + sb.width / 2;
const cy = sb.y + sb.height / 2;
const shot = (n) => page.screenshot({ path: `${process.env.SHOTS || '.'}/${n}.png`, clip: sb });
const drag = async (x, y, dx, dy, mods = []) => {
	for (const m of mods) await page.keyboard.down(m);
	await page.mouse.move(x, y);
	await page.mouse.down();
	for (let i = 1; i <= 12; i++) await page.mouse.move(x + (dx * i) / 12, y + (dy * i) / 12);
	await page.mouse.up();
	for (const m of mods) await page.keyboard.up(m);
	await page.waitForTimeout(400);
};
const canvasHash = () => page.evaluate(() => { const c = document.querySelector('.studio-stage canvas'); const s = c.getContext('2d'); const d = s.getImageData(0, 0, c.width, c.height).data; let h = 0; for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) | 0; return h; });

// Surprise me
const sur = page.getByRole('button', { name: /surprise/i }).first();
if (await sur.count()) await sur.click();
await page.waitForTimeout(9000);
out.flowers = (await draft()).flowers?.length;
await shot('0-start');

// 1. horizontal spin / vertical tilt on empty space
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
const ex = sb.x + 40, ey = sb.y + sb.height - 60;
await page.keyboard.press('Escape');
const h0 = await canvasHash();
await drag(ex, ey, 0, -120);
out.tiltChip = await page.locator('.zoom-chip').count();
out.tiltRedraw = h0 !== (await canvasHash());
await shot('1-tilt');

// 2. select a flower by clicking its head, then move with the move tool
const click = async (x, y) => { await page.mouse.click(x, y); await page.waitForTimeout(300); };
await page.keyboard.press('Escape');
await page.keyboard.press('.');
await page.waitForTimeout(300);
out.selectedCard = await page.locator('.inspector .card').count();
await shot('2-selected');
// 3. Move gizmo (G): X arrow, free centre, Z arrow, plane square
await page.keyboard.press('g');
await page.waitForTimeout(500);
out.moverOnG = await page.locator('svg.mover').count();
const center = async () => { const b = await page.locator('svg.mover circle.free').boundingBox(); return b && { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
const tOf = async () => (await draft()).flowers.map((f) => f.t ?? {});
const diff = (a, b) => { const r = []; a.forEach((t, i) => { for (const k of ['x', 'y', 'z']) if (Math.abs((b[i]?.[k] ?? 0) - (t[k] ?? 0)) > 1e-6) r.push(`${i}.${k}:${(t[k] ?? 0).toFixed(2)}->${(b[i]?.[k] ?? 0).toFixed(2)}`); }); return r; };
const c0 = await center();
for (const ax of ['x', 'y', 'z']) {
	const a = await page.locator(`svg.mover g.arrow.${ax} polygon`).boundingBox();
	const c = await center();
	const ax_ = a.x + a.width / 2, ay = a.y + a.height / 2;
	const len = Math.hypot(ax_ - c.x, ay - c.y);
	const ux = (ax_ - c.x) / len, uy = (ay - c.y) / len;
	const before = await tOf();
	await drag(c.x + (ax_ - c.x) * 0.8, c.y + (ay - c.y) * 0.8, ux * 40, uy * 40);
	out['arrow_' + ax] = diff(before, await tOf());
}
{
	const c = await center();
	const before = await tOf();
	await drag(c.x, c.y, 30, -25);
	out.centreFree = diff(before, await tOf());
}
{
	const pl = await page.locator('svg.mover .plane, svg.mover g.plane').first().boundingBox().catch(() => null);
	if (pl) { const before = await tOf(); await drag(pl.x + pl.width / 2, pl.y + pl.height / 2, 25, 20); out.plane = diff(before, await tOf()); }
}
await shot('3-moved');
// 4. Move tool body drag: Escape gizmo, pick tool Move via toolbar, drag the flower head
const c1 = await center();
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
out.afterEsc = await page.locator('svg.mover').count();
// select flower by clicking its head point
await click(c1.x, c1.y);
out.selectedByClick = await page.locator('.inspector .card').count();
// 5. Rotate gizmo
await page.keyboard.press('r');
await page.waitForTimeout(500);
out.rings = await page.locator('svg.gizmo ellipse.ring').count();
const st = (await page.locator('svg.gizmo').first().getAttribute('style')).match(/translate3d\(([\d.-]+)px, ([\d.-]+)px/);
const q0 = JSON.stringify(await tOf());
await drag(+st[1] + 42, +st[2], 0, 40); // z ring
out.rotChanged = q0 !== JSON.stringify(await tOf());
// 6. Shift-pan only when zoomed
await page.keyboard.press('Escape');
await page.keyboard.press('Escape');
await page.mouse.move(cx, cy);
await page.keyboard.down('Control');
await page.mouse.wheel(0, -400);
await page.keyboard.up('Control');
await page.waitForTimeout(500);
out.zoomChip = await page.locator('.zoom-chip span').first().textContent().catch(() => null);
const hz = await canvasHash();
await drag(ex, ey, 60, 0, ['Shift']);
out.panRedraw = hz !== (await canvasHash());
await shot('6-zoom');
console.log(JSON.stringify(out, null, 1));
console.log('errors', errors);
await browser.close();
