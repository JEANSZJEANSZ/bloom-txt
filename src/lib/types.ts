export const COLS = 85;
export const ROWS = 42;
export const MAX_FLOWERS = 16;
export const BLOOM_FPS = 4;
export const TICK_MS = Math.round(1000 / BLOOM_FPS);

export const MAX_CRITTERS = 6;

export const LIMITS = {
	to: 40,
	from: 40,
	note: 72,
	message: 600,
	flowers: MAX_FLOWERS,
	critters: MAX_CRITTERS,
} as const;

/** A free colour picked by hand: '#rrggbb' (lowercase). */
export type HexColor = `#${string}`;
/** A flower colour: one of the presets or a free '#rrggbb'. */
export type ColorId = PresetColor | HexColor;
export type PresetColor =
	| 'red'
	| 'orange'
	| 'yellow'
	| 'green'
	| 'blue'
	| 'purple'
	| 'magenta'
	| 'pink'
	| 'white';

export type FlowerId =
	| 'rose'
	| 'daisy'
	| 'tulip'
	| 'sunflower'
	| 'lavender'
	| 'poppy'
	| 'violet'
	| 'lily'
	| 'peony'
	| 'cornflower'
	| 'mum'
	| 'forgetmenot';

export type OccasionId = 'love' | 'birthday' | 'thanks' | 'surprise' | 'because';

export type CritterId = 'ladybug' | 'bee' | 'butterfly' | 'snail' | 'dragonfly' | 'firefly';

/** `id: 'custom'` is a hand-drawn friend carried in `custom`; otherwise a preset. */
export type CritterPlacement = {
	id: CritterId | 'custom';
	custom?: import('./customCritter').CustomCritter;
};

export type ColorRole =
	| 'petal'
	| 'petalDim'
	| 'center'
	| 'centerHot'
	| 'stamen'
	| 'leaf'
	| 'accent';

export type CenterStyle = 'gold' | 'dark' | 'warm' | 'yellow' | 'white' | 'brown';

export type Cell = {
	ch: string;
	color: string;
	kind: 'stem' | 'leaf' | 'flower' | 'sparkle' | 'heart' | 'critter';
	/** Packed 0xRRGGBB of `color`, when the renderer already knows it. */
	rgb?: number;
	/** 1 = seam: this cell sits just behind another surface (outlined on light paper). */
	o?: 0 | 1;
	/** Ghost cell (bouquet thinned behind a lifted flower): glyph only, no fill. */
	g?: 1;
};

export type Grid = (Cell | null)[][];

/** Hand placement on the stage, relative to the automatic dome position. */
export type FlowerTransform = {
	/** World-space nudge (about ±0.6). */
	x?: number;
	y?: number;
	z?: number;
	/** Head scale multiplier (0.5–1.8). */
	s?: number;
	/** Spin around the flower's own axis, radians (the edit card's twist = roll). */
	r?: number;
	/**
	 * Free 3D turn from the rotate gizmo: unit quaternion [x, y, z] (w ≥ 0),
	 * world space, applied around the head's base after the automatic pose.
	 */
	q?: [number, number, number];
};

export type Placement = {
	id: FlowerId;
	color: ColorId;
	/**
	 * Colour the flower is painted with when it was recoloured in the studio:
	 * a preset name or a free '#rrggbb'. `color` keeps the colour it was
	 * planted with, because the layout is seeded by id + `color`, so
	 * recolouring never reshuffles the bouquet.
	 */
	paint?: ColorId;
	/** A hand-drawn flower; `id` is then the layout base ('daisy'). */
	custom?: import('./customFlower').CustomFlower;
	/** Optional hand placement from the studio. */
	t?: FlowerTransform;
};

export type Letter = {
	to: string;
	from: string;
	note: string;
	message: string;
	occasion: OccasionId;
};

/** '3d' is the realistic shaded renderer; 'retro' is the earlier sprite-style ASCII look. */
export type RenderStyle = '3d' | 'retro';

export type Gift = {
	v: 1;
	flowers: Placement[];
	letter: Letter;
	/** Optional on older gifts; treat missing as []. */
	critters: CritterPlacement[];
	/** Optional on older gifts; treat missing as '3d'. */
	style?: RenderStyle;
	/** Grid density, 0 (chunky) to 100 (finest). Optional; treat missing as 100. */
	detail?: number;
	/** Optional bow colour; treat missing as the classic pink ribbon. */
	ribbon?: import('./ribbon').RibbonId;
	/** Optional music; treat missing as silence. */
	music?: import('./music').Music;
	/** Optional stage background, 6-digit hex without '#'; missing = classic night. */
	bg?: string;
	/** Optional bow style, drawn bow, wrapping paper and decorations. */
	dress?: import('./dress').Dress;
};

/**
 * A flower in the payload: [id, color] plus optional hand placement
 * [x, y, z] (hundredths), scale (percent) and spin (degrees). Hand-drawn
 * flowers use id `~N` (index into `cf`); older readers simply skip them.
 */
export type FlowerTuple = [string, string, ...number[]];

export type GiftPayload = {
	v: 1;
	f: FlowerTuple[];
	t: string;
	s: string;
	n: string;
	m: string;
	o: OccasionId;
	/** Optional so older share links keep working. */
	c?: string[];
	/** Hand-drawn friends pool: [name, inks, packed cells, 'c' | 'f']; `c` entries "~0", "~1" point here. */
	cd?: import('./customCritter').FriendTuple[];
	/** 'retro' when the sender chose the sprite renderer; omit for 3D. */
	r?: 'retro';
	/** 0–100 grid density; omit for the finest (current 3D) default. */
	d?: number;
	/** Bow / ribbon colour; omit for the classic pink. */
	b?: string;
	/** Music: a built-in song id, or `yt:VIDEOID@start-end` (older `yt:VIDEOID[@start]` still decode). Omit for silence. */
	mu?: string;
	/** Stage background colour (hex, no '#'); omit for the classic night. */
	bg?: string;
	/** Hand-drawn flowers: [sym, petalHex, centerHex, strokes, ext?]. */
	cf?: import('./customFlower').CustomTuple[];
	/** Bow style / drawn bow / wrap / decorations; omit for the classic look. */
	w?: import('./dress').DressPayload;
};
