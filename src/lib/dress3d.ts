/**
 * Decoration geometry: each placed item becomes its own point group with
 * its own surface id (2000 + index) so it shades, resolves and can be picked
 * on the stage just like a flower.
 */
import { drawnPuffGroup, GroupBuilder, hexToInt, KIND_DECO, scaleRgb, tube, type Group, type Scene3, type V3 } from './bouquet3d';
import { DECO_META, type Deco, type DecoId, type DrawnDeco } from './dress';
import { mulberry32 } from './rng';
import { qFrom, qMat } from './rot3';

export const DECO_SID = 2000;
/** Half-size of a hand-drawn decoration's pad (world units, at scale 1). */
export const DECO_PUFF_W = 0.1;
const TAU = Math.PI * 2;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

export type DecoOverlay =
	| { kind: 'text'; index: number; at: V3; normal: V3; text: string; color: string }
	| { kind: 'twinkle'; index: number; pts: V3[]; color: string };

export type DecoBuild = { groups: Group[]; overlays: DecoOverlay[]; homes: V3[] };

function mix(rgb: number, to: number, t: number): number {
	const c = (s: number) => Math.round(((rgb >> s) & 255) + (((to >> s) & 255) - ((rgb >> s) & 255)) * t);
	return (c(16) << 16) | (c(8) << 8) | c(0);
}

/** Where an item sits before the user's offset. */
export function decoHome(scene: Scene3, id: DecoId, nth: number): V3 {
	const { c, rh, rv } = scene.dome;
	const t = scene.tie;
	const R = scene.band;
	let p: V3;
	switch (id) {
		case 'butterfly':
			p = { x: rh * 0.5 + 0.05, y: c.y + rv * 0.45, z: rh * 0.7 + 0.1 };
			break;
		case 'tag':
			p = { x: 0.085, y: t.y - 0.075, z: R + 0.035 };
			break;
		case 'streamer':
			p = { x: 0, y: t.y - 0.01, z: R + 0.02 };
			break;
		case 'sparkle':
			p = { x: 0, y: c.y + rv * 0.9 + 0.1, z: 0.05 };
			break;
		case 'pearls':
			p = { x: 0, y: t.y + 0.005, z: R + 0.03 };
			break;
		case 'breath':
			p = { x: -(rh * 0.75 + 0.05), y: c.y - rv * 0.15, z: rh * 0.3 };
			break;
		case 'heart':
			p = { x: -0.06, y: t.y - 0.07, z: R + 0.035 };
			break;
		case 'mine':
			// In front of the dome, loose: no string to anything.
			p = { x: 0.02, y: c.y - rv * 0.05, z: rh + 0.1 };
			break;
		case 'star':
		default:
			p = { x: 0.05, y: t.y - 0.1, z: R + 0.035 };
			break;
	}
	return { x: p.x + nth * 0.07, y: p.y - nth * 0.04, z: p.z };
}

/** Sphere of points. */
function ball(g: GroupBuilder, cx: number, cy: number, cz: number, r: number, sp: number, rgb: number, hi?: number) {
	const n = Math.max(10, Math.ceil((4 * Math.PI * r * r) / (sp * sp * 0.6)));
	for (let q = 0; q < n; q++) {
		const yq = 1 - (2 * (q + 0.5)) / n;
		const rq = Math.sqrt(1 - yq * yq);
		const a = q * GOLDEN;
		const nx = rq * Math.sin(a);
		const nz = rq * Math.cos(a);
		const lit = hi !== undefined && yq > 0.35 && nx < 0.1 && nz > 0.3;
		g.push(cx + nx * r, cy + yq * r, cz + nz * r, nx, yq, nz, lit ? hi : rgb, 1);
	}
}

/** A thin straight thread between two points. */
function thread(g: GroupBuilder, a: V3, b: V3, sp: number, rgb: number) {
	const L = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
	const n = Math.max(2, Math.ceil(L / (sp * 0.8)));
	for (let i = 0; i <= n; i++) {
		const t = i / n;
		g.push(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t, 0, 0, 1, rgb, 1);
	}
}

/**
 * A small loose loop of cord (a ring plus a short dangling tail) so a tag or
 * charm reads as hung on something, while staying free of the bouquet.
 * Everything is built from item-local points, in the plane spanned by `u` and up.
 */
function cordLoop(g: GroupBuilder, at: V3, u: V3, r: number, sp: number, rgb: number) {
	const N = 14;
	const pt = (a: number, rr: number, cx: number, cy: number): V3 => ({
		x: at.x + u.x * (cx + Math.cos(a) * rr),
		y: at.y + cy + Math.sin(a) * rr,
		z: at.z + u.z * (cx + Math.cos(a) * rr),
	});
	let prev = pt(-Math.PI / 2, r, 0, r);
	for (let i = 1; i <= N; i++) {
		const cur = pt(-Math.PI / 2 + (i / N) * TAU, r, 0, r);
		thread(g, prev, cur, sp, rgb);
		prev = cur;
	}
	// A short tail trailing off the top of the loop.
	const top = pt(Math.PI / 2, r, 0, r);
	const mid: V3 = { x: top.x + u.x * r * 0.9, y: top.y + r * 0.7, z: top.z + u.z * r * 0.9 };
	const end: V3 = { x: mid.x + u.x * r * 0.5, y: mid.y - r * 0.2, z: mid.z + u.z * r * 0.5 };
	thread(g, top, mid, sp, rgb);
	thread(g, mid, end, sp, rgb);
}

/** A flat 2D shape extruded a little, facing +z, with a soft bulge for shading. */
function charm(g: GroupBuilder, o: V3, size: number, sp: number, rgb: number, inside: (x: number, y: number) => boolean) {
	const step = Math.max(0.04, (sp * 0.9) / size);
	const hi = mix(rgb, 0xffffff, 0.45);
	const lo = scaleRgb(rgb, 0.7);
	for (let y = -1.2; y <= 1.2; y += step) {
		for (let x = -1.2; x <= 1.2; x += step) {
			if (!inside(x, y)) continue;
			const edge = !(inside(x + step * 1.2, y) && inside(x - step * 1.2, y) && inside(x, y + step * 1.2) && inside(x, y - step * 1.2));
			const nx = x * 0.6;
			const ny = y * 0.6;
			const nl = Math.hypot(nx, ny, 1);
			const col = edge ? lo : x < -0.2 && y > 0.2 ? hi : rgb;
			g.push(o.x + x * size, o.y + y * size, o.z + 0.006, nx / nl, ny / nl, 1 / nl, col, 1);
			g.push(o.x + x * size, o.y + y * size, o.z - 0.006, nx / nl, ny / nl, -1 / nl, lo, 1);
		}
	}
}

function heartIn(x: number, y: number): boolean {
	const X = x * 1.05;
	const Y = y * 1.1 + 0.15;
	const a = X * X + Y * Y - 1;
	return a * a * a - X * X * Y * Y * Y <= 0;
}

function starIn(x: number, y: number): boolean {
	const r = Math.hypot(x, y);
	const a = Math.atan2(x, y);
	const k = Math.cos(((a % (TAU / 5)) + TAU / 5) % (TAU / 5) - TAU / 10);
	const outer = 1.05;
	const inner = 0.45;
	// Linear blend between inner and outer radius around each point.
	const lim = inner + (outer - inner) * Math.pow(Math.max(0, (k - Math.cos(TAU / 10)) / (1 - Math.cos(TAU / 10))), 1.6);
	return r <= lim;
}

export function buildDecos(scene: Scene3, decos: Deco[], sp: number, pool: DrawnDeco[] = []): DecoBuild {
	const groups: Group[] = [];
	const overlays: DecoOverlay[] = [];
	const homes: V3[] = [];
	const seen = new Map<DecoId, number>();
	decos.forEach((d, index) => {
		const nth = seen.get(d.id) ?? 0;
		seen.set(d.id, nth + 1);
		const home = decoHome(scene, d.id, nth);
		homes.push(home);
		const o: V3 = { x: home.x + (d.x ?? 0), y: home.y + (d.y ?? 0), z: home.z + (d.z ?? 0) };
		const s = d.s ?? 1;
		const hex = d.c ?? DECO_META[d.id].color;
		const rgb = hexToInt(hex);
		const g = new GroupBuilder();
		const ssp = sp / Math.max(0.6, s);
		const rng = mulberry32(index * 7919 + 13);
		switch (d.id) {
			case 'butterfly': {
				const dih = 0.55;
				const edge = scaleRgb(rgb, 0.55);
				const spot = 0xfff8ec;
				const step = Math.max(0.006, ssp * 0.9);
				const lobes: [number, number, number, number, number][] = [
					[0.045, 0.022, 0.048, 0.032, 0.5],
					[0.032, -0.024, 0.03, 0.022, -0.4],
				];
				for (const side of [-1, 1]) {
					for (const [cx, cy, rx, ry, rot] of lobes) {
						const cr = Math.cos(rot);
						const sr = Math.sin(rot);
						for (let v = -ry; v <= ry; v += step) {
							for (let u = -rx; u <= rx; u += step) {
								const e = (u / rx) ** 2 + (v / ry) ** 2;
								if (e > 1) continue;
								const lx = cx + u * cr - v * sr;
								const ly = cy + u * sr + v * cr;
								const col = e > 0.62 ? edge : e < 0.12 && cy > 0 ? spot : rgb;
								const X = side * lx * Math.cos(dih) * s;
								const Z = -lx * Math.sin(dih) * s;
								g.push(o.x + X, o.y + ly * s, o.z + Z, side * Math.sin(dih), 0, Math.cos(dih), col, 1);
							}
						}
					}
				}
				const body = 0x2a1a14;
				tube(g, (t) => ({ x: o.x, y: o.y + (-0.04 + 0.08 * t) * s, z: o.z + 0.004 }), () => ({ x: 0, y: 1, z: 0 }), 0.08 * s, () => 0.006 * s, ssp, 5, () => body);
				for (const side of [-1, 1]) thread(g, { x: o.x, y: o.y + 0.04 * s, z: o.z }, { x: o.x + side * 0.025 * s, y: o.y + 0.075 * s, z: o.z + 0.01 * s }, ssp, body);
				break;
			}
			case 'tag': {
				const w = 0.075 * s;
				const h = 0.044 * s;
				const yawT = -0.25;
				const cyw = Math.cos(yawT);
				const syw = Math.sin(yawT);
				const edge = scaleRgb(rgb, 0.72);
				const step = Math.max(0.005, sp * 0.85);
				for (let v = -h; v <= h; v += step) {
					for (let u = -w; u <= w; u += step) {
						// Luggage-tag notch on the left end.
						if (u < -w + h * 0.6 && Math.abs(v) > h - (u + w) * 1.2) continue;
						const hole = Math.hypot(u + w * 0.72, v) < h * 0.22;
						if (hole) continue;
						const isEdge = Math.abs(v) > h - step * 1.2 || u > w - step * 1.2;
						const X = u * cyw;
						const Z = -u * syw;
						g.push(o.x + X, o.y + v, o.z + Z, syw, 0, cyw, isEdge ? edge : rgb, 1);
					}
				}
				const holeAt = { x: o.x + -w * 0.72 * cyw, y: o.y, z: o.z + w * 0.72 * syw };
				// A short loop through the hole; the tag floats free of the bouquet.
				cordLoop(g, holeAt, { x: cyw, y: 0, z: -syw }, 0.02 * s, sp, 0x8a6a4a);
				overlays.push({
					kind: 'text',
					index,
					at: { x: o.x + w * 0.12 * cyw, y: o.y, z: o.z - w * 0.12 * syw + 0.004 },
					normal: { x: syw, y: 0, z: cyw },
					text: d.text ?? '',
					color: '#3a2618',
				});
				break;
			}
			case 'streamer': {
				const cols = [rgb, mix(rgb, 0xffffff, 0.45), scaleRgb(rgb, 0.8)];
				for (let k = 0; k < 3; k++) {
					const xo = (k - 1) * 0.03 * s;
					const len = (0.22 + 0.05 * k) * s;
					const curve = (t: number): V3 => ({
						x: o.x + xo + 0.016 * s * Math.cos(t * 14 + k * 2),
						y: o.y - len * t,
						z: o.z + 0.016 * s * Math.sin(t * 14 + k * 2),
					});
					const tang = (t: number): V3 => {
						const a = curve(Math.max(0, t - 0.01));
						const b = curve(Math.min(1, t + 0.01));
						const l = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) || 1;
						return { x: (b.x - a.x) / l, y: (b.y - a.y) / l, z: (b.z - a.z) / l };
					};
					tube(g, curve, tang, len * 2.2, () => 0.0055 * s, ssp, 4, () => cols[k]);
				}
				break;
			}
			case 'sparkle': {
				const pts: V3[] = [];
				for (let k = 0; k < 9; k++) {
					const a = rng() * TAU;
					const r = (0.04 + rng() * 0.14) * s;
					const p = { x: o.x + Math.sin(a) * r, y: o.y + (rng() - 0.5) * 0.2 * s, z: o.z + Math.cos(a) * r };
					pts.push(p);
					const arm = 0.012 * s;
					for (let q = -2; q <= 2; q++) {
						g.push(p.x + (q * arm) / 2, p.y, p.z, 0, 0, 1, rgb, 1);
						if (q) g.push(p.x, p.y + (q * arm) / 2, p.z, 0, 0, 1, rgb, 1);
					}
				}
				overlays.push({ kind: 'twinkle', index, pts, color: `#${hex}` });
				break;
			}
			case 'pearls': {
				const n = 11;
				const hi = mix(rgb, 0xffffff, 0.7);
				const shade = scaleRgb(rgb, 0.85);
				for (let k = 0; k < n; k++) {
					const t = k / (n - 1);
					const x = (-0.1 + 0.2 * t) * s;
					const y = -0.09 * Math.sin(Math.PI * t) * s;
					const z = 0.025 * Math.sin(Math.PI * t) * s;
					ball(g, o.x + x, o.y + y, o.z + z, 0.011 * s, sp, k % 2 ? shade : rgb, hi);
				}
				break;
			}
			case 'breath': {
				const green = 0x6fbf73;
				const hi = mix(rgb, 0xffffff, 0.6);
				for (let k = 0; k < 5; k++) {
					const a = (k / 5) * TAU + rng() * 0.6;
					const out = 0.05 + rng() * 0.05;
					const top: V3 = { x: o.x + Math.sin(a) * out * s, y: o.y + (0.12 + rng() * 0.08) * s, z: o.z + Math.cos(a) * out * s };
					const base: V3 = { x: o.x, y: o.y - 0.1 * s, z: o.z };
					thread(g, base, top, sp, green);
					for (let f = 0; f < 6; f++) {
						const b = rng() * TAU;
						const r = (0.012 + rng() * 0.03) * s;
						const fx = top.x + Math.sin(b) * r;
						const fy = top.y + (rng() - 0.3) * 0.03 * s;
						const fz = top.z + Math.cos(b) * r;
						thread(g, top, { x: fx, y: fy, z: fz }, sp, green);
						ball(g, fx, fy, fz, 0.008 * s, sp, rgb, hi);
					}
				}
				break;
			}
			case 'heart':
			case 'star': {
				const size = 0.032 * s;
				const top: V3 = { x: o.x, y: o.y + size * 0.95, z: o.z };
				cordLoop(g, top, { x: 1, y: 0, z: 0 }, size * 0.5, sp, 0xd9c9a3);
				charm(g, o, size, sp, rgb, d.id === 'heart' ? heartIn : starIn);
				break;
			}
			case 'mine': {
				const art = pool[d.art ?? -1];
				if (!art) break;
				// The shared puff builder makes the pillow; its points are poured into g.
				const pg = drawnPuffGroup(art, o, DECO_PUFF_W * s, ssp);
				if (!pg) break;
				for (let k = 0; k < pg.pos.length; k += 3) g.push(pg.pos[k], pg.pos[k + 1], pg.pos[k + 2], pg.nor[k], pg.nor[k + 1], pg.nor[k + 2], pg.rgb[k / 3], 1);
				break;
			}
		}
		if (d.q) {
			// Free 3D turn from the rotate gizmo, about the item's origin.
			const M = qMat(qFrom(d.q));
			const P = g.P;
			const N = g.N;
			for (let k = 0; k < P.length; k += 3) {
				const x = P[k] - o.x, y = P[k + 1] - o.y, z = P[k + 2] - o.z;
				P[k] = o.x + M[0] * x + M[1] * y + M[2] * z;
				P[k + 1] = o.y + M[3] * x + M[4] * y + M[5] * z;
				P[k + 2] = o.z + M[6] * x + M[7] * y + M[8] * z;
				const nx = N[k], ny = N[k + 1], nz = N[k + 2];
				N[k] = M[0] * nx + M[1] * ny + M[2] * nz;
				N[k + 1] = M[3] * nx + M[4] * ny + M[5] * nz;
				N[k + 2] = M[6] * nx + M[7] * ny + M[8] * nz;
			}
			const rot = (p: V3): V3 => {
				const x = p.x - o.x, y = p.y - o.y, z = p.z - o.z;
				return { x: o.x + M[0] * x + M[1] * y + M[2] * z, y: o.y + M[3] * x + M[4] * y + M[5] * z, z: o.z + M[6] * x + M[7] * y + M[8] * z };
			};
			for (const ov of overlays) {
				if (ov.index !== index) continue;
				if (ov.kind === 'text') {
					ov.at = rot(ov.at);
					const n = ov.normal;
					ov.normal = { x: M[0] * n.x + M[1] * n.y + M[2] * n.z, y: M[3] * n.x + M[4] * n.y + M[5] * n.z, z: M[6] * n.x + M[7] * n.y + M[8] * n.z };
				} else ov.pts = ov.pts.map(rot);
			}
		}
		const grp = g.done(KIND_DECO, -5, o, 0);
		grp.sid = 2000 + index;
		groups.push(grp);
	});
	return { groups, overlays, homes };
}
