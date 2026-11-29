import { describe, expect, it } from 'vitest';
import {
	degOf,
	gizmoHit,
	GIZMO_THIN,
	qAxis,
	qFrom,
	qFromInts,
	qMul,
	qRotate,
	qStore,
	qToInts,
	ringAngle,
	ringRotate,
	snapAngle,
	trackball,
	viewAxis,
	Q_ID,
} from './rot3';
import { decodeGift, encodeGift, fromPayload, toPayload, transformFrom, transformTuple } from './share';
import { sampleGift, DEFAULT_FLOWERS } from './defaults';
import { decodeDress, encodeDress } from './dress';
import { buildScene3 } from './bouquet3d';
import { renderBouquet } from './render';
import { renderBouquet as renderRetro } from './renderRetro';

const close = (a: number, b: number, e = 1e-3) => expect(Math.abs(a - b)).toBeLessThan(e);

describe('rotation maths', () => {
	it('rotates vectors right-handed', () => {
		const v = qRotate(qAxis({ x: 0, y: 0, z: 1 }, Math.PI / 2), { x: 1, y: 0, z: 0 });
		close(v.x, 0);
		close(v.y, 1);
		const w = qRotate(qMul(qAxis({ x: 0, y: 1, z: 0 }, Math.PI / 2), Q_ID), { x: 0, y: 0, z: 1 });
		close(w.x, 1);
		close(w.z, 0);
	});

	it('stores compactly and round-trips (w ≥ 0, identity → nothing)', () => {
		const q = qAxis({ x: 1, y: 2, z: 3 }, 1.1);
		const s = qStore(q)!;
		const back = qFrom(s);
		const a = qRotate(q, { x: 0.3, y: 0.5, z: -0.2 });
		const b = qRotate(back, { x: 0.3, y: 0.5, z: -0.2 });
		close(a.x, b.x, 5e-3);
		close(a.y, b.y, 5e-3);
		close(a.z, b.z, 5e-3);
		expect(qStore(Q_ID)).toBeUndefined();
		expect(qStore([-0.1, 0, 0, -0.995])![0]).toBeCloseTo(0.1, 2);
		expect(qFromInts(qToInts(s))).toEqual(s);
		expect(qFrom('junk')).toEqual(Q_ID);
	});

	it('maps gizmo axes to the turned stage', () => {
		const x = viewAxis('x', Math.PI / 2);
		close(x.x, 0);
		close(x.z, 1);
		expect(viewAxis('y', 1.3)).toEqual({ x: 0, y: 1, z: 0 });
	});

	it('reads ring drags: Z by angle around the centre, X by vertical, Y by horizontal', () => {
		close(ringAngle('z', 0, 0, 50, 50, 0, 0, -50), Math.PI / 2);
		close(ringAngle('x', 0, 0, 50, 0, -50, 0, 0), 1);
		close(ringAngle('y', 0, 0, 50, 0, 0, 25, 0), 0.5);
		expect(degOf(snapAngle(0.29, true))).toBe(15);
		expect(snapAngle(0.29, false)).toBe(0.29);
		expect(degOf(Math.PI * 1.5)).toBe(-90);
	});

	it('ring rotate turns around that view axis only', () => {
		const q = ringRotate(Q_ID, 'z', Math.PI / 2, 0);
		const v = qRotate(q, { x: 1, y: 0, z: 0 });
		close(v.y, 1);
		const t = trackball(Q_ID, 50, 0, 50, 0);
		const up = qRotate(t, { x: 0, y: 1, z: 0 });
		close(up.y, 1); // a horizontal drag spins about Y
	});

	it('hit-tests rings, the trackball band and leaves the core free', () => {
		const r = 60;
		expect(gizmoHit(0, 0, r, r, 3, 8)).toBe('z');
		expect(gizmoHit(0, 0, r, 0, -r + 2, 8)).not.toBe('ball');
		expect(gizmoHit(0, 0, r, r * GIZMO_THIN, 0, 4)).toBe(null); // inside the core
		expect(gizmoHit(0, 0, r, r * 0.55, r * 0.55, 4)).toBe('ball');
		expect(gizmoHit(0, 0, r, 2, 2, 20)).toBe(null);
		expect(gizmoHit(0, 0, r, 300, 300, 20)).toBe(null);
	});
});

describe('rotation in gift links', () => {
	it('extends the flower transform tuple; old tuples still read', () => {
		const q = qStore(qAxis({ x: 1, y: 0, z: 0 }, 0.7))!;
		const tup = transformTuple({ x: 0.1, q });
		expect(tup.length).toBe(6); // trailing zero quaternion parts are trimmed
		expect(transformFrom(tup)).toEqual({ x: 0.1, q });
		expect(transformFrom([10, 0, 0, 100, 30])).toEqual({ x: 0.1, r: (30 * Math.PI) / 180 });
		expect(transformTuple({ r: 0.5 }).length).toBe(5);
	});

	it('round-trips flower and decoration turns through a link', () => {
		const g = sampleGift();
		const q = qStore(qAxis({ x: 0, y: 0, z: 1 }, -0.9))!;
		g.flowers = g.flowers.map((f, i) => (i === 2 ? { ...f, t: { q } } : f));
		g.dress = { deco: [{ id: 'heart', q }, { id: 'tag', text: 'hi', q }, { id: 'star' }] };
		const back = decodeGift(encodeGift(g))!;
		expect(back.flowers[2].t?.q).toEqual(q);
		expect(back.dress?.deco?.[0].q).toEqual(q);
		expect(back.dress?.deco?.[1]).toMatchObject({ text: 'hi', q });
		expect(back.dress?.deco?.[2].q).toBeUndefined();
		// Older payload without the extra slots.
		expect(fromPayload(toPayload(sampleGift())).flowers[0].t).toBeUndefined();
		expect(decodeDress(encodeDress({ deco: [{ id: 'heart', x: 0.1 }] }))?.deco?.[0]).toEqual({ id: 'heart', x: 0.1 });
	});
});

describe('renderers apply the turn', () => {
	it('turns the head frame around its base in 3D', () => {
		const q = qStore(qAxis({ x: 1, y: 0, z: 0 }, Math.PI / 2))!;
		const a = buildScene3(DEFAULT_FLOWERS, 0.05);
		const b = buildScene3(DEFAULT_FLOWERS.map((f, i) => (i === 4 ? { ...f, t: { q } } : f)), 0.05);
		expect(b.flowers[4].base).toEqual(a.flowers[4].base);
		expect(Array.from(b.flowers[4].m)).not.toEqual(Array.from(a.flowers[4].m));
		expect(Array.from(b.flowers[3].m)).toEqual(Array.from(a.flowers[3].m));
		// Up axis (row 1) rotated about world X by 90°.
		const up = qRotate(qFrom(q), { x: a.flowers[4].m[3], y: a.flowers[4].m[4], z: a.flowers[4].m[5] });
		close(b.flowers[4].m[3], up.x, 2e-3);
		close(b.flowers[4].m[4], up.y, 2e-3);
	});

	it('changes the drawn frame in 3D and Retro, and for a decoration', () => {
		const q = qStore(qAxis({ x: 0, y: 0, z: 1 }, 1.2))!;
		const sig = (g: { grid: (({ ch: string } | null)[])[] }) => g.grid.map((r) => r.map((c) => (c ? c.ch : ' ')).join('')).join('\n');
		const turned = DEFAULT_FLOWERS.map((f, i) => (i === 5 ? { ...f, t: { q } } : f));
		expect(sig(renderBouquet({ flowers: turned, complete: true }))).not.toBe(sig(renderBouquet({ flowers: DEFAULT_FLOWERS, complete: true })));
		expect(sig(renderRetro({ flowers: turned, complete: true }))).not.toBe(sig(renderRetro({ flowers: DEFAULT_FLOWERS, complete: true })));
		const d0 = { deco: [{ id: 'tag' as const, text: 'hey' }] };
		const d1 = { deco: [{ id: 'tag' as const, text: 'hey', q }] };
		expect(sig(renderBouquet({ flowers: DEFAULT_FLOWERS, complete: true, dress: d1 }))).not.toBe(sig(renderBouquet({ flowers: DEFAULT_FLOWERS, complete: true, dress: d0 })));
	});
});
