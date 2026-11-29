/**
 * The sealed letter on the gift page, built from glyph tiles so it can crack
 * apart into particles. Pure data: the FX layer draws and animates it.
 */
import { graphemes } from './glyphs';

export type TileKind = 'paper' | 'edge' | 'flap' | 'seal' | 'text' | 'stamp' | 'shadow';

export type Tile = {
	c: number;
	r: number;
	ch: string;
	fg: string;
	/** Cell fill; '' for none. */
	bg: string;
	kind: TileKind;
};

export const ENV_INK = '#14110f';
export const ENV_PAPER = '#f1e9dc';
export const ENV_PAPER_2 = '#e8dcc8';
export const ENV_ORANGE = '#ff5b2e';
export const ENV_ACID = '#d7ff3d';

export type EnvelopeSpec = { cols: number; rows: number; tiles: Tile[]; seal: { c: number; r: number } };

function put(map: Map<string, Tile>, t: Tile) {
	map.set(`${t.c},${t.r}`, t);
}

export function envelopeArt(to: string, from: string, cols = 44, rows = 19): EnvelopeSpec {
	cols = Math.max(24, cols | 0);
	rows = Math.max(12, rows | 0);
	const map = new Map<string, Tile>();
	const midC = Math.floor(cols / 2);
	const tipR = Math.floor(rows * 0.56);
	for (let r = 0; r < rows; r++) {
		for (let c = 0; c < cols; c++) {
			const edge = r === 0 || r === rows - 1 || c === 0 || c === cols - 1;
			let ch = ' ';
			if (edge) {
				ch =
					r === 0 && c === 0
						? '┏'
						: r === 0 && c === cols - 1
							? '┓'
							: r === rows - 1 && c === 0
								? '┗'
								: r === rows - 1 && c === cols - 1
									? '┛'
									: r === 0 || r === rows - 1
										? '━'
										: '┃';
			}
			put(map, { c, r, ch, fg: ENV_INK, bg: (r + c) % 2 ? ENV_PAPER : ENV_PAPER, kind: edge ? 'edge' : 'paper' });
		}
	}
	// Flap: two diagonals from the top corners down to the tip.
	for (let r = 1; r <= tipR; r++) {
		const t = r / tipR;
		const cl = Math.round(1 + t * (midC - 1.5));
		const cr = Math.round(cols - 2 - t * (midC - 1.5));
		if (cl < cr) {
			put(map, { c: cl, r, ch: '╲', fg: ENV_INK, bg: ENV_PAPER, kind: 'flap' });
			put(map, { c: cr, r, ch: '╱', fg: ENV_INK, bg: ENV_PAPER, kind: 'flap' });
			// the flap is a slightly darker paper
			for (let c = cl + 1; c < cr; c++) {
				const k = map.get(`${c},${r}`);
				if (k && k.kind === 'paper') k.bg = ENV_PAPER_2;
			}
		}
	}
	// Back folds: faint lines from the bottom corners.
	for (let r = rows - 2; r > tipR + 1; r--) {
		const t = (rows - 1 - r) / (rows - 1 - tipR);
		const cl = Math.round(1 + t * (midC * 0.62));
		const cr = Math.round(cols - 2 - t * (midC * 0.62));
		for (const [c, ch] of [
			[cl, '╱'],
			[cr, '╲'],
		] as const) {
			const k = map.get(`${c},${r}`);
			if (k && k.kind === 'paper') {
				k.ch = ch;
				k.fg = '#b9a98f';
			}
		}
	}
	// Wax seal at the tip.
	const seal = { c: midC, r: tipR };
	const sealArt = [' ▄██▄ ', '██✿ ██', ' ▀██▀ '];
	for (let y = 0; y < sealArt.length; y++) {
		const row = Array.from(sealArt[y]);
		for (let x = 0; x < row.length; x++) {
			const c = seal.c - 3 + x;
			const r = seal.r - 1 + y;
			const ch = row[x];
			if (ch === ' ') continue;
			put(map, {
				c,
				r,
				ch: ch === '✿' ? '✿' : ch === '█' ? ' ' : ch,
				fg: ch === '✿' ? ENV_PAPER : ENV_ORANGE,
				bg: ch === '█' || ch === '✿' ? ENV_ORANGE : '',
				kind: 'seal',
			});
		}
	}
	// Stamp, top right.
	const sc = cols - 7;
	const stamp = ['╭──╮', '│✿✿│', '╰──╯'];
	for (let y = 0; y < 3; y++) {
		const row = Array.from(stamp[y]);
		for (let x = 0; x < 4; x++) {
			put(map, { c: sc + x, r: 2 + y, ch: row[x], fg: ENV_INK, bg: ENV_ACID, kind: 'stamp' });
		}
	}
	// Postmark, top left.
	const pm = 'BLOOM.TXT · AIR MAIL';
	Array.from(pm).forEach((ch, i) => {
		const c = 3 + i;
		if (c < sc - 2 && map.get(`${c},2`)?.kind === 'paper') put(map, { c, r: 2, ch, fg: '#8a7a64', bg: ENV_PAPER, kind: 'text' });
	});
	// Address lines.
	const line = (label: string, name: string, r: number) => {
		const g = [...Array.from(label), ...graphemes(name.trim() || '—')].slice(0, cols - 6);
		const start = Math.max(3, Math.floor((cols - g.length) / 2));
		g.forEach((ch, i) => {
			const c = start + i;
			const k = map.get(`${c},${r}`);
			if (k && (k.kind === 'paper' || k.kind === 'flap')) {
				k.ch = ch;
				k.fg = i < label.length ? ENV_ORANGE : ENV_INK;
				k.kind = 'text';
			}
		});
	};
	line('TO  ', to, rows - 4);
	if (from.trim()) line('FROM  ', from, rows - 2 > tipR + 2 ? rows - 3 : rows - 4);
	// Hard offset shadow (right and bottom), one cell deep.
	const tiles = [...map.values()];
	for (let r = 1; r <= rows; r++) tiles.unshift({ c: cols, r, ch: ' ', fg: ENV_ORANGE, bg: ENV_ORANGE, kind: 'shadow' });
	for (let c = 1; c < cols; c++) tiles.unshift({ c, r: rows, ch: ' ', fg: ENV_ORANGE, bg: ENV_ORANGE, kind: 'shadow' });
	return { cols, rows, tiles, seal };
}
