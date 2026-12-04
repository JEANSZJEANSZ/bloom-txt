import { describe, expect, it } from 'vitest';
import { dragDelta, gizmoPitch } from './move3';
import { renderBouquet } from './render';
import { viewAxis } from './rot3';
import { clampTilt, TILT_MAX, tiltCoast, tiltDrag, tiltDrift } from './tilt';
import type { Placement } from './types';

const F: Placement[] = [{ id: 'tulip', color: 'pink' } as unknown as Placement, { id: 'rose', color: 'pink', t: { x: 0.3 } } as unknown as Placement];

describe('view tilt', () => {
	it('clamps and coasts like the gift page', () => {
		let s = tiltDrag({ pitch: 0, vPitch: 0 }, 1000, 400, 0.016);
		expect(s.pitch).toBe(TILT_MAX);
		expect(clampTilt(-9)).toBe(-TILT_MAX);
		s = tiltCoast(s, 0.016, false);
		expect(s.pitch).toBeLessThanOrEqual(TILT_MAX);
		const rest = tiltCoast({ pitch: 0.4, vPitch: 0 }, 1, false);
		expect(rest.pitch).toBe(0.4);
		expect(tiltCoast({ pitch: 0.4, vPitch: 0 }, 1, true).pitch).toBeLessThan(0.4);
	});

	it('a free drag moves the head the same on screen tilted as level', () => {
		// The stage's px-per-world mapping is approximate (the transform is not a
		// 1:1 head shift), so compare tilted against level, not against the raw drag.
		const yaw = 0.7;
		const shift = (pitch: number, aware: boolean) => {
			const opts = { flowers: F, complete: true, particles: false, sway: false, cols: 120, rows: 70, yaw, pitch };
			const r = renderBouquet(opts);
			const cw = r.cellWorld;
			const d = dragDelta('free', 6, -4, yaw, 1 / cw, 0.55 / cw, undefined, aware ? pitch : 0);
			const m = renderBouquet({ ...opts, flowers: [F[0], { ...F[1], t: { x: 0.3 + d.x, y: d.y, z: d.z } } as Placement] }).heads[1];
			return [m.cx - r.heads[1].cx, m.cy - r.heads[1].cy];
		};
		const level = shift(0, true);
		const aware = shift(0.45, true);
		const naive = shift(0.45, false);
		const err = (v: number[]) => Math.hypot(v[0] - level[0], v[1] - level[1]);
		expect(err(aware)).toBeLessThan(0.6);
		expect(err(naive)).toBeGreaterThan(err(aware));
	});

	it('is unchanged at zero tilt', () => {
		const a = dragDelta('free', 100, -80, 0.3, 100, 80);
		const b = dragDelta('free', 100, -80, 0.3, 100, 80, undefined, 0);
		expect(a).toEqual(b);
		expect(viewAxis('z', 0.3, 0)).toEqual({ x: -Math.sin(0.3), y: 0, z: Math.cos(0.3) });
		expect(gizmoPitch(0)).toBeCloseTo(0.42);
	});

	it('view axes are unit length and match the renderer at tilt', () => {
		for (const ax of ['x', 'y', 'z'] as const) {
			const v = viewAxis(ax, 0.5, 0.4);
			expect(Math.hypot(v.x, v.y, v.z)).toBeCloseTo(1);
		}
		// screen-up on a tilted stage leans away from the viewer
		expect(viewAxis('y', 0, 0.4).z).toBeLessThan(0);
	});

	it('heads and picking track the tilt', () => {
		const near: Placement[] = [F[0], { ...F[1], t: { z: 0.6 } } as Placement];
		const flat = renderBouquet({ flowers: near, complete: true, particles: false, sway: false, cols: 120, rows: 70 });
		const tilt = renderBouquet({ flowers: near, complete: true, particles: false, sway: false, cols: 120, rows: 70, pitch: 0.5 });
		expect(Math.abs(tilt.heads[1].cy - flat.heads[1].cy)).toBeGreaterThan(2);
	});
});

describe('tilt drift home', () => {
	const run = (start: number, seconds: number, delay: number) => {
		let s = { pitch: start, vPitch: 0, idle: 0 };
		for (let i = 0; i < seconds * 60; i++) s = tiltDrift(s, 1 / 60, delay);
		return s;
	};
	it('does not move before the idle delay', () => {
		expect(run(0.4, 2.9, 3).pitch).toBe(0.4);
	});
	it('eases to level after the delay', () => {
		const mid = run(0.4, 5, 3).pitch;
		expect(mid).toBeGreaterThan(0);
		expect(mid).toBeLessThan(0.4);
		expect(Math.abs(run(0.4, 15, 3).pitch)).toBeLessThan(0.005);
		expect(Math.abs(run(-0.4, 15, 3).pitch)).toBeLessThan(0.005);
	});
	it('matches the gift page default (drift starts at once, same easing as tiltCoast home)', () => {
		const a = tiltDrift({ pitch: 0.4, vPitch: 0, idle: 0 }, 0.016);
		expect(a.pitch).toBeCloseTo(tiltCoast({ pitch: 0.4, vPitch: 0 }, 0.016, true).pitch, 12);
	});
});

