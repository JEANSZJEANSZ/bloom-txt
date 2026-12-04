/**
 * View tilt (camera pitch) shared by the gift page and the maker stage. It is a
 * view-only angle: never saved in the gift or the history. Positive looks down
 * from above (the `pitch` option of the 3D renderer).
 */
export const TILT_MAX = 0.55;
/** Radians of tilt per stage-width of vertical drag. */
const TILT_PER_WIDTH = 1.6;
const TILT_V_MAX = 3;
/** Fraction of the tilt velocity left after one 60 fps frame of coasting. */
const TILT_DAMP = 0.88;
/** Per-second pull back toward level when "drifting home" (the gift page). */
const TILT_HOME = 0.8;

export type TiltState = { pitch: number; vPitch: number };

export const clampTilt = (p: number) => Math.max(-TILT_MAX, Math.min(TILT_MAX, p));

/** A vertical drag of `dy` px on a stage `wpx` wide taking `dt` seconds. */
export function tiltDrag(s: TiltState, dy: number, wpx: number, dt: number): TiltState {
	const d = (dy / wpx) * TILT_PER_WIDTH;
	return { pitch: clampTilt(s.pitch + d), vPitch: Math.max(-TILT_V_MAX, Math.min(TILT_V_MAX, d / dt)) };
}

/** One frame of coasting after release. `home` eases the tilt back to level. */
export function tiltCoast(s: TiltState, dt: number, home: boolean): TiltState {
	let pitch = clampTilt(s.pitch + s.vPitch * dt);
	let vPitch = s.vPitch * Math.pow(TILT_DAMP, dt * 60);
	if (Math.abs(vPitch) < 0.002) vPitch = 0;
	if (home) pitch += (0 - pitch) * Math.min(1, dt * TILT_HOME);
	return { pitch, vPitch };
}

/**
 * Seconds of stillness after the last drag before the tilt drifts home. The gift
 * page has always eased back the moment the hand lets go (the coast and the
 * drift run together), so this is 0; the maker shares it.
 */
export const TILT_IDLE_DELAY = 0;

export type TiltDriftState = TiltState & { idle: number };

/**
 * One frame of the shared "no gesture" tilt: coasting plus the slow drift back
 * to level once `idle` seconds have passed since the last interaction. Callers
 * set `idle` to 0 on every frame a gesture is active (and never call this then),
 * so the view never moves under the user's hand.
 */
export function tiltDrift(s: TiltDriftState, dt: number, delay = TILT_IDLE_DELAY): TiltDriftState {
	const idle = s.idle + dt;
	return { ...tiltCoast(s, dt, idle >= delay), idle };
}
