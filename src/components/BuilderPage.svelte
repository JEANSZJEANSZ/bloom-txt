<script lang="ts">
	import Icon from './Icon.svelte';
	import { onDestroy, onMount, tick } from 'svelte';
	import { DEFAULT_CRITTERS, DEFAULT_FLOWERS, EMPTY_LETTER } from '../lib/defaults';
	import { FLOWER_BY_ID } from '../lib/flowers';
	import { COLOR_ORDER, isHexColor, isPresetColor, paintOf, PETAL, petalOf } from '../lib/palette';
	import { copyPlainText, downloadPng } from '../lib/export';
	import { encodeGift, giftHash, giftUrl } from '../lib/share';
	import { ShortLinker } from '../lib/shortlink';
	import { surpriseBouquet, surpriseCritters } from '../lib/surprise';
	import { clampDetail, DEFAULT_DETAIL, DEFAULT_STYLE, isRenderStyle, styleOf } from '../lib/look';
	import { DEFAULT_MUSIC, encodeMusic, musicOf, type Music } from '../lib/music';
	import { DEFAULT_RIBBON, ribbonOf, type RibbonId } from '../lib/ribbon';
	import { bgOf, DEFAULT_BG, hexHsl, hslHex } from '../lib/backdrop';
	import { stageBg } from '../lib/draw';
	import {
		customKey,
		decodeCustom,
		encodeCustom,
		MAX_CUSTOM_FLOWERS,
		nearestColorId,
		CUSTOM_BASE,
		mapCustomColors,
		tintCustom,
		type CustomFlower,
	} from '../lib/customFlower';
	import { cleanDecoText, cleanDress, DECO_META, MAX_DECOS, MAX_DRAWN_DECOS, settleDress, type Deco, type DecoId, type DrawnBow, type Dress } from '../lib/dressUi';
	import { DECO_MOVE_LIMIT } from '../lib/move3';
	import { createHistory } from '../lib/history';
	import { isMuted, onMuteChange, setMuted, sfx } from '../lib/sfx';
	import {
		LIMITS,
		type ColorId,
		type CritterId,
		type CritterPlacement,
		type FlowerTransform,
		type Gift,
		type Letter,
		type Placement,
		type RenderStyle,
	} from '../lib/types';
	import { normalizeCritters } from '../lib/critters';
	import type { CustomCritter } from '../lib/customCritter';
	import CritterPicker from './CritterPicker.svelte';
	import LetterEditor from './LetterEditor.svelte';
	import RibbonPicker from './RibbonPicker.svelte';
	import MusicPicker from './MusicPicker.svelte';
	import LandingHero from './LandingHero.svelte';
	import StudioStage, { type MovePhase, type StageTool, type StudioHandle } from './StudioStage.svelte';
	import type { MoveAxis } from '../lib/move3';
	import SeedTray from './SeedTray.svelte';
	import BgPicker from './BgPicker.svelte';
	import Sketchbook from './Sketchbook.svelte';
	import BowSketch from './BowSketch.svelte';
	import DecoSketch from './DecoSketch.svelte';
	import FriendSketch from './FriendSketch.svelte';
	import DressPanel from './DressPanel.svelte';
	import FlowerPreview from './FlowerPreview.svelte';
	import PctInput from './PctInput.svelte';
	import ColorPick from './ColorPick.svelte';
	import WrapSketch from './WrapSketch.svelte';
	import type { WrapTile } from '../lib/wrapTile';
	import { forgetSketch } from '../lib/forgetSketch';
	import { qFrom, qStore } from '../lib/rot3';

	const DRAFT_KEY = 'bloom-txt:draft';

	/* --------------------------------------------------------------- draft */

	function cleanCustom(c: unknown): CustomFlower | null {
		try {
			return c ? decodeCustom(encodeCustom(c as CustomFlower)) : null;
		} catch {
			return null;
		}
	}

	function cleanFlowers(raw: unknown[]): Placement[] {
		const out: Placement[] = [];
		for (const r of raw) {
			const f = r as Placement;
			if (!f || typeof f !== 'object' || !FLOWER_BY_ID[f.id] || !(isPresetColor(f.color) || isHexColor(f.color))) continue;
			const p: Placement = { id: f.id, color: f.color };
			if (!f.custom && f.paint !== f.color && (isPresetColor(f.paint) || isHexColor(f.paint))) p.paint = f.paint;
			if (f.custom) {
				const c = cleanCustom(f.custom);
				if (!c) continue;
				p.custom = c;
			}
			if (f.t && typeof f.t === 'object') p.t = cleanT(f.t);
			out.push(p);
		}
		return out.slice(0, LIMITS.flowers);
	}

	function loadDraft() {
		const fallback = {
			flowers: [...DEFAULT_FLOWERS],
			letter: { ...EMPTY_LETTER },
			critters: [...DEFAULT_CRITTERS],
			style: DEFAULT_STYLE,
			detail: DEFAULT_DETAIL,
			ribbon: DEFAULT_RIBBON,
			music: DEFAULT_MUSIC,
			bg: DEFAULT_BG,
			sketches: [] as CustomFlower[],
			dress: {} as Dress,
		};
		try {
			const raw = localStorage.getItem(DRAFT_KEY);
			if (!raw) return fallback;
			const d = JSON.parse(raw);
			if (!Array.isArray(d.flowers)) throw new Error('bad draft');
			return {
				flowers: cleanFlowers(d.flowers),
				letter: { ...EMPTY_LETTER, ...d.letter },
				critters: normalizeCritters(d.critters, LIMITS.critters),
				style: isRenderStyle(d.style) ? d.style : DEFAULT_STYLE,
				detail: clampDetail(d.detail, DEFAULT_DETAIL),
				ribbon: ribbonOf(d.ribbon),
				music: musicOf(d.music),
				bg: bgOf(d.bg),
				sketches: (Array.isArray(d.sketches) ? d.sketches : []).map(cleanCustom).filter(Boolean).slice(0, 6) as CustomFlower[],
				dress: cleanDress(d.dress) ?? {},
			};
		} catch {
			return fallback;
		}
	}

	const draft = loadDraft();
	let flowers: Placement[] = $state(draft.flowers);
	let letter: Letter = $state(draft.letter);
	let critters: CritterPlacement[] = $state(draft.critters);
	let style: RenderStyle = $state(draft.style);
	let detail: number = $state(draft.detail);
	let ribbon: RibbonId = $state(draft.ribbon);
	let music: Music = $state(draft.music);
	let bg: string = $state(draft.bg);
	let sketches: CustomFlower[] = $state(draft.sketches);
	let dress: Dress = $state(draft.dress);
	let selDeco = $state(-1);
	let bowDrawing = $state(false);
	/* Draw-your-own decoration: `edit` is the deco index being redrawn, -1 for a new one. */
	let decoDrawing = $state<{ edit: number } | null>(null);
	let paperDrawing = $state(false);
	let friendDrawing = $state<null | { edit?: number }>(null);
	let hudH = $state(0);

	let selected = $state(-1);
	let chapter = $state<1 | 2 | 3 | 4>(1);
	let status = $state('');
	let muted = $state(isMuted());
	let rotating = $state(true);
	/* Stage tool: a click only selects; MOVE / ROTATE (G / R) show their gizmo. */
	let tool = $state<StageTool>('select');
	let axisLock = $state<MoveAxis | null>(null);
	let more = $state(false);
	let layersOpen = $state(false);
	function setTool(t: StageTool) {
		const next = tool === t ? 'select' : t;
		tool = next;
		axisLock = null;
		more = false;
		if (next !== 'select') sfx('tick', next === 'move' ? 1.1 : 1.25);
	}
	function lockAxis(a: MoveAxis) {
		if (tool === 'select') tool = 'move';
		axisLock = axisLock === a ? null : a;
		sfx('tick', 1.4);
	}
	$effect(() => {
		if (selected < 0 && selDeco < 0 && (tool !== 'select' || axisLock)) {
			tool = 'select';
			axisLock = null;
		}
	});
	$effect(() => {
		void selected;
		void selDeco;
		more = false;
	});
	let drawing = $state<null | { edit?: number }>(null);
	let cheats = $state(false);
	let sheetOpen = $state(false);
	let mobile = $state(false);

	const gift = $derived<Gift>({
		v: 1,
		flowers,
		letter,
		critters,
		...(styleOf(style) === 'retro' ? { style: 'retro' as const } : {}),
		...(clampDetail(detail) !== DEFAULT_DETAIL ? { detail: clampDetail(detail) } : {}),
		...(ribbonOf(ribbon) !== DEFAULT_RIBBON ? { ribbon: ribbonOf(ribbon) } : {}),
		...(encodeMusic(music) ? { music } : {}),
		...(bgOf(bg) !== DEFAULT_BG ? { bg: bgOf(bg) } : {}),
		...(cleanDress(dress) ? { dress: cleanDress(dress) } : {}),
	});
	const decos = $derived(dress.deco ?? []);
	const selD = $derived(selDeco >= 0 ? decos[selDeco] : undefined);
	const linkLength = $derived(flowers.length ? giftUrl(gift).length : 0);
	const tone = $derived(stageBg(bgOf(bg)));
	const vaseFull = $derived(flowers.length >= LIMITS.flowers);
	const customKeys = $derived(new Set(flowers.filter((f) => f.custom).map((f) => customKey(f.custom!))));
	const sel = $derived(selected >= 0 ? flowers[selected] : undefined);

	$effect(() => {
		const snapshot = JSON.stringify({
			flowers,
			letter,
			critters,
			style,
			detail: clampDetail(detail),
			ribbon: ribbonOf(ribbon),
			music,
			bg: bgOf(bg),
			sketches,
			dress,
		});
		try {
			localStorage.setItem(DRAFT_KEY, snapshot);
		} catch {
			/* private mode */
		}
	});

	$effect(() => {
		if (selected >= flowers.length) selected = -1;
		if (selDeco >= (dress.deco?.length ?? 0)) selDeco = -1;
	});

	/* ------------------------------------------------------------- history */

	type Snap = {
		flowers: Placement[];
		critters: CritterPlacement[];
		ribbon: RibbonId;
		bg: string;
		style: RenderStyle;
		detail: number;
		dress: Dress;
	};
	const history = createHistory<Snap>(100);
	let histTick = $state(0);
	const canUndo = $derived(histTick >= 0 && history.canUndo());
	const canRedo = $derived(histTick >= 0 && history.canRedo());

	function snap(): Snap {
		return $state.snapshot({ flowers, critters, ribbon, bg, style, detail, dress }) as Snap;
	}
	function restore(s: Snap) {
		applying = true;
		flowers = s.flowers;
		critters = s.critters;
		ribbon = s.ribbon;
		bg = s.bg;
		style = s.style;
		detail = s.detail;
		dress = s.dress ?? {};
	}

	/*
	 * Every change (stage drags, keys, pickers, bound controls) is recorded
	 * by watching the snapshot: a burst of edits within 350ms becomes one
	 * undo step that returns to the state before the burst.
	 */
	let stable: Snap | null = null;
	let pendingFrom: Snap | null = null;
	let applying = false;
	let histTimer = 0;
	function flushHistory() {
		clearTimeout(histTimer);
		if (pendingFrom) {
			history.push(pendingFrom);
			pendingFrom = null;
			histTick++;
		}
	}
	$effect(() => {
		const s = snap();
		if (!stable || applying) {
			applying = false;
			stable = s;
			return;
		}
		if (!pendingFrom) {
			pendingFrom = stable;
			histTick++;
		}
		stable = s;
		clearTimeout(histTimer);
		histTimer = window.setTimeout(flushHistory, 350);
	});

	/** Apply an edit (history is recorded by the snapshot watcher). */
	function commit(edit: () => void) {
		edit();
	}
	function undo() {
		flushHistory();
		const s = history.undo(snap());
		if (!s) return;
		restore(s);
		histTick++;
		sfx('tick', 0.7);
		flash('Undone');
	}
	function redo() {
		flushHistory();
		const s = history.redo(snap());
		if (!s) return;
		restore(s);
		histTick++;
		sfx('tick', 1.2);
		flash('Redone');
	}

	/* -------------------------------------------------------------- status */

	let statusTimer = 0;
	/** Undo for the last removed drawing (the tray isn't part of the edit history). */
	let forgetUndo = $state<{ sketches: CustomFlower[]; flowers: Placement[] } | null>(null);
	function forgetDrawing(i: number) {
		const r = forgetSketch(sketches, $state.snapshot(flowers) as Placement[], i);
		if (r.sketches === sketches) return;
		sketches = r.sketches;
		if (r.removed) {
			selected = -1;
			commit(() => (flowers = r.flowers));
		}
		sfx('thud');
		flash(`Removed Mine no.${i + 1}${r.removed ? ` and ${r.removed === 1 ? 'its flower' : `${r.removed} flowers`} from the bouquet` : ''}`, 6000);
		forgetUndo = r.undo;
	}
	function undoForget() {
		const u = forgetUndo;
		if (!u) return;
		forgetUndo = null;
		sketches = u.sketches;
		commit(() => (flowers = u.flowers));
		status = '';
		sfx('pop', 1.1);
		flash('Drawing restored');
	}

	function flash(msg: string, ms = 2400) {
		if (!msg.startsWith('Removed Mine')) forgetUndo = null;
		status = msg;
		clearTimeout(statusTimer);
		statusTimer = window.setTimeout(() => {
			status = '';
			forgetUndo = null;
		}, ms);
	}

	/* ---------------------------------------------------------------- edit */

	function clampN(v: number, lo: number, hi: number) {
		return Math.max(lo, Math.min(hi, v));
	}
	function cleanT(t: FlowerTransform): FlowerTransform | undefined {
		const out: FlowerTransform = {};
		const x = clampN(Number(t.x) || 0, -0.8, 0.8);
		const y = clampN(Number(t.y) || 0, -0.8, 0.8);
		const z = clampN(Number(t.z) || 0, -0.8, 0.8);
		const s = clampN(Number(t.s) || 1, 0.5, 1.8);
		let r = Number(t.r) || 0;
		r = Math.atan2(Math.sin(r), Math.cos(r));
		if (Math.abs(x) > 0.004) out.x = x;
		if (Math.abs(y) > 0.004) out.y = y;
		if (Math.abs(z) > 0.004) out.z = z;
		if (Math.abs(s - 1) > 0.004) out.s = s;
		if (Math.abs(r) > 0.01) out.r = r;
		const q = qStore(qFrom(t.q));
		if (q) out.q = q;
		return Object.keys(out).length ? out : undefined;
	}
	function setT(i: number, t: FlowerTransform) {
		flowers = flowers.map((f, j) => {
			if (j !== i) return f;
			const next = { ...f };
			const c = cleanT(t);
			if (c) next.t = c;
			else delete next.t;
			return next;
		});
	}

	let stage = $state<StudioHandle | undefined>(undefined);

	function canAddCustom(c?: CustomFlower) {
		if (!c) return true;
		return customKeys.has(customKey(c)) || customKeys.size < MAX_CUSTOM_FLOWERS;
	}

	function add(p: Placement, at?: { x: number; y: number }) {
		if (vaseFull) {
			sfx('thud');
			flash('The vase is full — 16 stems max.');
			return false;
		}
		if (!canAddCustom(p.custom)) {
			sfx('thud');
			flash(`Up to ${MAX_CUSTOM_FLOWERS} hand-drawn flowers per bouquet.`);
			return false;
		}
		commit(() => {
			flowers = [...flowers, $state.snapshot(p) as Placement];
		});
		const i = flowers.length - 1;
		selected = i;
		stage?.bloom(i);
		sfx('pop', 0.9 + Math.random() * 0.3);
		burstSoon(i, at);
		return true;
	}

	function remove(i: number) {
		if (i < 0 || i >= flowers.length) return;
		const p = stage?.headPoint(i);
		commit(() => {
			flowers = flowers.filter((_, j) => j !== i);
		});
		selected = -1;
		sfx('thud');
		if (p) burst(p.x, p.y, '#14110f', 10);
	}

	function duplicate(i: number) {
		const f = flowers[i];
		if (!f) return;
		const t = { ...(f.t ?? {}) };
		t.x = clampN((t.x ?? 0) + 0.14, -0.8, 0.8);
		t.y = clampN((t.y ?? 0) - 0.05, -0.8, 0.8);
		add({ ...f, t: cleanT(t) });
	}

	function recolor(i: number, dir = 1) {
		const f = flowers[i];
		if (!f) return;
		commit(() => {
			if (f.custom) {
				const shift = (hex: string) => {
					const h = hexHsl(hex);
					return hslHex((h.h + 30 * dir + 360) % 360, Math.max(0.5, h.s), clampN(h.l, 0.25, 0.8));
				};
				const custom = mapCustomColors(f.custom, shift);
				// `color` stays put: it seeds the layout, so the bouquet doesn't reshuffle.
				flowers = flowers.map((x, j) => (j === i ? { ...x, custom } : x));
			} else {
				const k = COLOR_ORDER.indexOf(paintOf(f) as (typeof COLOR_ORDER)[number]);
				const color = COLOR_ORDER[(k + dir + COLOR_ORDER.length) % COLOR_ORDER.length];
				setColor(i, color, false);
				return;
			}
		});
		sfx('pluck', 1 + dir * 0.1);
	}

	/** Free colour for a preset-shape flower ('rrggbb'). */
	function setFreeColor(i: number, hex: string) {
		setColor(i, `#${hex}`, false);
	}
	let tintBase: { i: number; from: CustomFlower; made: CustomFlower | null } | null = null;
	/** Tint a drawn flower: its petal ink becomes `hex`; other inks follow the same hue / light shift. */
	function tintDrawn(i: number, hex: string) {
		const f = flowers[i];
		if (!f?.custom) return;
		if (!tintBase || tintBase.i !== i || tintBase.made !== f.custom) tintBase = { i, from: f.custom, made: null };
		const custom = tintCustom(tintBase.from, hex);
		tintBase.made = custom;
		flowers = flowers.map((x, j) => (j === i ? { ...x, custom } : x));
	}
	function setColor(i: number, color: ColorId, pluck = true) {
		const f = flowers[i];
		if (!f || f.custom) return;
		commit(() => {
			// Recolour by `paint` only; `color` seeds the layout and must not change.
			flowers = flowers.map((x, j) => {
				if (j !== i) return x;
				const { paint: _p, ...rest } = x;
				void _p;
				return color === x.color ? rest : { ...rest, paint: color };
			});
		});
		if (pluck) sfx('pluck');
	}

	function nudge(i: number, dx: number, dy: number, ds = 1, dr = 0) {
		const f = flowers[i];
		if (!f) return;
		const t = f.t ?? {};
		commit(() =>
			setT(i, {
				...t,
				x: (t.x ?? 0) + dx,
				y: (t.y ?? 0) + dy,
				s: (t.s ?? 1) * ds,
				r: (t.r ?? 0) + dr,
			}),
		);
		sfx('tick');
	}

	function resetPlacement(i: number) {
		if (!flowers[i]?.t) return;
		commit(() => setT(i, {}));
		sfx('tick', 0.9);
	}

	function select(i: number) {
		if (i < 0) selDeco = -1;
		if (i === selected) return;
		selected = i;
		if (i >= 0) {
			selDeco = -1;
			sfx('pluck', 1.15);
		}
	}

	/* --------------------------------------------------------- decorations */

	function setDecos(next: Deco[]) {
		// Drawings no decoration points at any more are dropped from the pool.
		dress = settleDress({ ...dress, deco: next });
	}
	function selectDeco(i: number) {
		selected = -1;
		if (i === selDeco) return;
		selDeco = i;
		if (i >= 0) sfx('pluck', 1.25);
	}
	function addDeco(id: DecoId) {
		if (decos.length >= MAX_DECOS) {
			sfx('thud');
			flash(`Up to ${MAX_DECOS} decorations.`);
			return;
		}
		if (id === 'mine') {
			if ((dress.art?.length ?? 0) >= MAX_DRAWN_DECOS) {
				sfx('thud');
				flash(`Up to ${MAX_DRAWN_DECOS} drawings. Duplicate one, or redraw it.`);
				return;
			}
			decoDrawing = { edit: -1 };
			return;
		}
		setDecos([...decos, id === 'tag' ? { id, text: letter.to ? cleanDecoText(`for ${letter.to}`) : 'for you' } : { id }]);
		selected = -1;
		selDeco = decos.length - 1;
		sfx('pop', 1.3);
		flash(`${DECO_META[id].name} added — drag it on the stage.`);
	}
	function setDeco(i: number, d: Deco) {
		setDecos(decos.map((x, j) => (j === i ? d : x)));
	}
	function removeDeco(i: number) {
		setDecos(decos.filter((_, j) => j !== i));
		selDeco = -1;
		sfx('thud');
	}
	function dupDeco(i: number) {
		const d = decos[i];
		if (!d || decos.length >= MAX_DECOS) return;
		setDecos([...decos, { ...d, x: clampN((d.x ?? 0) + 0.1, -DECO_MOVE_LIMIT, DECO_MOVE_LIMIT), y: clampN((d.y ?? 0) - 0.04, -DECO_MOVE_LIMIT, DECO_MOVE_LIMIT) }]);
		selDeco = decos.length - 1;
		sfx('pop', 1.2);
	}
	function nudgeDeco(i: number, dx: number, dy: number, ds = 1) {
		const d = decos[i];
		if (!d) return;
		setDeco(i, { ...d, x: clampN((d.x ?? 0) + dx, -DECO_MOVE_LIMIT, DECO_MOVE_LIMIT), y: clampN((d.y ?? 0) + dy, -DECO_MOVE_LIMIT, DECO_MOVE_LIMIT), s: clampN((d.s ?? 1) * ds, 0.5, 2) });
		sfx('tick');
	}
	function ondecomove(i: number, d: Deco, phase: MovePhase) {
		if (phase === 'move') setDeco(i, d);
		if (phase === 'end') sfx('tick', 0.9);
	}
	function onPaper(t: WrapTile) {
		paperDrawing = false;
		dress = { ...dress, wrap: 'drawn', tile: t, wrapC: undefined };
		flash('Wrapped in your paper.');
	}
	function onDecoArt(art: DrawnBow) {
		const at = decoDrawing?.edit ?? -1;
		decoDrawing = null;
		const pool = dress.art ?? [];
		const cur = at >= 0 ? decos[at] : undefined;
		if (cur && cur.id === 'mine' && cur.art !== undefined && pool[cur.art]) {
			// Redraw: every copy that shares this drawing follows it.
			dress = { ...dress, art: pool.map((p, j) => (j === cur.art ? art : p)) };
			flash('Drawing updated.');
			return;
		}
		if (decos.length >= MAX_DECOS || pool.length >= MAX_DRAWN_DECOS) return;
		dress = { ...dress, art: [...pool, art], deco: [...decos, { id: 'mine', art: pool.length }] };
		selected = -1;
		selDeco = decos.length - 1;
		sfx('pop', 1.3);
		flash('Your drawing is on — drag it on the stage.');
	}
	function onBow(b: DrawnBow) {
		bowDrawing = false;
		dress = { ...dress, bow: 'drawn', drawn: b };
		flash('Bow tied on.');
	}

	function onmove(i: number, t: FlowerTransform, phase: MovePhase) {
		if (phase === 'start') return;
		if (phase === 'move') setT(i, t);
		if (phase === 'end') sfx('tick', 0.9);
	}

	function onscale(i: number, factor: number, phase: MovePhase) {
		if (phase !== 'move') return;
		const t = flowers[i]?.t ?? {};
		setT(i, { ...t, s: (t.s ?? 1) * factor });
	}

	function surprise() {
		commit(() => {
			flowers = surpriseBouquet();
			critters = surpriseCritters();
		});
		selected = -1;
		stage?.replay();
		sfx('whoosh');
		flash('A wild little bunch, just for now.');
	}
	function clear() {
		if (!flowers.length) return;
		commit(() => {
			flowers = [];
		});
		selected = -1;
		sfx('thud');
		flash('Cleared — ⌘Z brings it back.');
	}
	function replay() {
		stage?.replay();
		sfx('chime', 0.9);
	}

	function addCritter(id: CritterId) {
		if (critters.length >= LIMITS.critters) return;
		critters = [...critters, { id }];
		sfx('pop', 1.4);
	}
	function removeCritter(index: number) {
		critters = critters.filter((_, i) => i !== index);
	}
	/** Hand-drawn friend: add a new one, or replace the one being edited. */
	function onFriend(c: CustomCritter) {
		const at = friendDrawing?.edit;
		if (at !== undefined) {
			critters = critters.map((p, i) => (i === at ? { id: 'custom', custom: c } : p));
		} else if (critters.length < LIMITS.critters) {
			critters = [...critters, { id: 'custom', custom: c }];
		}
		friendDrawing = null;
		sfx('pop', 1.4);
	}

	/* ------------------------------------------------------------- sketches */

	function onSketch(c: CustomFlower) {
		const edit = drawing?.edit;
		drawing = null;
		if (!sketches.some((s) => customKey(s) === customKey(c))) sketches = [c, ...sketches].slice(0, 6);
		if (edit !== undefined && flowers[edit]?.custom) {
			commit(() => {
				flowers = flowers.map((f, j) => (j === edit ? { ...f, custom: c, color: nearestColorId(c.petal) } : f));
			});
			stage?.bloom(edit);
			burstSoon(edit);
			return;
		}
		add({ id: CUSTOM_BASE, color: nearestColorId(c.petal), custom: c });
	}

	/* -------------------------------------------------------------- bursts */

	type Burst = { id: number; x: number; y: number; color: string; n: number };
	let bursts = $state<Burst[]>([]);
	let burstId = 0;
	const GLYPHS = ['*', '+', '✿', '·', '@', '%', ':', '❀', '°'];
	function burst(x: number, y: number, color: string, n = 16) {
		const id = ++burstId;
		const host = studioEl?.getBoundingClientRect();
		if (!host) return;
		bursts = [...bursts, { id, x: x - host.left, y: y - host.top, color, n }];
		setTimeout(() => (bursts = bursts.filter((b) => b.id !== id)), 1000);
	}
	function burstSoon(i: number, at?: { x: number; y: number }) {
		const f = flowers[i];
		const color = f?.custom ? `#${f.custom.petal}` : f ? petalOf(paintOf(f)).mid : '#ff5b2e';
		if (at) burst(at.x, at.y, color);
		requestAnimationFrame(() =>
			requestAnimationFrame(() => {
				const p = stage?.headPoint(i);
				if (p) burst(p.x, p.y, color, 22);
			}),
		);
	}

	/* --------------------------------------------------------- seed drag */

	type Ghost = { p: Placement; x: number; y: number; tx: number; ty: number; vx: number; vy: number; home: DOMRect; mode: 'drag' | 'home' | 'fly'; over: boolean };
	let ghost = $state<Ghost | null>(null);
	let ghostEl: HTMLDivElement | undefined = $state();
	let ghostRaf = 0;
	const samples: { x: number; y: number; t: number }[] = [];

	function overStage(x: number, y: number) {
		const r = stage?.rect();
		if (!r) return false;
		if (mobile && sheetEl) {
			const s = sheetEl.getBoundingClientRect();
			if (y >= s.top) return false;
		} else if (trayEl) {
			const t = trayEl.getBoundingClientRect();
			if (y >= t.top + 24 && x >= t.left && x <= t.right) return false;
		}
		return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
	}

	function ongrab(p: Placement, e: PointerEvent, from: DOMRect) {
		if (vaseFull) return;
		const cx = from.left + from.width / 2;
		const cy = from.top + from.height / 2;
		ghost = { p, x: cx, y: cy, tx: e.clientX, ty: e.clientY, vx: 0, vy: 0, home: from, mode: 'drag', over: false };
		samples.length = 0;
		samples.push({ x: e.clientX, y: e.clientY, t: performance.now() });
		sfx('pluck', 1.3);
		window.addEventListener('pointermove', gMove, { capture: true, passive: false });
		window.addEventListener('pointerup', gUp, { capture: true });
		window.addEventListener('pointercancel', gUp, { capture: true });
		if (!ghostRaf) ghostRaf = requestAnimationFrame(ghostLoop);
	}
	function gMove(e: PointerEvent) {
		if (!ghost || ghost.mode !== 'drag') return;
		e.preventDefault();
		ghost.tx = e.clientX;
		ghost.ty = e.clientY;
		const over = overStage(e.clientX, e.clientY);
		if (over !== ghost.over) ghost.over = over;
		samples.push({ x: e.clientX, y: e.clientY, t: performance.now() });
		while (samples.length > 8) samples.shift();
	}
	function gUp(e: PointerEvent) {
		window.removeEventListener('pointermove', gMove, true);
		window.removeEventListener('pointerup', gUp, true);
		window.removeEventListener('pointercancel', gUp, true);
		const g = ghost;
		if (!g) return;
		const now = performance.now();
		const old = samples.find((s) => now - s.t < 120) ?? samples[0];
		const dt = Math.max(16, now - (old?.t ?? now));
		const vy = old ? (e.clientY - old.y) / dt : 0;
		const vx = old ? (e.clientX - old.x) / dt : 0;
		const fling = vy < -0.7 && Math.abs(vy) > Math.abs(vx) * 0.8;
		if (overStage(e.clientX, e.clientY)) {
			// Plant it exactly where the live preview showed it.
			const t = cleanT({ ...(g.p.t ?? {}), ...(stage?.previewT() ?? {}) });
			const { t: _t, ...rest } = g.p;
			void _t;
			if (add(t ? { ...rest, t } : rest, { x: e.clientX, y: e.clientY })) {
				ghost = null;
				return;
			}
		} else if (fling) {
			const r = stage?.rect();
			if (r) {
				g.mode = 'fly';
				g.tx = r.left + r.width / 2;
				g.ty = r.top + r.height * 0.4;
				sfx('whoosh');
				setTimeout(() => {
					if (ghost?.mode === 'fly') {
						const at = { x: ghost.x, y: ghost.y };
						ghost = null;
						add(g.p, at);
					}
				}, 260);
				return;
			}
		}
		g.mode = 'home';
		g.tx = g.home.left + g.home.width / 2;
		g.ty = g.home.top + g.home.height / 2;
		setTimeout(() => {
			if (ghost?.mode === 'home') ghost = null;
		}, 380);
	}
	function ghostLoop() {
		ghostRaf = 0;
		const g = ghost;
		if (!g) return;
		ghostRaf = requestAnimationFrame(ghostLoop);
		const k = g.mode === 'fly' ? 0.16 : g.mode === 'home' ? 0.2 : 0.3;
		const damp = 0.62;
		g.vx = (g.vx + (g.tx - g.x) * k) * damp;
		g.vy = (g.vy + (g.ty - g.y) * k) * damp;
		g.x += g.vx;
		g.y += g.vy;
		if (ghostEl) {
			const tilt = clampN(g.vx * 1.2, -24, 24);
			const sc = g.mode === 'fly' ? 0.6 : g.mode === 'home' ? 0.7 : g.over ? 1.12 : 1;
			ghostEl.style.transform = `translate3d(${g.x.toFixed(1)}px, ${g.y.toFixed(1)}px, 0) translate(-50%, -50%) rotate(${tilt.toFixed(1)}deg) scale(${sc})`;
			// Over the stage the live preview takes over: the card fades out of the way.
			ghostEl.dataset.over = g.over && g.mode === 'drag' && !vaseFull ? '1' : '0';
		}
	}

	function onpick(p: Placement, from: DOMRect) {
		add(p, { x: from.left + from.width / 2, y: from.top });
	}

	/* ------------------------------------------------------------ export */

	/* Short link for the send tab. Made only when you press copy, one link per
	   maker session (edits update the same link; an unchanged gift sends no
	   request). The long link is the silent fallback. */
	const canShort = typeof location !== 'undefined' && /^https?:$/.test(location.protocol);
	const linker = canShort ? new ShortLinker(location.origin, typeof sessionStorage !== 'undefined' ? sessionStorage : null) : null;
	let shortUrl = $state<string | null>(null);
	let shortFor = $state('');
	let shortBusy = $state(false);
	const giftTok = $derived(chapter === 4 && flowers.length ? encodeGift(gift) : '');
	const shortNow = $derived(giftTok && shortFor === giftTok ? shortUrl : (linker?.known(giftTok) ?? null));
	const shortStale = $derived(!!(shortUrl || linker?.id) && !shortNow);

	async function copyLink(long = false) {
		if (!flowers.length) return flash('Add at least one flower first.');
		const longUrl = giftUrl(gift);
		const tok = encodeGift(gift);
		let usedShort = false;
		const pick = async () => {
			if (long || !linker) return longUrl;
			shortBusy = true;
			const u = await linker.get(tok);
			shortBusy = false;
			if (u) {
				shortUrl = u;
				shortFor = tok;
				usedShort = true;
			}
			return u ?? longUrl;
		};
		let url = '';
		try {
			if (!long && linker && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
				// Keep the user gesture across the network round-trip.
				const p = pick().then((u) => (url = u));
				await navigator.clipboard.write([new ClipboardItem({ 'text/plain': p.then((u) => new Blob([u], { type: 'text/plain' })) })]);
			} else {
				url = await pick();
				await navigator.clipboard.writeText(url);
			}
			sfx('chime');
			flash(usedShort ? 'Short gift link copied — send it like a letter.' : 'Long gift link copied — it never expires.', 3200);
		} catch {
			if (!url) url = await pick().catch(() => longUrl);
			try {
				await navigator.clipboard.writeText(url);
				sfx('chime');
				flash(usedShort ? 'Short gift link copied — send it like a letter.' : 'Long gift link copied — it never expires.', 3200);
			} catch {
				status = url;
			}
		}
	}
	function previewGift() {
		if (!flowers.length) return flash('Add at least one flower first.');
		location.hash = giftHash(gift);
	}
	async function copyText() {
		const grid = stage?.getGrid();
		if (!grid) return;
		const ok = await copyPlainText(grid, letter.note);
		flash(ok ? 'Copied as plain text.' : 'Could not copy.');
	}
	async function savePng() {
		const grid = stage?.getGrid();
		if (!grid) return;
		await downloadPng(grid, letter.note, 'bloom.txt.png', { plain: styleOf(style) === 'retro', bg: bgOf(bg) });
		flash('Saved a PNG of the bouquet.');
	}

	/* --------------------------------------------------------------- keys */

	function typing(t: EventTarget | null) {
		const el = t as HTMLElement | null;
		return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
	}

	function inStudio() {
		const r = studioEl?.getBoundingClientRect();
		return !!r && r.top < window.innerHeight * 0.6 && r.bottom > window.innerHeight * 0.4;
	}

	function onkey(e: KeyboardEvent) {
		if (drawing || bowDrawing || paperDrawing || friendDrawing || typing(e.target)) return;
		if (cheats) {
			if (e.key === 'Escape' || e.key === '?') {
				e.preventDefault();
				cheats = false;
			}
			return;
		}
		if (!inStudio()) return;
		const mod = e.metaKey || e.ctrlKey;
		const k = e.key;
		const i = selected;
		const step = e.shiftKey ? 0.12 : 0.03;
		if (mod && k.toLowerCase() === 'z') {
			e.preventDefault();
			if (e.shiftKey) redo();
			else undo();
			return;
		}
		if (mod && k.toLowerCase() === 'y') {
			e.preventDefault();
			redo();
			return;
		}
		if (mod || e.altKey) return;
		const act = (fn: () => void) => {
			e.preventDefault();
			fn();
		};
		switch (k) {
			case '?':
				return act(() => (cheats = true));
			case ' ':
				return act(replay);
			case 'Escape':
				return act(() => {
					if (layersOpen) layersOpen = false;
					else if (more) more = false;
					else if (axisLock) axisLock = null;
					else if (tool !== 'select') setTool('select');
					else select(-1);
				});
			case 'g':
			case 'G':
				if (i < 0 && selDeco < 0) return;
				return act(() => setTool('move'));
			case 'x':
			case 'X':
			case 'y':
			case 'Y':
			case 'z':
			case 'Z':
				if (i < 0 && selDeco < 0) return;
				return act(() => lockAxis(k.toLowerCase() as MoveAxis));
			case 'l':
			case 'L':
				return act(() => (layersOpen = !layersOpen));
			case 'p':
			case 'P':
				return act(() => (drawing = {}));
			case 's':
			case 'S':
				return act(surprise);
			case 'm':
			case 'M':
				return act(() => setMuted(!muted));
			case 'r':
			case 'R':
				// With something selected R is the rotate tool; otherwise it pauses the spin.
				if (i >= 0 || selDeco >= 0) return act(() => setTool('rotate'));
				return act(() => (rotating = stage?.toggleRotate() ?? rotating));
			case ',':
			case '<':
				return act(() => flowers.length && select(i <= 0 ? flowers.length - 1 : i - 1));
			case '.':
			case '>':
				return act(() => flowers.length && select(i < 0 || i >= flowers.length - 1 ? 0 : i + 1));
		}
		if (i < 0 && selDeco >= 0) {
			const d = selDeco;
			switch (k) {
				case 'ArrowLeft':
					return act(() => nudgeDeco(d, -step, 0));
				case 'ArrowRight':
					return act(() => nudgeDeco(d, step, 0));
				case 'ArrowUp':
					return act(() => nudgeDeco(d, 0, step));
				case 'ArrowDown':
					return act(() => nudgeDeco(d, 0, -step));
				case '+':
				case '=':
					return act(() => nudgeDeco(d, 0, 0, 1.1));
				case '-':
				case '_':
					return act(() => nudgeDeco(d, 0, 0, 1 / 1.1));
				case 'd':
				case 'D':
					return act(() => dupDeco(d));
				case 'Delete':
				case 'Backspace':
					return act(() => removeDeco(d));
			}
			return;
		}
		if (i < 0) {
			if (k.startsWith('Arrow') && flowers.length) act(() => select(0));
			return;
		}
		switch (k) {
			case 'ArrowLeft':
				return act(() => nudge(i, -step, 0));
			case 'ArrowRight':
				return act(() => nudge(i, step, 0));
			case 'ArrowUp':
				return act(() => nudge(i, 0, step));
			case 'ArrowDown':
				return act(() => nudge(i, 0, -step));
			case '[':
				return act(() => nudge(i, 0, 0, 1, -Math.PI / 12));
			case ']':
				return act(() => nudge(i, 0, 0, 1, Math.PI / 12));
			case '+':
			case '=':
				return act(() => nudge(i, 0, 0, 1.1));
			case '-':
			case '_':
				return act(() => nudge(i, 0, 0, 1 / 1.1));
			case 'c':
				return act(() => recolor(i, 1));
			case 'C':
				return act(() => recolor(i, -1));
			case 'd':
			case 'D':
				return act(() => duplicate(i));
			case '0':
				return act(() => resetPlacement(i));
			case 'Delete':
			case 'Backspace':
				return act(() => remove(i));
		}
	}

	/* ------------------------------------------------------------- layout */

	let studioEl: HTMLElement | undefined = $state();
	let trayEl: HTMLDivElement | undefined = $state();
	let sheetEl: HTMLElement | undefined = $state();
	let inspectorEl: HTMLDivElement | undefined = $state();

	function goStudio() {
		const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		studioEl?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
	}

	let unMute: (() => void) | undefined;
	onMount(() => {
		const q = new URLSearchParams(location.search);
		if (q.has('studio')) studioEl?.scrollIntoView({ behavior: 'auto', block: 'start' });
		const mq = window.matchMedia('(max-width: 760px)');
		mobile = mq.matches;
		const onMq = () => (mobile = mq.matches);
		mq.addEventListener('change', onMq);
		unMute = onMuteChange((m) => (muted = m));
		return () => mq.removeEventListener('change', onMq);
	});
	onDestroy(() => {
		unMute?.();
		if (ghostRaf) cancelAnimationFrame(ghostRaf);
		if (typeof window !== 'undefined') {
			window.removeEventListener('pointermove', gMove, true);
			window.removeEventListener('pointerup', gUp, true);
			window.removeEventListener('pointercancel', gUp, true);
		}
	});

	async function openChapter(n: 1 | 2 | 3 | 4) {
		chapter = n;
		if (mobile) {
			sheetOpen = true;
			await tick();
		}
		sfx('tick', 1 + n * 0.05);
	}

	const CHAPTERS = [
		{ n: 1, label: 'Bouquet' },
		{ n: 2, label: 'Letter' },
		{ n: 3, label: 'Music' },
		{ n: 4, label: 'Send' },
	] as const;

	const KEYS: [string, string][] = [
		['click', 'select a flower or decoration (drag turns and tilts the view)'],
		['g', 'move tool: X/Y/Z arrows, planes, centre = free'],
		['r', 'rotate tool (nothing selected: pause / resume spin)'],
		['x  y  z', 'lock the move / rotation to one axis'],
		['shift (dragging)', 'snap'],
		['esc / empty click', 'leave the tool, then deselect'],
		['l', 'layers: every flower, even buried ones'],
		['wheel / pinch', 'resize the selected flower'],
		['ctrl / ⌘ + wheel', 'zoom the stage (pinch works too)'],
		['shift + drag  /  middle drag', 'pan while zoomed'],
		['← → ↑ ↓', 'nudge (shift = bigger)'],
		['[  ]', 'twist the head'],
		['+  −', 'bigger / smaller'],
		['c / C', 'next / previous colour'],
		['d', 'duplicate'],
		['0', 'reset placement'],
		['del', 'remove'],
		[',  .', 'select previous / next'],
		['⌘Z  ⇧⌘Z', 'undo / redo'],
		['space', 'replay the bloom'],
		['p', 'draw a flower'],
		['s', 'surprise bouquet'],
		['m', 'sound on / off'],
		['wheel', 'resize a selected decoration too'],
		['?', 'this sheet'],
	];

	const DECO_SWATCHES = ['ffb347', 'ff4d6d', 'ff8ad4', 'ffd23d', 'fff3d6', 'f6f3ec', '4da3ff', 'b46bff', '3fae55', '2a2a2e'];

	function flowerName(f: Placement) {
		return f.custom ? 'Hand-drawn' : FLOWER_BY_ID[f.id].name;
	}
	function flowerHex(f: Placement) {
		return f.custom ? `#${f.custom.petal}` : petalOf(paintOf(f)).mid;
	}
</script>

<svelte:window onkeydown={onkey} />

<LandingHero oncompose={goStudio} />

{#snippet chapterBody()}
	{#if chapter === 1}
		<div class="chap">
			<div class="block">
				<h3><span>A</span> Look</h3>
				<div class="seg" role="radiogroup" aria-label="Render style">
					<button type="button" role="radio" aria-checked={style === '3d'} class:on={style === '3d'} onclick={() => (style = '3d')}>3D</button>
					<button type="button" role="radio" aria-checked={style === 'retro'} class:on={style === 'retro'} onclick={() => (style = 'retro')}>Retro</button>
				</div>
				<label class="detail">
					<span>Detail <b>{clampDetail(detail)}</b></span>
					<input type="range" min="0" max="100" step="5" bind:value={detail} />
				</label>
			</div>
			<div class="block">
				<h3><span>B</span> Backdrop</h3>
				<BgPicker bind:bg />
			</div>
			<div class="block reuse">
				<h3><span>C</span> Bow</h3>
				<DressPanel {dress} part="bow" onchange={(d) => (dress = d)} ondrawbow={() => (bowDrawing = true)} />
				<RibbonPicker bind:ribbon />
			</div>
			<div class="block">
				<h3><span>D</span> Wrapping</h3>
				<DressPanel {dress} part="wrap" onchange={(d) => (dress = d)} ondrawpaper={() => (paperDrawing = true)} />
			</div>
			<div class="block">
				<h3><span>E</span> Decorations</h3>
				<DressPanel {dress} part="deco" onchange={(d) => (dress = d)} onadddeco={addDeco} />
			</div>
			<div class="block reuse">
				<h3><span>F</span> Little friends</h3>
				<CritterPicker
					{critters}
					onadd={addCritter}
					onremove={removeCritter}
					ondraw={() => (friendDrawing = {})}
					onedit={(i) => (friendDrawing = { edit: i })}
				/>
			</div>
			<div class="row">
				<button type="button" class="ink" onclick={surprise}>Surprise me</button>
				<button type="button" class="ink ghost" onclick={clear} disabled={!flowers.length}>Clear vase</button>
			</div>
		</div>
	{:else if chapter === 2}
		<div class="chap reuse"><LetterEditor bind:letter /></div>
	{:else if chapter === 3}
		<div class="chap reuse"><MusicPicker bind:music /></div>
	{:else}
		<div class="chap send">
			<button type="button" class="big-send" onclick={() => copyLink()} disabled={!flowers.length}>
				<span>Copy the gift link</span>
				<small class="url">{!flowers.length ? 'add a flower first' : shortBusy ? 'making a short link…' : shortNow ? shortNow.replace(/^https?:\/\//, '') : shortStale ? 'edited — copy again to update your short link' : canShort ? 'makes a short link when you copy' : `${linkLength.toLocaleString()} characters · everything lives in the link`}</small>
			</button>
			{#if flowers.length && canShort}
				<div class="links">
					<p class="fine">Short link lasts 1 year after it's first opened · long link never expires</p>
					<button type="button" class="ink ghost" onclick={() => copyLink(true)}>Copy long link <small>({linkLength.toLocaleString()} chars, works forever)</small></button>
				</div>
			{/if}
			<div class="row">
				<button type="button" class="ink" onclick={previewGift} disabled={!flowers.length}>Preview gift</button>
				<button type="button" class="ink ghost" onclick={savePng} disabled={!flowers.length}>PNG</button>
				<button type="button" class="ink ghost" onclick={copyText} disabled={!flowers.length}>Text</button>
			</div>
			<p class="fine">The recipient sees your backdrop, bow, critters, music and hand-drawn flowers exactly as here.</p>
		</div>
	{/if}
{/snippet}

<section
	class="studio"
	id="studio"
	bind:this={studioEl}
	class:light={tone.light}
	style:--bgc={tone.css}
	aria-label="Bouquet studio"
>
	<div class="stage-col">
		<div class="stage-box">
		<StudioStage
			bind:handle={stage}
			{flowers}
			{critters}
			renderStyle={style}
			{detail}
			{ribbon}
			{bg}
			{selected}
			{dress}
			selectedDeco={selDeco}
			topInset={hudH}
			ondeco={selectDeco}
			{ondecomove}
			locked={!!ghost}
			{tool}
			{axisLock}
			preview={ghost && ghost.mode === 'drag' && ghost.over && !vaseFull ? { p: ghost.p, x: ghost.tx, y: ghost.ty } : null}
			ontool={(t) => setTool(t)}
			anchor={inspectorEl}
			onselect={select}
			{onmove}
			{onscale}
			onrotate={(on) => (rotating = on)}
		/>

		<header class="hud" bind:clientHeight={hudH}>
			<div class="brand">
				<span class="mark">bloom<i>.txt</i></span>
				<span class="count" title="Stems in the vase"><b>{String(flowers.length).padStart(2, '0')}</b>/{LIMITS.flowers}</span>
			</div>
			<div class="stems" role="toolbar" aria-label="Flowers in the bouquet">
				{#each flowers as f, i (i)}
					<button
						type="button"
						class:on={i === selected}
						style:--c={flowerHex(f)}
						aria-label="Select {flowerName(f)} {i + 1}"
						aria-pressed={i === selected}
						onclick={() => select(i === selected ? -1 : i)}
					><Icon name={f.custom ? 'pencil' : 'flower'} size={14} /></button>
				{/each}
			</div>
			<div class="tools">
				<button type="button" onclick={undo} disabled={!canUndo} title="Undo (⌘Z)" aria-label="Undo"><Icon name="undo" /></button>
				<button type="button" onclick={redo} disabled={!canRedo} title="Redo (⇧⌘Z)" aria-label="Redo"><Icon name="redo" /></button>
				<button type="button" onclick={replay} title="Replay the bloom (space)" aria-label="Replay the bloom"><Icon name="flower" /></button>
				<button type="button" onclick={() => (rotating = stage?.toggleRotate() ?? rotating)} aria-pressed={rotating} title="Spin (R)" aria-label="Toggle spin"><Icon name={rotating ? 'pause' : 'rotate-cw'} /></button>
				<button type="button" onclick={() => setMuted(!muted)} aria-pressed={!muted} title="Sound (M)" aria-label={muted ? 'Sound off' : 'Sound on'}><Icon name={muted ? 'sound-off' : 'note'} /></button>
				<button type="button" onclick={() => (layersOpen = !layersOpen)} aria-expanded={layersOpen} title="Layers: every flower and decoration (L)" aria-label="Layers"><Icon name="layers" /></button>
				<button type="button" onclick={() => (cheats = true)} title="Shortcuts (?)" aria-label="Keyboard shortcuts">?</button>
				<button type="button" class="draw-btn" onclick={() => (drawing = {})} title="Draw a flower (P)"><Icon name="pencil" /> Draw a flower</button>
			</div>
		</header>

		{#snippet toolBtns()}
			<span class="sep" aria-hidden="true"></span>
			<button type="button" class="tool" class:on={tool === 'move'} aria-pressed={tool === 'move'} onclick={() => setTool('move')} title="Move in 3D (G) · X/Y/Z lock an axis · shift snaps"><Icon name="move" size={13} /> Move</button>
			<button type="button" class="tool" class:on={tool === 'rotate'} aria-pressed={tool === 'rotate'} onclick={() => setTool('rotate')} title="Rotate (R)"><Icon name="rotate-cw" size={13} /> Rotate</button>
			{#if tool !== 'select' && axisLock}
				<button type="button" class="tool lock" onclick={() => (axisLock = null)} title="Axis lock (X/Y/Z) — click to clear">{axisLock.toUpperCase()}</button>
			{/if}
		{/snippet}
		<div class="inspector" bind:this={inspectorEl} aria-live="polite">
			{#if selD && !sel}
				<div class="card">
					<div class="ihead">
						<p class="iname"><em>{DECO_META[selD.id].name}</em> <span><Icon name={selD.id === 'mine' ? 'pencil' : 'sparkle'} size={11} />{String(selDeco + 1).padStart(2, '0')}</span></p>
						<button type="button" class="close" onclick={() => selectDeco(-1)} aria-label="Close"><Icon name="close" size={14} /></button>
					</div>
					{#if selD.id === 'tag'}
						<div class="irow">
							<input
								class="tagtext"
								type="text"
								maxlength="14"
								placeholder="tag text"
								aria-label="Gift tag text"
								value={selD.text ?? ''}
								oninput={(e) => setDeco(selDeco, { ...selD, text: cleanDecoText((e.currentTarget as HTMLInputElement).value) })}
							/>
						</div>
					{/if}
					{#if selD.id === 'mine'}
						<div class="irow">
							<button type="button" onclick={() => (decoDrawing = { edit: selDeco })}><Icon name="pencil" size={13} /> Redraw</button>
						</div>
					{:else}
					<div class="irow dots">
						{#each DECO_SWATCHES as c (c)}
							<button
								type="button"
								class:on={(selD.c ?? DECO_META[selD.id].color) === c}
								style:--c="#{c}"
								aria-label="Colour #{c}"
								onclick={() => setDeco(selDeco, { ...selD, c })}
							></button>
						{/each}
						<ColorPick
							value={DECO_SWATCHES.includes(selD.c ?? DECO_META[selD.id].color) ? '' : (selD.c ?? '')}
							seed={selD.c ?? DECO_META[selD.id].color}
							label="Any colour for this decoration"
							onchange={(c) => setDeco(selDeco, { ...selD, c })}
						/>
					</div>
					{/if}
					<div class="irow">
						<button type="button" onclick={() => nudgeDeco(selDeco, 0, 0, 1 / 1.1)} aria-label="Smaller"><Icon name="minus" /></button>
						<PctInput value={selD.s ?? 1} min={0.5} max={2} label="Decoration size" onchange={(v) => nudgeDeco(selDeco, 0, 0, v / (selD.s ?? 1))} />
						<button type="button" onclick={() => nudgeDeco(selDeco, 0, 0, 1.1)} aria-label="Bigger"><Icon name="plus" /></button>
						{#if style !== 'retro'}
							{@render toolBtns()}
						{/if}
						<button type="button" class="more-btn" onclick={() => (more = !more)} aria-expanded={more} aria-label="More actions">…</button>
						<button type="button" class="del" onclick={() => removeDeco(selDeco)} aria-label="Delete this decoration" title="Delete"><Icon name="trash" /></button>
					</div>
					{#if more}
						<div class="irow more">
							<button type="button" onclick={() => dupDeco(selDeco)}>Duplicate <kbd>D</kbd></button>
							<button type="button" onclick={() => setDeco(selDeco, { id: selD.id, ...(selD.c ? { c: selD.c } : {}), ...(selD.text ? { text: selD.text } : {}), ...(selD.art !== undefined ? { art: selD.art } : {}) })}>Reset spot</button>
						</div>
					{/if}
				</div>
			{/if}
			{#if sel}
				<div class="card">
					<div class="ihead">
						<p class="iname"><em>{flowerName(sel)}</em> <span>#{String(selected + 1).padStart(2, '0')}</span></p>
						<button type="button" class="close" onclick={() => select(-1)} aria-label="Close"><Icon name="close" size={14} /></button>
					</div>
					{#if sel.custom}
						<div class="irow">
							<button type="button" onclick={() => recolor(selected, -1)} aria-label="Shift hue back"><span class="flip"><Icon name="hue" /></span></button>
							<button type="button" onclick={() => recolor(selected, 1)} aria-label="Shift hue forward"><Icon name="hue" /></button>
							<ColorPick value={sel.custom.petal} label="Tint this drawn flower" onchange={(h) => tintDrawn(selected, h)} />
							<button type="button" onclick={() => (drawing = { edit: selected })}>Redraw</button>
						</div>
					{:else}
						<div class="irow dots">
							{#each COLOR_ORDER as c (c)}
								<button
									type="button"
									class:on={paintOf(sel) === c}
									style:--c={PETAL[c].mid}
									aria-label={PETAL[c].name}
									onclick={() => setColor(selected, c)}
								></button>
							{/each}
							<ColorPick
								value={isHexColor(paintOf(sel)) ? paintOf(sel).slice(1) : ''}
								seed={petalOf(paintOf(sel)).mid.slice(1)}
								label="Any colour for this flower"
								onchange={(h) => setFreeColor(selected, h)}
							/>
						</div>
					{/if}
					<div class="irow">
						<button type="button" onclick={() => nudge(selected, 0, 0, 1 / 1.1)} aria-label="Smaller"><Icon name="minus" /></button>
						<PctInput value={sel.t?.s ?? 1} min={0.5} max={1.8} label="Flower size" onchange={(v) => nudge(selected, 0, 0, v / (sel.t?.s ?? 1))} />
						<button type="button" onclick={() => nudge(selected, 0, 0, 1.1)} aria-label="Bigger"><Icon name="plus" /></button>
						{@render toolBtns()}
						<button type="button" class="more-btn" onclick={() => (more = !more)} aria-expanded={more} aria-label="More actions">…</button>
						<button type="button" class="del" onclick={() => remove(selected)} aria-label="Delete this flower" title="Delete"><Icon name="trash" /></button>
					</div>
					{#if more}
						<div class="irow more">
							<button type="button" onclick={() => duplicate(selected)}>Duplicate <kbd>D</kbd></button>
							<button type="button" onclick={() => commit(() => setT(selected, {}))} title="Back to its spot, unturned">Reset <kbd>0</kbd></button>
							<button type="button" onclick={() => nudge(selected, 0, 0, 1, -Math.PI / 12)} aria-label="Twist left"><Icon name="rotate-ccw" size={14} /> <kbd>[</kbd></button>
							<button type="button" onclick={() => nudge(selected, 0, 0, 1, Math.PI / 12)} aria-label="Twist right"><Icon name="rotate-cw" size={14} /> <kbd>]</kbd></button>
						</div>
					{/if}
				</div>
			{/if}
		</div>

		{#if layersOpen}
			<div class="layers" role="dialog" aria-label="Layers" style:top="{hudH + 8}px">
				<p class="lh"><b>Layers</b> <span>pick anything, even buried</span> <button type="button" onclick={() => (layersOpen = false)} aria-label="Close layers"><Icon name="close" size={14} /></button></p>
				<ol>
					{#each flowers as f, i (i)}
						<li>
							<button type="button" class:on={i === selected} onclick={() => select(i)} style:--c={flowerHex(f)}>
								<i><Icon name={f.custom ? 'pencil' : 'flower'} size={14} /></i> <span>{flowerName(f)}</span> <small>#{String(i + 1).padStart(2, '0')}</small>
							</button>
						</li>
					{/each}
					{#each decos as d, i (i)}
						<li>
							<button type="button" class:on={i === selDeco && selected < 0} onclick={() => selectDeco(i)} style:--c="#{d.c ?? DECO_META[d.id].color}">
								<i><Icon name={d.id === 'mine' ? 'pencil' : 'sparkle'} size={14} /></i> <span>{DECO_META[d.id].name}</span> <small><Icon name="sparkle" size={9} />{String(i + 1).padStart(2, '0')}</small>
							</button>
						</li>
					{/each}
				</ol>
				{#if !flowers.length && !decos.length}
					<p class="fine">Nothing in the vase yet.</p>
				{/if}
			</div>
		{/if}

		{#if flowers.length === 0 && !ghost}
			<div class="empty" aria-hidden="true">
				<p>an empty vase.</p>
				<span>drag a seed packet up here, or press <kbd>P</kbd> to draw one</span>
			</div>
		{/if}

		{#if ghost}
			<div class="drop-hint" class:on={ghost.over}>
				<span>{vaseFull ? 'The vase is full' : ghost.over ? 'Let go to plant it' : 'Drop or fling it onto the stage'}</span>
			</div>
		{/if}

		{#if status}
			<p class="toast" class:act={!!forgetUndo} role="status">{status}{#if forgetUndo} <button type="button" class="undo" onclick={undoForget}><Icon name="undo" size={14} /> Undo</button>{/if}</p>
		{/if}
		</div>

		{#if !mobile}
			<div class="tray-wrap" bind:this={trayEl}>
				<SeedTray
					customs={sketches}
					renderStyle={style}
					full={vaseFull}
					{onpick}
					{ongrab}
					ondraw={() => (drawing = {})}
					onforget={forgetDrawing}
				/>
			</div>
		{/if}

		{#each bursts as b (b.id)}
			<div class="burst" style:left="{b.x}px" style:top="{b.y}px" style:--c={b.color} aria-hidden="true">
				{#each Array.from({ length: b.n }, (_, k) => k) as k (k)}
					<i style:--a="{(k / b.n) * 360 + (b.id * 37) % 30}deg" style:--d="{50 + ((k * 53 + b.id * 11) % 70)}px">{GLYPHS[(k + b.id) % GLYPHS.length]}</i>
				{/each}
			</div>
		{/each}

	</div>

	{#if mobile}
		<aside class="sheet" class:open={sheetOpen} bind:this={sheetEl} aria-label="Studio controls">
			<button type="button" class="handle" onclick={() => (sheetOpen = !sheetOpen)} aria-expanded={sheetOpen} aria-label={sheetOpen ? 'Collapse the controls' : 'Expand the controls'}>
				<span></span>
			</button>
			<div class="tray-wrap m" bind:this={trayEl}>
				<SeedTray
					compact
					customs={sketches}
					renderStyle={style}
					full={vaseFull}
					{onpick}
					{ongrab}
					ondraw={() => (drawing = {})}
					onforget={forgetDrawing}
				/>
			</div>
			<nav class="tabs" aria-label="Studio chapters">
				{#each CHAPTERS as c (c.n)}
					<button type="button" class:on={chapter === c.n && sheetOpen} onclick={() => openChapter(c.n)}>
						<small>0{c.n}</small>{c.label}
					</button>
				{/each}
			</nav>
			{#if sheetOpen}
				<div class="sheet-body">{@render chapterBody()}</div>
			{/if}
		</aside>
	{:else}
		<aside class="drawer" aria-label="Studio controls">
			<nav class="tabs" aria-label="Studio chapters">
				{#each CHAPTERS as c (c.n)}
					<button type="button" class:on={chapter === c.n} onclick={() => openChapter(c.n)} aria-current={chapter === c.n}>
						<small>0{c.n}</small>{c.label}
					</button>
				{/each}
			</nav>
			<div class="drawer-body">{@render chapterBody()}</div>
		</aside>
	{/if}
</section>

{#if ghost}
	<div class="seed-ghost" bind:this={ghostEl} aria-hidden="true">
		<FlowerPreview flower={ghost.p} label="" renderStyle={style} width={120} bg={bgOf(bg)} />
		<span>{flowerName(ghost.p)}</span>
	</div>
{/if}

{#if friendDrawing}
	<FriendSketch
		initial={friendDrawing.edit !== undefined ? critters[friendDrawing.edit]?.custom : undefined}
		onsave={onFriend}
		onclose={() => (friendDrawing = null)}
	/>
{/if}

{#if paperDrawing}
	<WrapSketch initial={dress.tile} {flowers} {ribbon} {dress} bg={bgOf(bg)} onsave={onPaper} onclose={() => (paperDrawing = false)} />
{/if}

{#if bowDrawing}
	<BowSketch
		initial={dress.drawn}
		{flowers}
		{ribbon}
		{dress}
		bg={bgOf(bg)}
		onsave={onBow}
		onclose={() => (bowDrawing = false)}
	/>
{/if}

{#if decoDrawing}
	<DecoSketch
		initial={decoDrawing.edit >= 0 ? dress.art?.[decos[decoDrawing.edit]?.art ?? -1] : undefined}
		{flowers}
		{ribbon}
		{dress}
		bg={bgOf(bg)}
		onsave={onDecoArt}
		onclose={() => (decoDrawing = null)}
	/>
{/if}

{#if drawing}
	<Sketchbook
		initial={drawing.edit !== undefined ? flowers[drawing.edit]?.custom : undefined}
		full={drawing.edit === undefined && (vaseFull || customKeys.size >= MAX_CUSTOM_FLOWERS)}
		onadd={onSketch}
		onclose={() => (drawing = null)}
	/>
{/if}

{#if cheats}
	<div class="scrim" role="presentation" onpointerdown={(e) => e.target === e.currentTarget && (cheats = false)}>
		<div class="cheats" role="dialog" aria-modal="true" aria-labelledby="cheat-title">
			<h2 id="cheat-title">Studio <em>shortcuts</em></h2>
			<dl>
				{#each KEYS as [k, v] (k)}
					<dt><kbd>{k}</kbd></dt>
					<dd>{v}</dd>
				{/each}
			</dl>
			<button type="button" class="ink" onclick={() => (cheats = false)}>Got it</button>
		</div>
	</div>
{/if}

<style>
	.studio {
		--hud: #f1e9dc;
		position: relative;
		display: grid;
		grid-template-columns: minmax(0, 1fr) 400px;
		height: 100svh;
		min-height: 620px;
		background: var(--s-ink);
		color: var(--s-ink);
		scroll-margin-top: 0;
		overflow: clip;
		contain: layout paint;
	}
	.studio.light {
		--hud: #14110f;
	}
	.stage-col {
		min-width: 0;
		min-height: 0;
		display: grid;
		grid-template-rows: minmax(0, 1fr) auto;
		background: var(--bgc);
		transition: background-color 0.45s ease;
	}
	.stage-box {
		position: relative;
		min-height: 0;
		overflow: hidden;
	}
	/* Vignette keeps ASCII legible on any backdrop. */
	.stage-box::after {
		content: '';
		position: absolute;
		inset: 0;
		pointer-events: none;
		background: radial-gradient(120% 95% at 50% 42%, transparent 55%, rgba(0, 0, 0, 0.34));
		z-index: 1;
	}
	.studio.light .stage-box::after {
		background: radial-gradient(120% 95% at 50% 42%, transparent 60%, rgba(60, 40, 20, 0.16));
	}

	/* ---------------------------------------------------------------- HUD */
	.hud {
		position: absolute;
		z-index: 4;
		top: 0;
		left: 0;
		right: 0;
		display: flex;
		align-items: center;
		gap: 0.8rem;
		padding: 0.85rem 1rem;
		color: var(--hud);
		pointer-events: none;
	}
	.hud > * {
		pointer-events: auto;
	}
	.brand {
		display: flex;
		align-items: baseline;
		gap: 0.7rem;
		flex: none;
	}
	.mark {
		font-family: var(--serif);
		font-size: 1.7rem;
		letter-spacing: -0.04em;
		line-height: 1;
	}
	.mark i {
		color: var(--s-accent);
	}
	.count {
		font-family: var(--mono);
		font-size: 0.72rem;
		letter-spacing: 0.1em;
		opacity: 0.8;
	}
	.count b {
		font-size: 1.05rem;
		font-weight: 600;
	}
	.stems {
		display: flex;
		gap: 2px;
		flex-wrap: wrap;
		min-width: 0;
		flex: 1;
	}
	.stems button {
		width: 1.45rem;
		height: 1.45rem;
		padding: 0;
		border: 1.5px solid color-mix(in srgb, var(--hud) 35%, transparent);
		background: transparent;
		color: var(--c);
		font-size: 0.85rem;
		line-height: 1;
		cursor: pointer;
		transition: transform 0.15s var(--ease-out);
	}
	.stems button:hover {
		transform: translateY(-2px);
	}
	.stems button.on {
		border-color: var(--s-acid);
		background: var(--s-acid);
		color: var(--s-ink);
	}
	.tools {
		display: flex;
		gap: 0.3rem;
		align-items: center;
		flex: none;
	}
	.tools button {
		min-width: 2.2rem;
		height: 2.2rem;
		border: 2px solid var(--hud);
		background: transparent;
		color: var(--hud);
		font-size: 1rem;
		cursor: pointer;
		padding: 0 0.5rem;
		transition:
			background 0.15s ease,
			color 0.15s ease;
	}
	.tools button:hover:not(:disabled) {
		background: var(--hud);
		color: var(--bgc);
	}
	.tools button:disabled {
		opacity: 0.3;
		cursor: default;
	}
	.tools .draw-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.4em;
		background: var(--s-accent);
		border-color: var(--s-accent);
		color: var(--s-ink);
		font-family: var(--serif);
		font-style: italic;
		font-size: 1.08rem;
		padding: 0 0.9rem;
		margin-left: 0.3rem;
		box-shadow: 3px 3px 0 var(--hud);
	}
	.tools .draw-btn:hover {
		background: var(--s-acid) !important;
		color: var(--s-ink) !important;
		border-color: var(--s-acid);
	}

	/* ---------------------------------------------------------- inspector */
	.inspector {
		position: absolute;
		left: 0;
		top: 0;
		z-index: 5;
		visibility: hidden;
		pointer-events: none;
		will-change: transform;
	}
	.card {
		pointer-events: auto;
		position: absolute;
		left: 0;
		top: 0;
		background: var(--s-paper);
		border: 2px solid var(--s-ink);
		box-shadow: 4px 4px 0 var(--s-acid);
		padding: 0.45rem 0.55rem;
		display: grid;
		gap: 0.35rem;
		white-space: nowrap;
		animation: pop 0.22s var(--ease-out);
	}
	.tagtext {
		font-family: var(--mono);
		font-size: 0.8rem;
		border: 2px solid var(--s-ink);
		background: #fff;
		color: var(--s-ink);
		padding: 0.25rem 0.4rem;
		width: 11rem;
	}
	/* Pointer toward the item: the card sits beside it (see cardPlace.ts). */
	.card::after {
		content: '';
		position: absolute;
		width: 0.9rem;
		height: 0.9rem;
		background: var(--s-paper);
		border-right: 2px solid var(--s-ink);
		border-bottom: 2px solid var(--s-ink);
	}
	.inspector:global([data-side='right']) .card::after {
		left: -0.55rem;
		top: var(--arrow, 50%);
		transform: translateY(-50%) rotate(135deg);
	}
	.inspector:global([data-side='left']) .card::after {
		right: -0.55rem;
		top: var(--arrow, 50%);
		transform: translateY(-50%) rotate(-45deg);
	}
	.inspector:global([data-side='above']) .card::after {
		bottom: -0.55rem;
		left: var(--arrow, 50%);
		transform: translateX(-50%) rotate(45deg);
	}
	.inspector:global([data-side='below']) .card::after {
		top: -0.55rem;
		left: var(--arrow, 50%);
		transform: translateX(-50%) rotate(225deg);
	}
	.inspector:global([data-side^='dock']) .card::after {
		display: none;
	}
	/* Phones: a compact docked strip. */
	.inspector:global([data-side^='dock']) .card {
		max-width: calc(100vw - 1rem);
		padding: 0.35rem 0.45rem;
		gap: 0.25rem;
		box-shadow: 3px 3px 0 var(--s-acid);
	}
	.iname {
		margin: 0;
		font-family: var(--serif);
		font-size: 1.1rem;
		line-height: 1;
	}
	.iname span {
		font-family: var(--mono);
		font-size: 0.66rem;
		opacity: 0.6;
	}
	.ihead {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
	}
	.flip {
		display: inline-flex;
		transform: scaleX(-1);
	}
	.close {
		min-width: 1.8rem;
		height: 1.8rem;
		border: 1.5px solid var(--s-ink);
		background: transparent;
		color: var(--s-ink);
		cursor: pointer;
		font-size: 0.92rem;
		padding: 0 0.35rem;
	}
	.close:hover {
		background: var(--s-ink);
		color: var(--s-paper);
	}
	.irow .del {
		display: inline-grid;
		place-items: center;
	}
	.irow {
		display: flex;
		gap: 0.2rem;
		align-items: center;
		--cp-size: 1.8rem;
	}
	.irow button {
		min-width: 1.8rem;
		height: 1.8rem;
		border: 1.5px solid var(--s-ink);
		background: transparent;
		color: var(--s-ink);
		cursor: pointer;
		font-size: 0.92rem;
		padding: 0 0.35rem;
	}
	.irow button:hover {
		background: var(--s-ink);
		color: var(--s-paper);
	}
	.irow .del:hover {
		background: var(--s-accent);
		color: var(--s-ink);
	}
	.irow.dots {
		flex-wrap: wrap;
		--cp-size: 1.15rem;
	}
	.irow .sep {
		width: 1px;
		align-self: stretch;
		margin: 0.15rem 0.15rem;
		background: color-mix(in srgb, var(--s-ink) 35%, transparent);
	}
	.irow .tool {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.35em;
		font-family: var(--mono);
		font-size: 0.7rem;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		padding: 0 0.45rem;
	}
	.irow .tool.on {
		background: var(--s-ink);
		color: var(--s-acid);
	}
	.irow .tool.lock {
		background: var(--s-acid);
		color: var(--s-ink);
		min-width: 1.4rem;
	}
	.irow.more {
		flex-wrap: wrap;
		padding-top: 0.25rem;
		border-top: 1px dashed color-mix(in srgb, var(--s-ink) 35%, transparent);
	}
	.irow.more button {
		font-family: var(--mono);
		font-size: 0.7rem;
	}
	.irow.more kbd {
		font-size: 0.6rem;
		opacity: 0.6;
		margin-left: 0.2rem;
	}
	/* Layers: every flower and decoration, buried or not. */
	.layers {
		position: absolute;
		z-index: 6;
		right: 0.8rem;
		width: min(17rem, calc(100% - 1.6rem));
		max-height: min(60vh, 26rem);
		overflow: auto;
		background: var(--s-paper);
		color: var(--s-ink);
		border: 2px solid var(--s-ink);
		box-shadow: 4px 4px 0 var(--s-acid);
		padding: 0.5rem 0.6rem;
		animation: pop 0.22s var(--ease-out);
	}
	.layers .lh {
		margin: 0 0 0.4rem;
		display: flex;
		align-items: baseline;
		gap: 0.4rem;
		font-family: var(--mono);
		font-size: 0.66rem;
		text-transform: uppercase;
		letter-spacing: 0.1em;
	}
	.layers .lh span {
		opacity: 0.55;
		flex: 1;
		text-transform: none;
		letter-spacing: 0;
	}
	.layers .lh button {
		border: 0;
		background: none;
		color: inherit;
		cursor: pointer;
	}
	.layers ol {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.15rem;
	}
	.layers li button {
		width: 100%;
		display: flex;
		align-items: center;
		gap: 0.45rem;
		border: 1.5px solid transparent;
		background: transparent;
		color: inherit;
		text-align: left;
		padding: 0.25rem 0.35rem;
		cursor: pointer;
		font-family: var(--serif);
		font-size: 0.95rem;
	}
	.layers li button i {
		font-style: normal;
		color: var(--c);
		-webkit-text-stroke: 0.4px var(--s-ink);
	}
	.layers li button span {
		flex: 1;
	}
	.layers li button small {
		font-family: var(--mono);
		font-size: 0.62rem;
		opacity: 0.55;
	}
	.layers li button:hover {
		border-color: var(--s-ink);
	}
	.layers li button.on {
		background: var(--s-ink);
		color: var(--s-paper);
	}
	.irow.dots button {
		min-width: 0;
		width: 1.15rem;
		height: 1.15rem;
		border-radius: 50%;
		background: var(--c);
	}
	.irow.dots button.on {
		box-shadow: 0 0 0 2px var(--s-paper), 0 0 0 3.5px var(--s-ink);
	}

	/* -------------------------------------------------------------- empty */
	.empty {
		position: absolute;
		inset: 0;
		z-index: 2;
		display: grid;
		place-content: center;
		text-align: center;
		color: var(--hud);
		pointer-events: none;
	}
	.empty p {
		margin: 0;
		font-family: var(--serif);
		font-style: italic;
		font-size: clamp(2.4rem, 7vw, 5.5rem);
		letter-spacing: -0.04em;
		line-height: 1;
	}
	.empty span {
		font-family: var(--mono);
		font-size: 0.8rem;
		opacity: 0.75;
		margin-top: 0.6rem;
	}
	kbd {
		font-family: var(--mono);
		border: 1.5px solid currentColor;
		padding: 0 0.3rem;
		font-size: 0.85em;
	}
	.drop-hint {
		position: absolute;
		inset: 4.2rem 1rem 1rem;
		z-index: 2;
		border: 3px dashed color-mix(in srgb, var(--hud) 40%, transparent);
		display: grid;
		place-items: start center;
		padding-top: 1rem;
		pointer-events: none;
		transition:
			border-color 0.2s ease,
			background 0.2s ease;
	}
	.drop-hint.on {
		border-color: var(--s-acid);
		background: color-mix(in srgb, var(--s-acid) 8%, transparent);
	}
	.drop-hint span {
		font-family: var(--mono);
		font-size: 0.78rem;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		background: var(--s-ink);
		color: var(--s-paper);
		padding: 0.35rem 0.7rem;
	}
	.drop-hint.on span {
		background: var(--s-acid);
		color: var(--s-ink);
	}

	/* --------------------------------------------------------------- tray */
	.tray-wrap {
		position: relative;
		z-index: 3;
		padding: 0 0.8rem 0.8rem;
		border-top: 2px dashed color-mix(in srgb, var(--hud) 22%, transparent);
	}
	.tray-wrap.m {
		position: static;
		background: none;
		padding: 0 0.5rem;
	}

	/* -------------------------------------------------------------- burst */
	.burst {
		position: absolute;
		z-index: 6;
		width: 0;
		height: 0;
		pointer-events: none;
	}
	.burst i {
		position: absolute;
		left: 0;
		top: 0;
		font-style: normal;
		font-family: var(--mono);
		font-weight: 700;
		font-size: 1.15rem;
		color: var(--c);
		text-shadow: 0 0 1px #000;
		animation: fly 0.9s cubic-bezier(0.15, 0.8, 0.3, 1) forwards;
	}
	.burst i:nth-child(3n) {
		color: var(--s-acid);
	}
	@keyframes fly {
		from {
			transform: translate(-50%, -50%) rotate(var(--a)) translateY(0) scale(0.4);
			opacity: 1;
		}
		70% {
			opacity: 1;
		}
		to {
			transform: translate(-50%, -50%) rotate(var(--a)) translateY(calc(var(--d) * -1)) rotate(140deg) scale(1);
			opacity: 0;
		}
	}

	.toast {
		position: absolute;
		z-index: 7;
		left: 50%;
		top: 4.2rem;
		transform: translateX(-50%);
		margin: 0;
		max-width: min(36rem, calc(100% - 2rem));
		background: var(--s-acid);
		color: var(--s-ink);
		border: 2px solid var(--s-ink);
		padding: 0.4rem 0.8rem;
		font-family: var(--mono);
		font-size: 0.8rem;
		overflow-wrap: anywhere;
		animation: pop 0.25s var(--ease-out);
	}
	.toast .undo {
		display: inline-flex;
		align-items: center;
		gap: 0.3em;
		margin-left: 0.5rem;
		font: inherit;
		font-weight: 700;
		background: var(--s-ink);
		color: var(--s-acid);
		border: 2px solid var(--s-ink);
		padding: 0.15rem 0.55rem;
		min-height: 32px;
		cursor: pointer;
	}
	@media (pointer: coarse) {
		.toast .undo {
			min-height: 44px;
		}
	}

	/* ------------------------------------------------------------- drawer */
	.drawer {
		background: var(--s-paper);
		border-left: 3px solid var(--s-ink);
		display: grid;
		grid-template-rows: auto minmax(0, 1fr);
		min-height: 0;
	}
	.tabs {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		border-bottom: 3px solid var(--s-ink);
	}
	.tabs button {
		border: 0;
		border-right: 2px solid var(--s-ink);
		background: transparent;
		color: var(--s-ink);
		padding: 0.6rem 0.2rem 0.55rem;
		font-family: var(--serif);
		font-style: italic;
		font-size: 1.1rem;
		line-height: 1;
		cursor: pointer;
		display: grid;
		gap: 0.25rem;
		justify-items: center;
		transition: background 0.15s ease;
	}
	.tabs button:last-child {
		border-right: 0;
	}
	.tabs button small {
		font-family: var(--mono);
		font-style: normal;
		font-size: 0.62rem;
		letter-spacing: 0.12em;
	}
	.tabs button:hover {
		background: color-mix(in srgb, var(--s-accent) 18%, transparent);
	}
	.tabs button.on {
		background: var(--s-ink);
		color: var(--s-paper);
	}
	.drawer-body {
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 1rem 1.1rem 2rem;
	}
	.chap {
		display: grid;
		gap: 1.25rem;
	}
	.block {
		display: grid;
		gap: 0.6rem;
		padding-bottom: 1.1rem;
		border-bottom: 1.5px dashed color-mix(in srgb, var(--s-ink) 35%, transparent);
	}
	h3 {
		margin: 0;
		font-family: var(--serif);
		font-weight: 400;
		font-size: 1.55rem;
		letter-spacing: -0.03em;
		line-height: 1;
	}
	h3 span {
		font-family: var(--mono);
		font-size: 0.7rem;
		vertical-align: super;
		color: var(--s-accent);
		margin-right: 0.2rem;
	}
	.seg {
		display: grid;
		grid-template-columns: 1fr 1fr;
		border: 2px solid var(--s-ink);
	}
	.seg button {
		border: 0;
		background: transparent;
		padding: 0.5rem;
		font-family: var(--serif);
		font-size: 1.2rem;
		cursor: pointer;
		color: var(--s-ink);
	}
	.seg button.on {
		background: var(--s-ink);
		color: var(--s-paper);
	}
	.detail {
		display: grid;
		gap: 0.3rem;
		font-family: var(--mono);
		font-size: 0.7rem;
		letter-spacing: 0.12em;
		text-transform: uppercase;
	}
	.detail input {
		accent-color: var(--s-accent);
		width: 100%;
	}
	.row {
		display: flex;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.ink {
		border: 2px solid var(--s-ink);
		background: var(--s-ink);
		color: var(--s-paper);
		padding: 0.55rem 1rem;
		font-family: var(--mono);
		font-size: 0.78rem;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		cursor: pointer;
		transition: transform 0.15s var(--ease-out), box-shadow 0.15s var(--ease-out);
	}
	.ink:hover:not(:disabled) {
		transform: translate(-2px, -2px);
		box-shadow: 3px 3px 0 var(--s-accent);
	}
	.ink.ghost {
		background: transparent;
		color: var(--s-ink);
	}
	.ink:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.big-send {
		display: grid;
		gap: 0.4rem;
		text-align: left;
		border: 3px solid var(--s-ink);
		background: var(--s-accent);
		color: var(--s-ink);
		padding: 1.2rem 1.1rem;
		cursor: pointer;
		box-shadow: 6px 6px 0 var(--s-ink);
		transition: transform 0.15s var(--ease-out), box-shadow 0.15s var(--ease-out);
	}
	.big-send span {
		font-family: var(--serif);
		font-style: italic;
		font-size: 2.1rem;
		line-height: 0.95;
		letter-spacing: -0.03em;
	}
	.big-send small {
		font-family: var(--mono);
		font-size: 0.7rem;
	}
	.big-send .url {
		font-size: 0.82rem;
		overflow-wrap: anywhere;
	}
	.links {
		display: grid;
		gap: 0.4rem;
	}
	.links small {
		font-family: var(--mono);
		font-size: 0.68rem;
		opacity: 0.75;
	}
	.big-send:hover:not(:disabled) {
		transform: translate(-3px, -3px);
		box-shadow: 9px 9px 0 var(--s-ink);
	}
	.big-send:disabled {
		opacity: 0.5;
	}
	.fine {
		margin: 0;
		font-size: 0.85rem;
		opacity: 0.75;
	}

	/* Reused cream components, flattened into the drawer's print style. */
	.reuse :global(section) {
		background: transparent !important;
		box-shadow: none !important;
		border: 0 !important;
		padding: 0 !important;
		border-radius: 0 !important;
	}
	.reuse :global(section > .head h2) {
		font-family: var(--serif);
		font-weight: 400;
		font-size: 1.55rem;
		letter-spacing: -0.03em;
		margin: 0;
	}
	.block.reuse :global(section > .head) {
		display: none;
	}
	.reuse :global(section > .head p) {
		font-size: 0.88rem;
		opacity: 0.75;
	}
	.reuse :global(button:not(.cp)) {
		border-radius: 0 !important;
	}
	.reuse :global(.chips .cp) {
		border-radius: 0;
	}
	.reuse :global(.swatch.free) {
		border-radius: 0;
	}

	/* ------------------------------------------------------------- ghost */
	.seed-ghost {
		position: fixed;
		left: 0;
		top: 0;
		z-index: 95;
		pointer-events: none;
		display: grid;
		justify-items: center;
		gap: 0.2rem;
		padding: 0.4rem 0.4rem 0.3rem;
		background: var(--s-paper, #f1e9dc);
		border: 2px solid #14110f;
		box-shadow: 6px 8px 0 #ff5b2e;
		will-change: transform;
	}
	.seed-ghost:global([data-over='1']) {
		opacity: 0;
		transition: opacity 0.12s ease;
	}
	.seed-ghost span {
		font-family: var(--serif);
		font-style: italic;
		color: #14110f;
	}
	.seed-ghost :global(.fp) {
		background: #14110f;
	}

	/* ------------------------------------------------------------- modals */
	.scrim {
		position: fixed;
		inset: 0;
		z-index: 90;
		background: rgba(10, 8, 7, 0.72);
		display: grid;
		place-items: center;
		padding: 1rem;
	}
	.cheats {
		--s-ink: #14110f;
		--s-paper: #f1e9dc;
		--s-accent: #ff5b2e;
		background: var(--s-paper);
		color: var(--s-ink);
		border: 3px solid var(--s-ink);
		box-shadow: 10px 10px 0 #d7ff3d;
		padding: 1.3rem 1.5rem;
		width: min(560px, 100%);
		max-height: calc(100svh - 2rem);
		overflow: auto;
		animation: pop 0.25s var(--ease-out);
	}
	.cheats h2 {
		margin: 0 0 0.8rem;
		font-family: var(--serif);
		font-weight: 400;
		font-size: 2.4rem;
		letter-spacing: -0.03em;
		line-height: 1;
	}
	.cheats h2 em {
		color: var(--s-accent);
	}
	.cheats dl {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 0.35rem 1rem;
		margin: 0 0 1rem;
	}
	.cheats dt {
		text-align: right;
	}
	.cheats dd {
		margin: 0;
		font-size: 0.92rem;
	}
	@keyframes pop {
		from {
			opacity: 0;
			transform: translateY(6px) scale(0.96);
		}
	}
	.card {
		animation-name: cardpop;
	}
	@keyframes cardpop {
		from {
			opacity: 0;
			transform: translateY(6px) scale(0.94);
		}
	}
	.toast {
		animation-name: toastpop;
	}
	@keyframes toastpop {
		from {
			opacity: 0;
			transform: translateX(-50%) translateY(-6px);
		}
	}

	/* ------------------------------------------------------------- mobile */
	@media (max-width: 1100px) {
		.studio {
			grid-template-columns: minmax(0, 1fr) 340px;
		}
		.tools .draw-btn {
			font-size: 0.95rem;
		}
		.stems {
			display: none;
		}
	}
	@media (max-width: 760px) {
		.studio {
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: minmax(0, 1fr) auto;
			min-height: 560px;
		}
		.hud {
			flex-wrap: wrap;
			padding: 0.6rem 0.7rem;
			gap: 0.4rem;
		}
		.mark {
			font-size: 1.35rem;
		}
		.tools {
			margin-left: auto;
			flex: 1 1 auto;
			min-width: 0;
			flex-wrap: wrap;
			justify-content: flex-end;
		}
		.tools button {
			min-width: 2rem;
			height: 2rem;
			font-size: 0.9rem;
			padding: 0 0.35rem;
		}
		.tools .draw-btn {
			order: 10;
			flex-basis: 100%;
			margin: 0.2rem 0 0;
			height: 2.3rem;
		}
		.sheet.open {
			max-height: 68svh;
		}
		.sheet {
			position: relative;
			z-index: 8;
			max-height: 52svh;
			background: var(--s-paper);
			border-top: 3px solid var(--s-ink);
			display: flex;
			flex-direction: column;
			box-shadow: 0 -10px 0 color-mix(in srgb, var(--s-accent) 70%, transparent);
			transition: max-height 0.35s var(--ease-out);
		}
		.handle {
			align-self: stretch;
			border: 0;
			background: transparent;
			padding: 0.45rem 0 0.15rem;
			cursor: pointer;
			display: grid;
			place-items: center;
		}
		.handle span {
			width: 3.2rem;
			height: 5px;
			background: var(--s-ink);
		}
		.sheet .tabs {
			border-top: 2px solid var(--s-ink);
			border-bottom: 0;
		}
		.sheet.open .tabs {
			border-bottom: 2px solid var(--s-ink);
		}
		.sheet-body {
			overflow-y: auto;
			overscroll-behavior: contain;
			padding: 0.9rem 0.9rem 2rem;
			min-height: 0;
			flex: 1;
		}
		.drop-hint {
			inset: 6.4rem 0.6rem 0.6rem;
		}
	}
	/* Touch: every control at least 44px (Apple / WCAG target size). */
	@media (pointer: coarse) {
		.tools button {
			min-width: 44px;
			height: 44px;
		}
		.irow {
			flex-wrap: wrap;
			gap: 0.25rem;
			--cp-size: 44px;
		}
		.irow button,
		.close {
			min-width: 44px;
			height: 44px;
		}
		.irow.dots button {
			width: 30px;
			height: 30px;
			min-width: 0;
			position: relative;
		}
		.irow.dots button::before {
			content: '';
			position: absolute;
			inset: -7px;
		}
		.irow.dots {
			gap: 0.55rem;
			padding: 0.3rem 0.2rem;
			--cp-size: 30px;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.burst i,
		.card,
		.toast,
		.cheats {
			animation: none;
		}
	}
</style>
