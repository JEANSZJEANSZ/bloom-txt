import { describe, expect, it } from 'vitest';
import { axisVectors, dragDelta, moveGizmo, moveHit, moveReadout, planeOpen, snapMove, clampMove } from './move3';

const close = (a: number, b: number, e = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(e);

describe('move gizmo math', () => {
	it('every axis stays visible at any yaw (display pitch)', () => {
		for (let k = 0; k < 24; k++) {
			const V = axisVectors((k / 24) * Math.PI * 2, 100, 100);
			for (const a of ['x', 'y', 'z'] as const) expect(Math.hypot(...V[a])).toBeGreaterThan(35);
		}
	});

	it('dragging along a drawn arrow moves along that world axis only', () => {
		for (const yaw of [0, 0.4, 1.2, 2.5, -1]) {
			const V = axisVectors(yaw, 120, 90);
			for (const a of ['x', 'y', 'z'] as const) {
				const d = dragDelta(a, V[a][0] * 0.3, V[a][1] * 0.3, yaw, 120, 90, V);
				close(d[a], 0.3);
				for (const b of ['x', 'y', 'z'] as const) if (b !== a) expect(d[b]).toBe(0);
			}
		}
	});

	it('plane drags solve both axes; free drag follows the camera plane', () => {
		const yaw = 0.7;
		const V = axisVectors(yaw, 100, 80);
		const dx = V.x[0] * 0.2 + V.z[0] * -0.1;
		const dy = V.x[1] * 0.2 + V.z[1] * -0.1;
		const d = dragDelta('xz', dx, dy, yaw, 100, 80, V);
		close(d.x, 0.2);
		close(d.z, -0.1);
		expect(d.y).toBe(0);
		const f = dragDelta('free', 100, -80, 0, 100, 80);
		close(f.x, 1);
		close(f.y, 1);
		close(f.z, 0);
	});

	it('edge-on planes are hidden; hits find centre, planes and arrows', () => {
		const V0 = axisVectors(Math.PI / 2, 100, 100);
		expect(planeOpen(V0, 'xy')).toBeLessThan(0.3);
		const g0 = moveGizmo(V0, 80);
		expect(g0.planes.xy).toBeUndefined();
		expect(g0.planes.xz).toBeDefined();
		const V = axisVectors(0.5, 100, 100);
		const g = moveGizmo(V, 80);
		expect(moveHit(g, 2, 3, 10)).toBe('free');
		for (const a of ['x', 'y', 'z'] as const) expect(moveHit(g, g.arrows[a][0] * 0.95, g.arrows[a][1] * 0.95, 10)).toBe(a);
		const sq = g.planes.xz!;
		const cx = (sq[0][0] + sq[2][0]) / 2;
		const cy = (sq[0][1] + sq[2][1]) / 2;
		expect(moveHit(g, cx, cy, 10)).toBe('xz');
		expect(moveHit(g, 300, 300, 10)).toBeNull();
	});

	it('snap, clamp and readout', () => {
		close(snapMove(0.137, true), 0.15);
		expect(snapMove(0.137, false)).toBe(0.137);
		expect(clampMove(2)).toBe(0.8);
		expect(clampMove(-2)).toBe(-0.8);
		expect(moveReadout('x', { x: 0.12, y: 0, z: 0 }, false)).toBe('X +0.12');
		expect(moveReadout('xz', { x: 0.3, y: 0, z: 0.4 }, true)).toBe('XZ 0.50 · snap');
	});
});
