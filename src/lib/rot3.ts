/**
 * Free 3D rotation for studio items (flower heads, decorations): quaternion
 * helpers, the compact link form and the rotate-gizmo drag maths.
 *
 * A hand rotation is a world-space quaternion applied around the item's own
 * anchor (a flower head's base, a decoration's origin) on top of its automatic
 * orientation. Links store only x, y, z (×1000, w ≥ 0 rebuilt on read).
 */
export type Quat = [number, number, number, number];
export type V3 = { x: number; y: number; z: number };
export type GizmoAxis = 'x' | 'y' | 'z';
/** Stored form: [x, y, z] of a unit quaternion with w ≥ 0, 3 decimals. */
export type QStore = [number, number, number];

export const Q_ID: Quat = [0, 0, 0, 1];
export const SNAP = Math.PI / 12; // 15°

export function qNorm(q: Quat): Quat {
	const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
	return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

export function qMul(a: Quat, b: Quat): Quat {
	const [ax, ay, az, aw] = a;
	const [bx, by, bz, bw] = b;
	return [
		aw * bx + ax * bw + ay * bz - az * by,
		aw * by - ax * bz + ay * bw + az * bx,
		aw * bz + ax * by - ay * bx + az * bw,
		aw * bw - ax * bx - ay * by - az * bz,
	];
}

export function qAxis(axis: V3, angle: number): Quat {
	const l = Math.hypot(axis.x, axis.y, axis.z) || 1;
	const s = Math.sin(angle / 2) / l;
	return [axis.x * s, axis.y * s, axis.z * s, Math.cos(angle / 2)];
}

/** Rotate a vector by a unit quaternion. */
export function qRotate(q: Quat, v: V3): V3 {
	const [x, y, z, w] = q;
	// t = 2 * cross(q.xyz, v)
	const tx = 2 * (y * v.z - z * v.y);
	const ty = 2 * (z * v.x - x * v.z);
	const tz = 2 * (x * v.y - y * v.x);
	return {
		x: v.x + w * tx + (y * tz - z * ty),
		y: v.y + w * ty + (z * tx - x * tz),
		z: v.z + w * tz + (x * ty - y * tx),
	};
}

/** 3×3 row-major matrix of a unit quaternion (for fast bulk rotation). */
export function qMat(q: Quat): number[] {
	const [x, y, z, w] = q;
	return [
		1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
		2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
		2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
	];
}

export function isIdentity(q: Quat, eps = 1e-3): boolean {
	return Math.abs(q[0]) < eps && Math.abs(q[1]) < eps && Math.abs(q[2]) < eps;
}

/** Stored → quaternion (identity when missing or junk). */
export function qFrom(s: unknown): Quat {
	if (!Array.isArray(s) || s.length < 3) return Q_ID;
	const v = s.slice(0, 3).map((n) => (typeof n === 'number' && Number.isFinite(n) ? Math.max(-1, Math.min(1, n)) : 0));
	const m = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
	if (m > 1) {
		const l = Math.sqrt(m);
		return [v[0] / l, v[1] / l, v[2] / l, 0];
	}
	return [v[0], v[1], v[2], Math.sqrt(1 - m)];
}

/** Quaternion → stored form (undefined for no rotation). */
export function qStore(q: Quat): QStore | undefined {
	let n = qNorm(q);
	if (n[3] < 0) n = [-n[0], -n[1], -n[2], -n[3]];
	const r = (v: number) => Math.round(v * 1000) / 1000 || 0;
	const out: QStore = [r(n[0]), r(n[1]), r(n[2])];
	return out[0] || out[1] || out[2] ? out : undefined;
}

/** Link ints (×1000) ↔ stored form. */
export function qToInts(s?: QStore): number[] {
	return s ? s.map((v) => Math.round(v * 1000)) : [0, 0, 0];
}
export function qFromInts(a: unknown[]): QStore | undefined {
	const n = (i: number) => (typeof a[i] === 'number' && Number.isFinite(a[i]) ? Math.max(-1000, Math.min(1000, a[i] as number)) / 1000 : 0);
	return qStore(qFrom([n(0), n(1), n(2)]));
}

/**
 * The gizmo is view-aligned: X = screen right, Y = up, Z = toward the viewer.
 * Convert one of those axes to world space for a stage turned by `yaw`
 * (same convention as the renderer: view.x = x·cos + z·sin, view.z = −x·sin + z·cos).
 */
export function viewAxis(axis: GizmoAxis, yaw: number, pitch = 0): V3 {
	const c = Math.cos(yaw);
	const s = Math.sin(yaw);
	if (pitch) {
		// Tilted stage: undo the renderer's pitch (about the view x axis), then the yaw.
		const cp = Math.cos(pitch);
		const sp = Math.sin(pitch);
		const [a, b, d] = axis === 'x' ? [1, 0, 0] : axis === 'y' ? [0, 1, 0] : [0, 0, 1];
		const vz = -b * sp + d * cp;
		return { x: a * c - vz * s, y: b * cp + d * sp, z: a * s + vz * c };
	}
	if (axis === 'x') return { x: c, y: 0, z: s };
	if (axis === 'y') return { x: 0, y: 1, z: 0 };
	return { x: -s, y: 0, z: c };
}

export function snapAngle(a: number, on: boolean, step = SNAP): number {
	return on ? Math.round(a / step) * step : a;
}

/**
 * Drag angle on a ring. Rings are drawn as: Z = full circle (turn around it),
 * X = tall narrow ellipse (drag up/down to tip toward / away), Y = wide flat
 * ellipse (drag left/right to turn). (x0,y0) → (x,y) in screen px around the
 * gizmo centre (cx, cy); `r` = ring radius in px.
 */
export function ringAngle(axis: GizmoAxis, cx: number, cy: number, r: number, x0: number, y0: number, x: number, y: number): number {
	if (axis === 'z') {
		const a0 = Math.atan2(-(y0 - cy), x0 - cx);
		const a1 = Math.atan2(-(y - cy), x - cx);
		let d = a1 - a0;
		while (d > Math.PI) d -= 2 * Math.PI;
		while (d < -Math.PI) d += 2 * Math.PI;
		return d;
	}
	const k = 1 / Math.max(8, r);
	return axis === 'x' ? (y - y0) * k : (x - x0) * k;
}

/** Free trackball: horizontal drag turns around view-Y, vertical around view-X. */
export function trackball(q0: Quat, dx: number, dy: number, r: number, yaw: number, pitch = 0): Quat {
	const k = 1 / Math.max(8, r);
	const ay = qAxis(viewAxis('y', yaw, pitch), dx * k);
	const ax = qAxis(viewAxis('x', yaw, pitch), dy * k);
	return qNorm(qMul(qMul(ax, ay), q0));
}

/** Apply a ring drag of `angle` around view axis to the starting rotation. */
export function ringRotate(q0: Quat, axis: GizmoAxis, angle: number, yaw: number, pitch = 0): Quat {
	return qNorm(qMul(qAxis(viewAxis(axis, yaw, pitch), angle), q0));
}

/**
 * Which part of the gizmo is under (px, py): a ring, the inner trackball, or
 * nothing. `pad` is the ring hit half-width in px (bigger on touch).
 */
export function gizmoHit(cx: number, cy: number, r: number, px: number, py: number, pad: number): GizmoAxis | 'ball' | null {
	const dx = px - cx;
	const dy = py - cy;
	const d = Math.hypot(dx, dy);
	if (d > r + pad) return null;
	// The core stays free for moving the item itself.
	if (d < r * GIZMO_CORE) return null;
	// Distances to each ellipse (approximate: radial distance in scaled space).
	const ell = (rx: number, ry: number) => Math.abs(Math.hypot(dx / rx, dy / ry) - 1) * Math.min(rx, ry);
	const dz = Math.abs(d - r);
	const dxr = ell(r * GIZMO_THIN, r);
	const dyr = ell(r, r * GIZMO_THIN);
	const best = Math.min(dz, dxr, dyr);
	if (best <= pad) return best === dz ? 'z' : best === dxr ? 'x' : 'y';
	// The core stays free for moving the item; the band around it is the trackball.
	return d < r && d > r * GIZMO_CORE ? 'ball' : null;
}
/** Inner radius (× r) left for dragging the item itself. */
export const GIZMO_CORE = 0.4;
/** Ellipse thickness ratio for the X / Y rings. */
export const GIZMO_THIN = 0.34;

/** Degrees for the readout, −180…180. */
export function degOf(a: number): number {
	let d = Math.round((a * 180) / Math.PI);
	while (d > 180) d -= 360;
	while (d < -180) d += 360;
	return d;
}
