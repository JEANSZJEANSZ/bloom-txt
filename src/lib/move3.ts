/**
 * Move gizmo math (Blender-style translate): X/Y/Z arrows, XY/XZ/YZ plane
 * squares and a free centre handle, drawn over a yaw (plus optional view tilt) camera.
 *
 * At zero tilt the real camera has no pitch, so an axis pointing at the viewer would
 * collapse to a dot. The gizmo is drawn with a small display pitch instead:
 * every axis keeps a visible, draggable direction, and dragging along the
 * drawn arrow moves the flower along that world axis.
 */
export type MoveAxis = 'x' | 'y' | 'z';
export type MovePlane = 'xy' | 'xz' | 'yz';
export type MovePart = MoveAxis | MovePlane | 'free';
export type V2 = [number, number];
export type V3 = { x: number; y: number; z: number };

export const GIZMO_PITCH = 0.42;

/** Display pitch for the gizmo: the readable default plus the stage's real tilt. */
export function gizmoPitch(viewPitch = 0): number {
	return Math.max(0.12, Math.min(0.97, GIZMO_PITCH + viewPitch));
}
export const MOVE_LIMIT = 0.8;
/** Decorations float freely (like the butterfly), so they roam twice as far as flowers. */
export const DECO_MOVE_LIMIT = 1.6;
export const MOVE_SNAP = 0.05;
const AXES: MoveAxis[] = ['x', 'y', 'z'];
const PLANES: MovePlane[] = ['xy', 'xz', 'yz'];
const UNIT: Record<MoveAxis, V3> = { x: { x: 1, y: 0, z: 0 }, y: { x: 0, y: 1, z: 0 }, z: { x: 0, y: 0, z: 1 } };

/**
 * Screen pixels (y down) per world unit along each world axis, as drawn.
 * `pxX` / `pxY` are pixels per world unit horizontally / vertically.
 */
export function axisVectors(yaw: number, pxX: number, pxY: number, pitch = GIZMO_PITCH): Record<MoveAxis, V2> {
	const cy = Math.cos(yaw);
	const sy = Math.sin(yaw);
	const cp = Math.cos(pitch);
	const sp = Math.sin(pitch);
	const out = {} as Record<MoveAxis, V2>;
	for (const a of AXES) {
		const u = UNIT[a];
		const vx = u.x * cy + u.z * sy;
		const vz = -u.x * sy + u.z * cy;
		const up = u.y * cp - vz * sp;
		out[a] = [vx * pxX, -up * pxY];
	}
	return out;
}

const dot = (a: V2, b: V2) => a[0] * b[0] + a[1] * b[1];
const len = (a: V2) => Math.hypot(a[0], a[1]);
const cross = (a: V2, b: V2) => a[0] * b[1] - a[1] * b[0];

/** How face-on a plane handle is (0 = edge-on, 1 = square to the screen). */
export function planeOpen(V: Record<MoveAxis, V2>, p: MovePlane): number {
	const a = V[p[0] as MoveAxis];
	const b = V[p[1] as MoveAxis];
	return Math.abs(cross(a, b)) / Math.max(1e-9, len(a) * len(b));
}
export const PLANE_MIN_OPEN = 0.3;

/**
 * World offset for a pointer drag (dx, dy in screen px since the drag began).
 */
export function dragDelta(part: MovePart, dx: number, dy: number, yaw: number, pxX: number, pxY: number, V?: Record<MoveAxis, V2>, viewPitch = 0): V3 {
	V ??= axisVectors(yaw, pxX, pxY, gizmoPitch(viewPitch));
	const d: V2 = [dx, dy];
	const out = { x: 0, y: 0, z: 0 };
	if (part === 'free') {
		const right = dx / pxX;
		const up = -dy / pxY;
		// Screen right is (cos yaw, 0, sin yaw) at any tilt; screen up leans back
		// by sin(pitch) when the stage is tilted, so the flower stays under the cursor.
		const sp = Math.sin(viewPitch);
		out.x = right * Math.cos(yaw) + (sp ? up * sp * Math.sin(yaw) : 0);
		out.z = right * Math.sin(yaw) - (sp ? up * sp * Math.cos(yaw) : 0);
		out.y = up * Math.cos(viewPitch);
		return out;
	}
	if (part.length === 1) {
		const v = V[part as MoveAxis];
		out[part as MoveAxis] = dot(d, v) / Math.max(1e-9, dot(v, v));
		return out;
	}
	const a = part[0] as MoveAxis;
	const b = part[1] as MoveAxis;
	const va = V[a];
	const vb = V[b];
	const det = cross(va, vb);
	if (Math.abs(det) < 1e-9) return out;
	out[a] = cross(d, vb) / det;
	out[b] = cross(va, d) / det;
	return out;
}

export const clampMove = (v: number, lim = MOVE_LIMIT) => Math.max(-lim, Math.min(lim, v));
export const snapMove = (v: number, on: boolean) => (on ? Math.round(v / MOVE_SNAP) * MOVE_SNAP : v);

/** Drawn gizmo: arrow tips and plane squares relative to the centre (px). */
export type MoveGizmo = { arrows: Record<MoveAxis, V2>; planes: Partial<Record<MovePlane, V2[]>>; length: number };
const P0 = 0.26;
const P1 = 0.48;

export function moveGizmo(V: Record<MoveAxis, V2>, length: number): MoveGizmo {
	const s = Math.max(len(V.x), len(V.y), len(V.z), 1e-9);
	const arrows = {} as Record<MoveAxis, V2>;
	for (const a of AXES) arrows[a] = [(V[a][0] / s) * length, (V[a][1] / s) * length];
	const planes: MoveGizmo['planes'] = {};
	for (const p of PLANES) {
		if (planeOpen(V, p) < PLANE_MIN_OPEN) continue;
		const A = arrows[p[0] as MoveAxis];
		const B = arrows[p[1] as MoveAxis];
		const at = (u: number, v: number): V2 => [A[0] * u + B[0] * v, A[1] * u + B[1] * v];
		planes[p] = [at(P0, P0), at(P1, P0), at(P1, P1), at(P0, P1)];
	}
	return { arrows, planes, length };
}

function segDist(p: V2, a: V2, b: V2): number {
	const ab: V2 = [b[0] - a[0], b[1] - a[1]];
	const t = Math.max(0, Math.min(1, dot([p[0] - a[0], p[1] - a[1]], ab) / Math.max(1e-9, dot(ab, ab))));
	return Math.hypot(p[0] - a[0] - ab[0] * t, p[1] - a[1] - ab[1] * t);
}

/** Which handle is under (px, py), relative to the gizmo centre. */
export function moveHit(g: MoveGizmo, px: number, py: number, tol: number): MovePart | null {
	const p: V2 = [px, py];
	if (Math.hypot(px, py) <= Math.max(9, tol * 0.9)) return 'free';
	for (const pl of PLANES) {
		if (!g.planes[pl]) continue;
		const A = g.arrows[pl[0] as MoveAxis];
		const B = g.arrows[pl[1] as MoveAxis];
		const det = cross(A, B);
		if (Math.abs(det) < 1e-9) continue;
		const u = cross(p, B) / det;
		const v = cross(A, p) / det;
		const pad = tol / Math.max(1, g.length) / 2;
		if (u >= P0 - pad && u <= P1 + pad && v >= P0 - pad && v <= P1 + pad) return pl;
	}
	let best: MoveAxis | null = null;
	let bd = tol;
	for (const a of AXES) {
		const A = g.arrows[a];
		const d = segDist(p, [A[0] * 0.18, A[1] * 0.18], [A[0] * 1.12, A[1] * 1.12]);
		if (d < bd) {
			bd = d;
			best = a;
		}
	}
	return best;
}

export function moveReadout(part: MovePart, d: V3, snap: boolean): string {
	const f = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)}`;
	const tail = snap ? ' · snap' : '';
	if (part.length === 1) return `${part.toUpperCase()} ${f(d[part as MoveAxis])}${tail}`;
	const dist = Math.hypot(d.x, d.y, d.z).toFixed(2);
	return `${part === 'free' ? 'free' : part.toUpperCase()} ${dist}${tail}`;
}
