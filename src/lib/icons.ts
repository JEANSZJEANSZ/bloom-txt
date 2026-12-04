// In-house UI icons: SVG path data on a 16x16 viewBox. Drawn as strokes
// (1.5 wide, round caps/joins, currentColor). Plain strings are stroke-only;
// `{ d, fill: true }` is also filled with currentColor (play, heart, ...).
// Used by Icon.svelte (DOM) and drawIcon() in videoExport.ts (canvas).
export type IconName =
	| 'trash' | 'close' | 'plus' | 'minus' | 'pencil'
	| 'play' | 'pause' | 'stop' | 'record'
	| 'rotate-cw' | 'rotate-ccw' | 'refresh' | 'undo' | 'redo'
	| 'note' | 'notes' | 'sound-off'
	| 'flower' | 'sparkle' | 'heart' | 'star'
	| 'layers' | 'move' | 'chevron-left' | 'chevron-right' | 'arrow-right'
	| 'download' | 'share' | 'copy' | 'eraser' | 'check' | 'hue' | 'swap';

export type IconPath = string | { d: string; fill: true };

export const ICONS: Record<IconName, IconPath[]> = {
	trash: ['M2 4h12M6 4V2.5h4V4', 'M3.5 4l.7 9.5h7.6l.7-9.5', 'M6.5 6.5v4M9.5 6.5v4'],
	close: ['M3.5 3.5l9 9M12.5 3.5l-9 9'],
	plus: ['M8 3v10M3 8h10'],
	minus: ['M3 8h10'],
	pencil: ['M10.5 2.5l3 3-8 8H2.5v-3z', 'M9 4l3 3'],
	play: [{ d: 'M5 3v10l8-5z', fill: true }],
	pause: [{ d: 'M4.5 3h2.5v10H4.5zM9 3h2.5v10H9z', fill: true }],
	stop: [{ d: 'M3.5 3.5h9v9h-9z', fill: true }],
	record: ['M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z', { d: 'M8 5.8a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4z', fill: true }],
	'rotate-cw': ['M13 8a5 5 0 1 1-1.6-3.7', 'M12.8 1.8V5H9.6'],
	'rotate-ccw': ['M3 8a5 5 0 1 0 1.6-3.7', 'M3.2 1.8V5h3.2'],
	refresh: ['M3 8a5 5 0 0 1 8.5-3.5', 'M12 2v3H9', 'M13 8a5 5 0 0 1-8.5 3.5', 'M4 14v-3h3'],
	undo: ['M5 3L2.5 6 5 9', 'M2.5 6h7a3.5 3.5 0 0 1 0 7H6'],
	redo: ['M11 3l2.5 3L11 9', 'M13.5 6h-7a3.5 3.5 0 0 0 0 7H10'],
	note: ['M7 11.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0z', 'M7 11.5V2.5c.5 2.5 4 2.5 4 5.5'],
	notes: ['M6 11.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0z', 'M14 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0z', 'M6 11.5V3l8-1.5V10', 'M6 6l8-1.5'],
	'sound-off': ['M2.5 6h2.5L8.5 3v10L5 10H2.5z', 'M11 6l3.5 4M14.5 6L11 10'],
	flower: ['M8 7C6 5.5 6 2.5 8 2c2 .5 2 3.5 0 5z', 'M9 8c1.5-2 4.5-2 5 0-.5 2-3.5 2-5 0z', 'M8 9c2 1.5 2 4.5 0 5-2-.5-2-3.5 0-5z', 'M7 8c-1.5 2-4.5 2-5 0 .5-2 3.5-2 5 0z'],
	sparkle: ['M8 1.5c.6 3.9 2.6 5.9 6.5 6.5-3.9.6-5.9 2.6-6.5 6.5-.6-3.9-2.6-5.9-6.5-6.5 3.9-.6 5.9-2.6 6.5-6.5z'],
	heart: [{ d: 'M8 13.5S2 10 2 6a3 3 0 0 1 6-1 3 3 0 0 1 6 1c0 4-6 7.5-6 7.5z', fill: true }],
	star: [{ d: 'M8 1.8l1.9 4 4.3.5-3.2 3 .9 4.3L8 11.4l-3.9 2.2.9-4.3-3.2-3 4.3-.5z', fill: true }],
	layers: ['M8 2l6 3.5L8 9 2 5.5z', 'M2 8.5l6 3.5 6-3.5', 'M2 11.5l6 3 6-3'],
	move: ['M8 2v12M2 8h12', 'M6 4l2-2 2 2', 'M6 12l2 2 2-2', 'M4 6L2 8l2 2', 'M12 6l2 2-2 2'],
	'chevron-left': ['M10 3L5 8l5 5'],
	'chevron-right': ['M6 3l5 5-5 5'],
	'arrow-right': ['M2.5 8h11', 'M9 3.5L13.5 8 9 12.5'],
	download: ['M8 2v8', 'M4.5 6.5L8 10l3.5-3.5', 'M2.5 13.5h11'],
	share: ['M8 10V2', 'M4.5 5.5L8 2l3.5 3.5', 'M3 9v4.5h10V9'],
	copy: ['M5.5 5.5h8v8h-8z', 'M10.5 5.5v-3h-8v8h3'],
	eraser: ['M9.5 2.8l3.7 3.7-6.2 6.2H4.3L2.8 11.2z', 'M5.8 6.5l3.7 3.7', 'M8.5 13.2h5'],
	check: ['M3 8.5l3.5 3.5L13 4.5'],
	hue: ['M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z', { d: 'M8 2.5a5.5 5.5 0 0 1 0 11z', fill: true }],
	swap: ['M2 5.5h12', 'M11 2.5l3 3-3 3', 'M14 10.5H2', 'M5 7.5l-3 3 3 3'],
};
