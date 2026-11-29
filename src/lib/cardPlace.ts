/**
 * Where the selection edit card goes: never over the selected item's on-screen
 * box. Prefers the right side (arrow pointing left at the item), then left,
 * then below / above (whichever has more room), clamped inside the stage. On
 * phones the card docks as a compact sheet at the bottom of the stage, or the
 * top when the item sits down there.
 */
export type Rect = { x0: number; y0: number; x1: number; y1: number };
export type CardSide = 'right' | 'left' | 'below' | 'above' | 'dock-bottom' | 'dock-top';
export type CardPlacement = {
	/** Card top-left, in stage px. */
	x: number;
	y: number;
	side: CardSide;
	/** Arrow position along the card edge facing the item (px from the card's left / top). */
	arrow: number;
	/** False only when the stage is too small to avoid the item at all. */
	clear: boolean;
};

export function overlaps(a: Rect, b: Rect): boolean {
	return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

const clamp = (v: number, lo: number, hi: number) => (hi < lo ? lo : v < lo ? lo : v > hi ? hi : v);

export function placeCard(
	item: Rect,
	card: { w: number; h: number },
	stage: Rect,
	o: { gap?: number; margin?: number; compact?: boolean } = {},
): CardPlacement {
	const gap = o.gap ?? 14;
	const m = o.margin ?? 6;
	const { w, h } = card;
	const sx0 = stage.x0 + m;
	const sy0 = stage.y0 + m;
	const sx1 = stage.x1 - m;
	const sy1 = stage.y1 - m;
	const cx = (item.x0 + item.x1) / 2;
	const cy = (item.y0 + item.y1) / 2;
	const box = (x: number, y: number): Rect => ({ x0: x, y0: y, x1: x + w, y1: y + h });

	if (o.compact) {
		const xd = clamp((sx0 + sx1) / 2 - w / 2, sx0, sx1 - w);
		const bottom = { x: xd, y: sy1 - h, side: 'dock-bottom' as const };
		const top = { x: xd, y: sy0, side: 'dock-top' as const };
		const pick = !overlaps(box(bottom.x, bottom.y), item) ? bottom : !overlaps(box(top.x, top.y), item) ? top : null;
		if (pick) return { ...pick, arrow: clamp(cx - pick.x, 12, w - 12), clear: true };
		// Item fills the stage height: fall through to the side placement.
	}

	const room = {
		right: sx1 - (item.x1 + gap),
		left: item.x0 - gap - sx0,
		below: sy1 - (item.y1 + gap),
		above: item.y0 - gap - sy0,
	};
	const vy = clamp(cy - h / 2, sy0, sy1 - h);
	const hx = clamp(cx - w / 2, sx0, sx1 - w);
	const cand = {
		right: { x: item.x1 + gap, y: vy },
		left: { x: item.x0 - gap - w, y: vy },
		below: { x: hx, y: item.y1 + gap },
		above: { x: hx, y: item.y0 - gap - h },
	};
	const fits = {
		right: room.right >= w && h <= sy1 - sy0,
		left: room.left >= w && h <= sy1 - sy0,
		below: room.below >= h && w <= sx1 - sx0,
		above: room.above >= h && w <= sx1 - sx0,
	};
	const vert: ('below' | 'above')[] = room.below >= room.above ? ['below', 'above'] : ['above', 'below'];
	const order: ('right' | 'left' | 'below' | 'above')[] = ['right', 'left', ...vert];
	let side = order.find((s) => fits[s]);
	let clear = true;
	if (!side) {
		// Nothing fits cleanly: take the side with the most relative room.
		clear = false;
		side = order.reduce((a, b) => (room[b] / (b === 'right' || b === 'left' ? w : h) > room[a] / (a === 'right' || a === 'left' ? w : h) ? b : a));
	}
	const p = cand[side];
	const x = clamp(p.x, sx0, sx1 - w);
	const y = clamp(p.y, sy0, sy1 - h);
	if (!clear) clear = !overlaps(box(x, y), item);
	const arrow = side === 'right' || side === 'left' ? clamp(cy - y, 12, h - 12) : clamp(cx - x, 12, w - 12);
	return { x, y, side, arrow, clear };
}
