// Measure perceived bouquet contrast on each backdrop from the real rendered
// stage canvas: average colour of each lit 8×8 device-px tile vs the backdrop.
//   node scripts/contrast-measure.mjs /tmp/bg-tokens.json
import { preview } from 'vite';
import { chromium } from 'playwright';
import fs from 'node:fs';
const toks = JSON.parse(fs.readFileSync(process.argv[2] ?? '/tmp/bg-tokens.json', 'utf8'));
const server = await preview({ root: new URL('..', import.meta.url).pathname, preview: { port: 4197, host: '127.0.0.1', strictPort: true } });
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 900, height: 1000 }, deviceScaleFactor: 2 });
const only = process.env.ONLY;
const HEX = { night: '0b0e14', ink: '14110f', navy: '0c1a3a', forest: '0e2a1d', plum: '2b0f30', ember: '3d0f0a', vermilion: 'ff5b2e', acid: 'd7ff3d', paper: 'f1e9dc', blush: 'ffd9e2', sky: 'cfe5ff', sage: 'd5e4cc', mint: 'b8f5d8', orange2: 'ffa64d', pink2: 'ff8fc7' };
for (const [id, tok] of Object.entries(toks)) {
	if (only && !only.split(',').includes(id)) continue;
	await page.goto(`${base}/?open=1#/gift/${tok}`);
	await page.waitForTimeout(9500);
	const r = await page.evaluate((hex) => {
		const c = document.querySelector('.stage-sec canvas');
		const ctx = c.getContext('2d');
		const { width: w, height: h } = c;
		const d = ctx.getImageData(0, 0, w, h).data;
		const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
		const lum = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
		const px = (x, y) => { const i = (y * w + x) * 4; return [d[i], d[i + 1], d[i + 2]]; };
		// The empty stage (backdrop + the drawer's vignette), drawn the same way.
		const dpr = w / c.clientWidth;
		const cw = w / dpr, chh = h / dpr;
		const v = parseInt(hex, 16);
		const light = (0.2126 * ((v >> 16) & 255) + 0.7152 * ((v >> 8) & 255) + 0.0722 * (v & 255)) / 255 > 0.5;
		const ref = document.createElement('canvas');
		ref.width = w; ref.height = h;
		const rc = ref.getContext('2d');
		rc.setTransform(dpr, 0, 0, dpr, 0, 0);
		rc.fillStyle = '#' + hex;
		rc.fillRect(0, 0, cw, chh);
		const gr = rc.createRadialGradient(cw / 2, chh / 2, Math.min(cw, chh) * 0.2, cw / 2, chh * 0.55, Math.max(cw, chh) * 0.7);
		gr.addColorStop(0, 'rgba(0,0,0,0)');
		gr.addColorStop(1, light ? 'rgba(0,0,0,0.12)' : 'rgba(0,0,0,0.28)');
		rc.fillStyle = gr;
		rc.fillRect(0, 0, cw, chh);
		const rd = rc.getImageData(0, 0, w, h).data;
		const bpx = (x, y) => { const i = (y * w + x) * 4; return [rd[i], rd[i + 1], rd[i + 2]]; };
		const bg = bpx(w >> 1, h >> 1);
		const T = 8;
		const cons = [];
		const chroma = [];
		for (let y = 0; y + T <= h; y += T)
			for (let x = 0; x + T <= w; x += T) {
				let r = 0, g = 0, b = 0, lit = 0, br = 0, bgg = 0, bb = 0;
				for (let yy = 0; yy < T; yy++)
					for (let xx = 0; xx < T; xx++) {
						const p = px(x + xx, y + yy);
						const q = bpx(x + xx, y + yy);
						r += p[0]; g += p[1]; b += p[2];
						br += q[0]; bgg += q[1]; bb += q[2];
						if (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) > 24) lit++;
					}
				if (lit < T * T * 0.25) continue; // tiles the bouquet actually covers
				r /= T * T; g /= T * T; b /= T * T;
				const L = lum(r, g, b);
				const Lb = lum(br / (T * T), bgg / (T * T), bb / (T * T));
				cons.push((Math.max(L, Lb) + 0.05) / (Math.min(L, Lb) + 0.05));
				chroma.push(Math.max(r, g, b) - Math.min(r, g, b));
			}
		cons.sort((a, b) => a - b);
		chroma.sort((a, b) => a - b);
		const q = (a, k) => a[Math.floor(a.length * k)] ?? 0;
		return { bg: bg.map((v) => v.toString(16).padStart(2, '0')).join(''), tiles: cons.length, p10: q(cons, 0.1), p25: q(cons, 0.25), median: q(cons, 0.5), chromaMedian: q(chroma, 0.5) };
	}, HEX[id]);
	console.log(id.padEnd(10), JSON.stringify({ ...r, p10: +r.p10.toFixed(2), p25: +r.p25.toFixed(2), median: +r.median.toFixed(2), chromaMedian: Math.round(r.chromaMedian) }));
}
await browser.close();
server.httpServer.close();
