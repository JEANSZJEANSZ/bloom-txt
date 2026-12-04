<script lang="ts">
	import Icon from './Icon.svelte';
	import { onDestroy, onMount } from 'svelte';
	import {
		compactStrokes,
		CORE_EXT,
		CUSTOM_BASE,
		FORM_LABEL,
		FORM_LAYERS,
		FORMS,
		LAYERS_MAX,
		LAYERS_MIN,
		MAX_CORE_POINTS,
		MAX_CORE_STROKES,
		MAX_CUSTOM_POINTS,
		MAX_STROKES,
		nearestColorId,
		normalizeCustom,
		PAD_MAX,
		SYM_MAX,
		SYM_MIN,
		type CustomFlower,
		type FormId,
	} from '../lib/customFlower';
	import { hslHex, hexHsl } from '../lib/backdrop';
	import { drawGridFast, measureGrid, stageBg, waitForFonts } from '../lib/draw';
	import { renderBouquet } from '../lib/render';
	import { sfx } from '../lib/sfx';
	import type { Placement } from '../lib/types';
	import ColorPick from './ColorPick.svelte';

	let {
		initial,
		full = false,
		onadd,
		onclose,
	}: {
		initial?: CustomFlower;
		/** The bouquet already holds three hand-drawn flowers (or the vase is full). */
		full?: boolean;
		onadd: (c: CustomFlower) => void;
		onclose: () => void;
	} = $props();

	type Pt = [number, number];
	type Stroke = { pts: Pt[]; ink: string };
	type Layer = 'petal' | 'core';
	const PETALS = ['ff5b2e', 'ff8ad4', 'ffd23d', 'b46bff', '4da3ff', 'f6f3ec', 'e3142e', '7dff9a', '8a1020', 'ffb3c7'];
	const CENTERS = ['ffc53d', '2a1210', '6b3a1f', 'f6f3ec', 'ff5b2e', 'd7ff3d', '3fae55', '8a5cff'];

	// svelte-ignore state_referenced_locally
	const seed = initial;
	let sym = $state(seed?.sym ?? 6);
	let center = $state(seed?.center ?? 'ffc53d');
	let form = $state<FormId>(seed?.form ?? 'flat');
	let layers = $state(seed?.layers ?? FORM_LAYERS[seed?.form ?? 'flat']);
	let strokes = $state<Stroke[]>(seed ? seed.strokes.map((s, i) => ({ pts: pairs(s), ink: seed.ink?.[i] ?? seed.petal })) : []);
	let core = $state<Stroke[]>(seed?.core ? seed.core.map((s, i) => ({ pts: pairs(s), ink: seed.coreInk?.[i] ?? seed.center })) : []);
	let layer = $state<Layer>('petal');
	let inkPetal = $state(seed?.ink?.[seed.ink.length - 1] ?? seed?.petal ?? 'ff8ad4');
	let inkCore = $state(seed?.coreInk?.[seed.coreInk.length - 1] ?? seed?.center ?? '6b3a1f');
	let selStroke = $state(-1);
	let live: Pt[] | null = null;
	let hue = $state(Math.round(hexHsl(seed?.petal ?? 'ff8ad4').h));

	const cur = $derived(layer === 'petal' ? strokes : core);
	const ink = $derived(layer === 'petal' ? inkPetal : inkCore);

	function build(ps: Stroke[], cs: Stroke[], liveP?: Pt[] | null, liveC?: Pt[] | null): CustomFlower {
		const keep: number[] = [];
		const pAll = liveP ? [...ps, { pts: liveP, ink: inkPetal }] : ps;
		const cAll = liveC ? [...cs, { pts: liveC, ink: inkCore }] : cs;
		const st = compactStrokes(
			pAll.map((s) => s.pts),
			MAX_CUSTOM_POINTS,
			keep,
		);
		const keepC: number[] = [];
		const cst = compactStrokes(
			cAll.map((s) => s.pts),
			MAX_CORE_POINTS,
			keepC,
			MAX_CORE_STROKES,
		);
		const pInk = keep.map((i) => pAll[i].ink);
		return normalizeCustom({
			sym,
			petal: pInk[0] ?? inkPetal,
			center,
			strokes: st,
			ink: pInk,
			...(cst.length ? { core: cst, coreInk: keepC.map((i) => cAll[i].ink) } : {}),
			form,
			layers,
		});
	}

	const flower = $derived<CustomFlower>(build(strokes, core));
	const points = $derived(
		layer === 'petal' ? flower.strokes.reduce((n, s) => n + s.length / 2, 0) : (flower.core ?? []).reduce((n, s) => n + s.length / 2, 0),
	);
	const rawPoints = $derived(cur.reduce((n, s) => n + s.pts.length, 0));
	const cap = $derived(layer === 'petal' ? MAX_CUSTOM_POINTS : MAX_CORE_POINTS);
	const canAdd = $derived(flower.strokes.some((s) => s.length >= 6) && !full);

	function pairs(flat: number[]): Pt[] {
		const out: Pt[] = [];
		for (let i = 0; i + 1 < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
		return out;
	}

	function setCur(next: Stroke[]) {
		if (layer === 'petal') strokes = next;
		else core = next;
	}

	/* ------------------------------------------------------------- the pad */

	let pad: HTMLCanvasElement | undefined;
	let padSize = 0;

	function toPad(e: PointerEvent): Pt {
		const r = pad!.getBoundingClientRect();
		return [((e.clientX - r.left) / r.width) * PAD_MAX, ((e.clientY - r.top) / r.height) * PAD_MAX];
	}

	function down(e: PointerEvent) {
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		pad?.setPointerCapture(e.pointerId);
		live = [toPad(e)];
		sfx('tick', 1.4);
		paint();
	}
	function move(e: PointerEvent) {
		if (!live) return;
		const evs = e.getCoalescedEvents?.() ?? [e];
		for (const ev of evs) live.push(toPad(ev));
		paint();
		schedulePreview();
	}
	function up() {
		if (!live) return;
		if (live.length > 1) {
			const max = layer === 'petal' ? MAX_STROKES : MAX_CORE_STROKES;
			setCur([...cur, { pts: live, ink }].slice(-max));
			selStroke = -1;
			sfx('pluck', 0.8 + Math.random() * 0.4);
		} else {
			// A tap selects the stroke under the pen (for recolouring).
			const p = live[0];
			let best = -1;
			let bd = 3.5;
			cur.forEach((s, i) => {
				for (const q of s.pts) {
					const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
					if (d < bd) {
						bd = d;
						best = i;
					}
				}
			});
			selStroke = best === selStroke ? -1 : best;
		}
		live = null;
		paint();
	}

	function rot(pts: Pt[], k: number, n: number): Pt[] {
		const a = (k / n) * Math.PI * 2;
		const ca = Math.cos(a);
		const sa = Math.sin(a);
		const c = PAD_MAX / 2;
		return pts.map(([x, y]) => [c + (x - c) * ca - (y - c) * sa, c + (x - c) * sa + (y - c) * ca]);
	}
	function scaled(pts: Pt[], k: number): Pt[] {
		const c = PAD_MAX / 2;
		return pts.map(([x, y]) => [c + (x - c) * k, c + (y - c) * k]);
	}

	function path(ctx: CanvasRenderingContext2D, pts: Pt[]) {
		ctx.beginPath();
		ctx.moveTo(pts[0][0], pts[0][1]);
		for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
	}

	function paint() {
		const c = pad;
		if (!c) return;
		const ctx = c.getContext('2d');
		if (!ctx) return;
		const css = c.clientWidth;
		if (!css) return;
		const dpr = Math.min(2, window.devicePixelRatio || 1);
		if (padSize !== css) {
			padSize = css;
			c.width = Math.round(css * dpr);
			c.height = Math.round(css * dpr);
		}
		ctx.setTransform((css * dpr) / PAD_MAX, 0, 0, (css * dpr) / PAD_MAX, 0, 0);
		ctx.fillStyle = '#14110f';
		ctx.fillRect(0, 0, PAD_MAX, PAD_MAX);
		const mid = PAD_MAX / 2;
		ctx.fillStyle = 'rgba(241,233,220,0.16)';
		for (let y = 3.5; y < PAD_MAX; y += 4) for (let x = 3.5; x < PAD_MAX; x += 4) ctx.fillRect(x - 0.15, y - 0.15, 0.3, 0.3);
		ctx.strokeStyle = 'rgba(241,233,220,0.22)';
		ctx.lineWidth = 0.18;
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';
		const n = sym || 1;
		if (layer === 'petal') {
			for (const r of [mid * 0.3, mid * 0.62, mid * 0.94]) {
				ctx.beginPath();
				ctx.arc(mid, mid, r, 0, Math.PI * 2);
				ctx.stroke();
			}
			if (sym) {
				ctx.setLineDash([0.6, 0.9]);
				for (let k = 0; k < sym; k++) {
					const a = (k / sym) * Math.PI * 2 - Math.PI / 2;
					ctx.beginPath();
					ctx.moveTo(mid, mid);
					ctx.lineTo(mid + Math.cos(a) * mid * 0.98, mid + Math.sin(a) * mid * 0.98);
					ctx.stroke();
				}
				ctx.setLineDash([]);
			}
			const all: Stroke[] = live ? [...strokes, { pts: live, ink }] : strokes;
			for (let k = 0; k < n; k++) {
				const ghost = k > 0;
				all.forEach((s, si) => {
					const pts = k ? rot(s.pts, k, n) : s.pts;
					if (pts.length < 2) return;
					path(ctx, pts);
					if (!ghost) {
						ctx.fillStyle = `#${s.ink}33`;
						ctx.fill();
					}
					ctx.strokeStyle = ghost ? `#${s.ink}66` : `#${s.ink}`;
					ctx.lineWidth = ghost ? 0.7 : 1.3;
					ctx.stroke();
					if (!ghost && si === selStroke) {
						ctx.setLineDash([1, 0.8]);
						ctx.strokeStyle = '#d7ff3d';
						ctx.lineWidth = 0.5;
						ctx.stroke();
						ctx.setLineDash([]);
					}
				});
			}
			// The centre: the drawn core in miniature, or the seed disc.
			if (core.length) {
				for (const s of core) {
					const pts = scaled(s.pts, CORE_EXT);
					if (pts.length < 2) continue;
					path(ctx, pts);
					ctx.fillStyle = `#${s.ink}`;
					ctx.fill();
				}
			} else {
				ctx.fillStyle = `#${center}`;
				ctx.beginPath();
				ctx.arc(mid, mid, mid * 0.13, 0, Math.PI * 2);
				ctx.fill();
				ctx.strokeStyle = '#d7ff3d';
				ctx.lineWidth = 0.25;
				ctx.stroke();
			}
		} else {
			// Core pad: the centre zoomed in, petals faint behind for scale.
			ctx.save();
			ctx.globalAlpha = 0.28;
			for (let k = 0; k < n; k++) {
				for (const s of strokes) {
					const pts = scaled(k ? rot(s.pts, k, n) : s.pts, 1 / CORE_EXT);
					if (pts.length < 2) continue;
					path(ctx, pts);
					ctx.fillStyle = `#${s.ink}`;
					ctx.fill();
				}
			}
			ctx.restore();
			ctx.setLineDash([0.6, 0.9]);
			ctx.beginPath();
			ctx.arc(mid, mid, (mid * 0.15) / CORE_EXT, 0, Math.PI * 2);
			ctx.stroke();
			ctx.beginPath();
			ctx.arc(mid, mid, mid * 0.98, 0, Math.PI * 2);
			ctx.stroke();
			ctx.setLineDash([]);
			const all: Stroke[] = live ? [...core, { pts: live, ink }] : core;
			all.forEach((s, si) => {
				if (s.pts.length < 2) return;
				path(ctx, s.pts);
				ctx.fillStyle = `#${s.ink}aa`;
				ctx.fill();
				ctx.strokeStyle = `#${s.ink}`;
				ctx.lineWidth = 1.3;
				ctx.stroke();
				if (si === selStroke) {
					ctx.setLineDash([1, 0.8]);
					ctx.strokeStyle = '#d7ff3d';
					ctx.lineWidth = 0.5;
					ctx.stroke();
					ctx.setLineDash([]);
				}
			});
		}
	}

	$effect(() => {
		void sym;
		void center;
		void strokes;
		void core;
		void layer;
		void selStroke;
		paint();
	});

	/* ---------------------------------------------------------- 3D preview */

	let view: HTMLCanvasElement | undefined;
	let raf = 0;
	let yaw = 0.4;
	let pitch = $state(0.18);
	let zoom = $state(1);
	let spinning = $state(true);
	let lastTs = 0;
	let previewFlower: CustomFlower = { sym: 0, petal: 'ffffff', center: 'ffc53d', strokes: [] };
	let pending = 0;
	let born = 0;
	let dirty = true;

	function schedulePreview() {
		if (pending) return;
		pending = window.setTimeout(() => {
			pending = 0;
			previewFlower = layer === 'petal' ? build(strokes, core, live) : build(strokes, core, null, live);
			dirty = true;
		}, 90);
	}

	$effect(() => {
		previewFlower = flower;
		born = performance.now();
		dirty = true;
	});

	// Drag to turn (x = spin, y = tilt), wheel / pinch to zoom.
	const vp = new Map<number, { x: number; y: number }>();
	let vDrag: { x: number; y: number } | null = null;
	let pinch0 = 0;
	let zoom0 = 1;
	function vDown(e: PointerEvent) {
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		view?.setPointerCapture(e.pointerId);
		vp.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (vp.size === 2) {
			const [a, b] = [...vp.values()];
			pinch0 = Math.hypot(a.x - b.x, a.y - b.y);
			zoom0 = zoom;
			vDrag = null;
			return;
		}
		vDrag = { x: e.clientX, y: e.clientY };
		if (spinning) {
			spinning = false;
		}
	}
	function vMove(e: PointerEvent) {
		if (!vp.has(e.pointerId)) return;
		vp.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (vp.size === 2 && pinch0) {
			const [a, b] = [...vp.values()];
			zoom = clampZ(zoom0 * (Math.hypot(a.x - b.x, a.y - b.y) / pinch0));
			dirty = true;
			return;
		}
		if (!vDrag) return;
		const w = Math.max(160, view?.clientWidth ?? 300);
		yaw += ((e.clientX - vDrag.x) / w) * Math.PI * 1.6;
		pitch = Math.max(-0.9, Math.min(1.2, pitch + ((e.clientY - vDrag.y) / w) * 2.2));
		vDrag = { x: e.clientX, y: e.clientY };
		dirty = true;
	}
	function vUp(e: PointerEvent) {
		vp.delete(e.pointerId);
		if (vp.size < 2) pinch0 = 0;
		if (!vp.size) vDrag = null;
	}
	function clampZ(z: number) {
		return Math.max(0.6, Math.min(2.6, z));
	}
	function vWheel(e: WheelEvent) {
		e.preventDefault();
		zoom = clampZ(zoom * Math.exp(-e.deltaY * 0.0015));
		dirty = true;
	}
	function resetView() {
		yaw = 0.4;
		pitch = 0.18;
		zoom = 1;
		dirty = true;
	}
	function toggleSpin() {
		spinning = !spinning;
		sfx('tick', spinning ? 1.2 : 0.9);
	}

	function loop(ts: number) {
		raf = requestAnimationFrame(loop);
		if (ts - lastTs < 33) return;
		const dt = lastTs ? Math.min(0.1, (ts - lastTs) / 1000) : 0.033;
		lastTs = ts;
		const blooming = ts - born < 950;
		if (spinning) yaw += dt * 0.9;
		else if (!dirty && !blooming) return;
		dirty = false;
		const c = view;
		if (!c) return;
		const ctx = c.getContext('2d');
		if (!ctx) return;
		const cols = 96;
		const rows = 44;
		const css = c.parentElement?.clientWidth ?? 320;
		const m = measureGrid(ctx, cols, rows, css, '');
		const dpr = Math.min(1.5, window.devicePixelRatio || 1);
		const w = Math.round(m.width * dpr);
		if (c.width !== w) {
			c.width = w;
			c.height = Math.round(m.height * dpr);
			c.style.width = `${m.width}px`;
			c.style.height = `${m.height}px`;
		}
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		const f: Placement = { id: CUSTOM_BASE, color: nearestColorId(previewFlower.petal), custom: previewFlower };
		const has = previewFlower.strokes.some((s) => s.length >= 4);
		const k = Math.min(1, (ts - born) / 900);
		const out = renderBouquet({
			flowers: has ? [f] : [],
			complete: true,
			focus: true,
			yaw,
			pitch,
			zoom,
			time: ts / 1000,
			cols,
			rows,
			stars: false,
			particles: false,
			sway: false,
			pick: false,
			bloomIn: has && k < 1 ? [{ index: 0, t: 0.35 + 0.65 * (1 - (1 - k) ** 3) }] : undefined,
		});
		drawGridFast(ctx, out.grid, '', m, 1, dpr, stageBg('14110f'));
	}

	/* ------------------------------------------------------------- actions */

	function undoStroke() {
		setCur(cur.slice(0, -1));
		selStroke = -1;
		sfx('tick', 0.8);
	}
	function deleteStroke() {
		if (selStroke < 0) return;
		setCur(cur.filter((_, i) => i !== selStroke));
		selStroke = -1;
		sfx('thud');
	}
	function clearAll() {
		setCur([]);
		selStroke = -1;
		sfx('thud');
	}
	function setInk(hex: string) {
		if (layer === 'petal') inkPetal = hex;
		else {
			inkCore = hex;
			if (!core.length) center = hex;
		}
		if (selStroke >= 0 && selStroke < cur.length) setCur(cur.map((s, i) => (i === selStroke ? { ...s, ink: hex } : s)));
	}
	function pickSwatch(hex: string) {
		setInk(hex);
		hue = Math.round(hexHsl(hex).h);
		sfx('pluck', 1.1);
	}
	function switchLayer(l: Layer) {
		if (l === layer) return;
		layer = l;
		selStroke = -1;
		sfx('tick', l === 'core' ? 1.3 : 1);
	}
	function setForm(f: FormId) {
		form = f;
		layers = FORM_LAYERS[f];
		sfx('pop', 1.1);
	}

	function shape(kind: 'drop' | 'heart' | 'spike' | 'round', size = 1): Pt[] {
		const c = PAD_MAX / 2;
		const pts: Pt[] = [];
		const N = 60;
		for (let i = 0; i <= N; i++) {
			const t = (i / N) * Math.PI * 2;
			const u = 0.5 - 0.5 * Math.cos(t);
			let wdt = Math.sin(t) * Math.sin(t / 2);
			let len = 28 * u;
			if (kind === 'heart') {
				wdt = Math.sin(t) * (0.6 + 0.6 * Math.abs(Math.sin(t / 2))) * 0.9;
				len = 26 * u - 4 * Math.pow(Math.sin(t), 2);
			} else if (kind === 'spike') {
				wdt *= 0.35;
				len = 30 * u;
			} else if (kind === 'round') {
				wdt = Math.sin(t) * 1.1;
				len = 22 * u;
			}
			pts.push([c + 10 * wdt * size, c - len * size]);
		}
		return pts;
	}
	function blob(r: number, wob = 0, n = 40): Pt[] {
		const c = PAD_MAX / 2;
		return Array.from({ length: n + 1 }, (_, i) => {
			const a = (i / n) * Math.PI * 2;
			const rr = r * (1 + wob * Math.sin(a * 7));
			return [c + Math.cos(a) * rr, c + Math.sin(a) * rr] as Pt;
		});
	}
	function template(kind: 'drop' | 'heart' | 'spike' | 'round') {
		if (layer === 'core') {
			const r = kind === 'round' ? 18 : kind === 'spike' ? 22 : 14;
			core = [{ pts: blob(r, kind === 'spike' ? 0.18 : kind === 'heart' ? 0.08 : 0), ink: inkCore }];
		} else {
			strokes = [{ pts: shape(kind), ink: inkPetal }];
			if (kind === 'round' && sym > 8) sym = 6;
		}
		selStroke = -1;
		sfx('pop', 1.2);
	}
	function preset(kind: 'rose' | 'lavender' | 'tulip' | 'daisy') {
		layer = 'petal';
		selStroke = -1;
		if (kind === 'rose') {
			sym = 5;
			form = 'rose';
			layers = 4;
			strokes = [
				{ pts: shape('round'), ink: 'e3142e' },
				{ pts: shape('round', 0.55), ink: '8a1020' },
			];
			core = [];
			center = '8a1020';
			inkPetal = 'e3142e';
		} else if (kind === 'lavender') {
			sym = 4;
			form = 'spike';
			layers = 4;
			strokes = [{ pts: shape('round'), ink: 'b46bff' }];
			core = [];
			inkPetal = 'b46bff';
		} else if (kind === 'tulip') {
			sym = 6;
			form = 'cup';
			layers = 2;
			strokes = [
				{ pts: shape('drop'), ink: 'ff5b2e' },
				{ pts: shape('drop', 0.5), ink: 'ffd23d' },
			];
			core = [];
			inkPetal = 'ff5b2e';
		} else {
			sym = 12;
			form = 'flat';
			layers = 1;
			strokes = [{ pts: shape('spike'), ink: 'f6f3ec' }];
			core = [
				{ pts: blob(22, 0.05), ink: 'ffc53d' },
				{ pts: blob(9), ink: 'ff9f1c' },
			];
			inkPetal = 'f6f3ec';
			inkCore = 'ffc53d';
		}
		hue = Math.round(hexHsl(inkPetal).h);
		sfx('chime', 1.3);
	}
	function add() {
		if (!canAdd) return;
		sfx('chime');
		onadd($state.snapshot(flower) as CustomFlower);
	}
	function onkey(e: KeyboardEvent) {
		const el = e.target as HTMLElement | null;
		if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
			if (e.key === 'Escape') onclose();
			return;
		}
		if (e.key === 'Escape') {
			e.preventDefault();
			onclose();
		} else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
			e.preventDefault();
			e.stopPropagation();
			undoStroke();
		} else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
			add();
		} else if (e.key === ' ' && !e.metaKey && !e.ctrlKey) {
			e.preventDefault();
			toggleSpin();
		} else if ((e.key === 'Delete' || e.key === 'Backspace') && selStroke >= 0) {
			e.preventDefault();
			deleteStroke();
		}
	}

	let dialog: HTMLDivElement | undefined;
	onMount(() => {
		waitForFonts().then(() => {
			dirty = true;
			if (!raf) raf = requestAnimationFrame(loop);
		});
		raf = requestAnimationFrame(loop);
		paint();
		dialog?.focus();
		const ro = new ResizeObserver(() => {
			padSize = 0;
			paint();
			dirty = true;
		});
		if (pad) ro.observe(pad);
		if (view?.parentElement) ro.observe(view.parentElement);
		view?.addEventListener('wheel', vWheel, { passive: false });
		return () => {
			ro.disconnect();
			view?.removeEventListener('wheel', vWheel);
		};
	});
	onDestroy(() => {
		if (raf) cancelAnimationFrame(raf);
		if (pending) clearTimeout(pending);
	});
</script>

<svelte:window onkeydown={onkey} />

<div class="scrim" role="presentation" onpointerdown={(e) => e.target === e.currentTarget && onclose()}>
	<div class="book" role="dialog" aria-modal="true" aria-labelledby="sk-title" tabindex="-1" bind:this={dialog}>
		<header>
			<p class="kicker">Sketchbook · {layer === 'petal' ? (sym ? 'draw one petal' : 'draw the outline') : 'draw the centre'}</p>
			<h2 id="sk-title">Draw a <em>flower</em></h2>
			<button type="button" class="x" onclick={onclose} aria-label="Close the sketchbook"><Icon name="close" /></button>
		</header>

		<div class="cols">
			<div class="pad-col">
				<div class="layer-tabs" role="tablist" aria-label="What you are drawing">
					<button type="button" role="tab" aria-selected={layer === 'petal'} class:on={layer === 'petal'} onclick={() => switchLayer('petal')}>
						<small>01</small> Petals <b>{strokes.length}</b>
					</button>
					<button type="button" role="tab" aria-selected={layer === 'core'} class:on={layer === 'core'} onclick={() => switchLayer('core')}>
						<small>02</small> Core <b>{core.length || '·'}</b>
					</button>
				</div>
				<div class="pad-wrap">
					<canvas
						class="pad"
						bind:this={pad}
						onpointerdown={down}
						onpointermove={move}
						onpointerup={up}
						onpointercancel={up}
						aria-label={layer === 'petal'
							? 'Drawing pad. Draw a petal outward from the centre; it repeats around the flower. Tap a stroke to select it.'
							: 'Core pad. Draw the middle of the flower, zoomed in. Leave it empty for a round seed disc.'}
					></canvas>
					{#if !cur.length}
						<p class="hint" aria-hidden="true">
							{layer === 'core' ? 'draw the centre · empty = round seed disc' : sym ? 'draw one petal from the centre ↑' : 'draw the whole flower outline'}
						</p>
					{/if}
				</div>
				<div class="tools">
					<button type="button" onclick={undoStroke} disabled={!cur.length}>Undo</button>
					<button type="button" onclick={clearAll} disabled={!cur.length}>Clear</button>
					<span class="meter" title="Points stored in the link">{points}/{cap} pts{rawPoints > points ? ' · simplified' : ''}</span>
				</div>
				{#if cur.length}
					<div class="tools strokes" aria-label="Strokes">
						<span>Strokes</span>
						{#each cur as s, i (i)}
							<button
								type="button"
								class="stroke"
								class:on={selStroke === i}
								style:--c="#{s.ink}"
								aria-pressed={selStroke === i}
								aria-label="Stroke {i + 1}"
								title="Select to recolour"
								onclick={() => (selStroke = selStroke === i ? -1 : i)}>{i + 1}</button
							>
						{/each}
						{#if selStroke >= 0}
							<button type="button" class="del" onclick={deleteStroke}>Delete</button>
						{/if}
					</div>
				{/if}
				<div class="tools tpl">
					<span>Shape</span>
					<button type="button" onclick={() => template('drop')}>Drop</button>
					<button type="button" onclick={() => template('heart')}>Heart</button>
					<button type="button" onclick={() => template('spike')}>Spike</button>
					<button type="button" onclick={() => template('round')}>Round</button>
				</div>
				<div class="tools tpl presets">
					<span>Presets</span>
					<button type="button" onclick={() => preset('rose')}><Icon name="flower" size={14} /> Rose</button>
					<button type="button" onclick={() => preset('lavender')}><Icon name="sparkle" size={14} /> Lavender</button>
					<button type="button" onclick={() => preset('tulip')}><Icon name="heart" size={14} /> Tulip</button>
					<button type="button" onclick={() => preset('daisy')}><Icon name="star" size={14} /> Daisy</button>
				</div>
			</div>

			<div class="side">
				<div class="preview" aria-label="Live 3D preview of your flower. Drag to turn it, scroll or pinch to zoom." role="img">
					<canvas
						bind:this={view}
						onpointerdown={vDown}
						onpointermove={vMove}
						onpointerup={vUp}
						onpointercancel={vUp}
						ondblclick={resetView}
					></canvas>
					<span class="tag">live 3D · drag to turn</span>
					<div class="pv-tools">
						<button type="button" onclick={toggleSpin} aria-pressed={!spinning} title="Pause / spin (space)"><Icon name={spinning ? 'pause' : 'play'} size={13} /> {spinning ? 'Pause' : 'Spin'}</button>
						<button type="button" onclick={() => ((zoom = clampZ(zoom / 1.2)), (dirty = true))} aria-label="Zoom out"><Icon name="minus" size={14} /></button>
						<button type="button" onclick={() => ((zoom = clampZ(zoom * 1.2)), (dirty = true))} aria-label="Zoom in"><Icon name="plus" size={14} /></button>
						<button type="button" onclick={resetView} title="Reset the view" aria-label="Reset the view"><Icon name="rotate-ccw" size={14} /></button>
					</div>
				</div>

				<fieldset>
					<legend>Form</legend>
					<div class="syms forms">
						{#each FORMS as f (f)}
							<button type="button" class:on={form === f} onclick={() => setForm(f)}>{FORM_LABEL[f]}</button>
						{/each}
					</div>
					<label class="layers">
						<span>{form === 'spike' ? 'Tiers' : 'Rings'} <b>{form === 'spike' ? layers * 2 : layers}</b></span>
						<input type="range" min={LAYERS_MIN} max={LAYERS_MAX} step="1" bind:value={layers} />
					</label>
				</fieldset>

				<fieldset>
					<legend>Symmetry</legend>
					<div class="syms">
						<button type="button" class:on={sym === 0} onclick={() => (sym = 0)}>Free</button>
						{#each Array.from({ length: SYM_MAX - SYM_MIN + 1 }, (_, i) => i + SYM_MIN) as n (n)}
							<button type="button" class:on={sym === n} onclick={() => (sym = n)}>{n}</button>
						{/each}
					</div>
				</fieldset>

				<fieldset>
					<legend>
						{layer === 'petal' ? 'Petal ink' : 'Core ink'}
						<span class="sub">{selStroke >= 0 ? `· recolouring stroke ${selStroke + 1}` : '· for the next stroke'}</span>
					</legend>
					<div class="chips">
						{#each layer === 'petal' ? PETALS : CENTERS as p (p)}
							<button type="button" class:on={ink === p} style:--c="#{p}" aria-label="Ink #{p}" onclick={() => pickSwatch(p)}></button>
						{/each}
						<ColorPick
							value={(layer === 'petal' ? PETALS : CENTERS).includes(ink) ? '' : ink}
							seed={ink}
							label="Any ink colour"
							onchange={(h) => {
								setInk(h);
								hue = Math.round(hexHsl(h).h);
							}}
						/>
					</div>
					<input
						class="hue"
						type="range"
						min="0"
						max="359"
						aria-label="Ink hue"
						bind:value={hue}
						oninput={() => setInk(hslHex(hue, 0.85, layer === 'petal' ? 0.62 : 0.5))}
					/>
				</fieldset>

				<button type="button" class="add" onclick={add} disabled={!canAdd}>
					{#if full}Bouquet holds 3 drawn flowers{:else}{initial ? 'Update flower' : 'Add to bouquet'} <Icon name="arrow-right" />{/if}
				</button>
			</div>
		</div>
	</div>
</div>

<style>
	.scrim {
		position: fixed;
		inset: 0;
		z-index: 90;
		background: rgba(10, 8, 7, 0.72);
		display: grid;
		place-items: center;
		padding: 1rem;
		animation: fade 0.25s ease;
	}
	.book {
		width: min(940px, 100%);
		max-height: calc(100svh - 2rem);
		overflow: auto;
		background: var(--s-paper);
		color: var(--s-ink);
		border: 3px solid var(--s-ink);
		box-shadow: 12px 12px 0 var(--s-accent);
		padding: 1.2rem 1.4rem 1.4rem;
		animation: rise 0.42s var(--ease-out);
		outline: none;
	}
	header {
		position: relative;
		margin-bottom: 0.9rem;
	}
	.kicker {
		margin: 0;
		font-family: var(--mono);
		font-size: 0.7rem;
		letter-spacing: 0.16em;
		text-transform: uppercase;
		color: var(--s-accent);
	}
	h2 {
		margin: 0.1rem 0 0;
		font-family: var(--serif);
		font-weight: 400;
		font-size: clamp(2rem, 5vw, 3.2rem);
		line-height: 0.95;
		letter-spacing: -0.03em;
	}
	h2 em {
		font-style: italic;
		color: var(--s-accent);
	}
	.x {
		position: absolute;
		top: -0.2rem;
		right: -0.3rem;
		width: 2.4rem;
		height: 2.4rem;
		font-size: 1.6rem;
		line-height: 1;
		border: 2px solid var(--s-ink);
		background: transparent;
		color: var(--s-ink);
		cursor: pointer;
	}
	.cols {
		display: grid;
		grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr);
		gap: 1.3rem;
	}
	.pad-col {
		width: 100%;
		max-width: max(16rem, calc(100svh - 17rem));
		justify-self: center;
	}
	.pad-wrap {
		position: relative;
		border: 3px solid var(--s-ink);
		line-height: 0;
	}
	.pad {
		width: 100%;
		aspect-ratio: 1;
		display: block;
		touch-action: none;
		cursor: crosshair;
	}
	.hint {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 1rem;
		margin: 0;
		text-align: center;
		color: #f1e9dc;
		font-family: var(--mono);
		font-size: 0.78rem;
		line-height: 1.2;
		opacity: 0.75;
		pointer-events: none;
		animation: bob 1.8s ease-in-out infinite;
	}
	.tools {
		display: flex;
		gap: 0.4rem;
		align-items: center;
		flex-wrap: wrap;
		margin-top: 0.6rem;
	}
	.tools button,
	.syms button {
		font-family: var(--mono);
		font-size: 0.74rem;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		border: 2px solid var(--s-ink);
		background: transparent;
		color: var(--s-ink);
		padding: 0.32rem 0.6rem;
		cursor: pointer;
	}
	.tools button:hover:not(:disabled),
	.syms button:hover {
		background: var(--s-ink);
		color: var(--s-paper);
	}
	.tools button:disabled {
		opacity: 0.35;
		cursor: default;
	}
	.tpl span,
	.meter {
		font-family: var(--mono);
		font-size: 0.7rem;
		opacity: 0.7;
	}
	.meter {
		margin-left: auto;
	}
	.preview {
		position: relative;
		background: #14110f;
		border: 3px solid var(--s-ink);
		line-height: 0;
		min-height: 160px;
		display: grid;
		place-items: center;
	}
	.preview canvas {
		max-width: 100%;
	}
	.tag {
		position: absolute;
		top: 0.4rem;
		left: 0.5rem;
		line-height: 1;
		font-family: var(--mono);
		font-size: 0.62rem;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: #d7ff3d;
	}
	.side {
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
		min-width: 0;
	}
	fieldset {
		border: 0;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.4rem;
	}
	legend {
		font-family: var(--mono);
		font-size: 0.68rem;
		letter-spacing: 0.16em;
		text-transform: uppercase;
		margin-bottom: 0.35rem;
		padding: 0;
	}
	.syms {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
	}
	.syms button {
		min-width: 2.2rem;
		padding: 0.3rem 0.4rem;
		font-family: var(--serif);
		font-size: 1.05rem;
		text-transform: none;
	}
	.syms button.on {
		background: var(--s-accent);
		border-color: var(--s-ink);
		color: var(--s-ink);
	}
	.chips {
		display: flex;
		gap: 0.35rem;
		flex-wrap: wrap;
		--cp-size: 1.9rem;
	}
	.chips button {
		width: 1.9rem;
		height: 1.9rem;
		background: var(--c);
		border: 2px solid var(--s-ink);
		cursor: pointer;
		border-radius: 50%;
		transition: transform 0.15s var(--ease-out);
	}
	.chips button:hover {
		transform: scale(1.12);
	}
	.chips button.on {
		box-shadow: 0 0 0 3px var(--s-paper), 0 0 0 5px var(--s-ink);
	}
	.hue {
		appearance: none;
		-webkit-appearance: none;
		height: 12px;
		border: 2px solid var(--s-ink);
		background: linear-gradient(90deg, #f44, #fd4, #4e6, #4df, #64f, #f4d, #f44);
		margin: 0.2rem 0 0;
	}
	.hue::-webkit-slider-thumb {
		-webkit-appearance: none;
		width: 12px;
		height: 22px;
		background: var(--s-paper);
		border: 2px solid var(--s-ink);
	}
	.add {
		margin-top: auto;
		font-family: var(--serif);
		font-style: italic;
		font-size: 1.5rem;
		padding: 0.7rem 1rem;
		background: var(--s-ink);
		color: var(--s-paper);
		border: 3px solid var(--s-ink);
		cursor: pointer;
		text-align: left;
		box-shadow: 5px 5px 0 var(--s-accent);
		transition: transform 0.15s var(--ease-out), box-shadow 0.15s var(--ease-out);
	}
	.add:hover:not(:disabled) {
		transform: translate(-2px, -2px);
		box-shadow: 7px 7px 0 var(--s-accent);
	}
	.add:disabled {
		opacity: 0.45;
		cursor: default;
		box-shadow: none;
	}
	.layer-tabs {
		display: grid;
		grid-template-columns: 1fr 1fr;
		margin-bottom: -3px;
	}
	.layer-tabs button {
		font-family: var(--mono);
		font-size: 0.74rem;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		border: 3px solid var(--s-ink);
		background: transparent;
		color: var(--s-ink);
		padding: 0.45rem 0.6rem;
		cursor: pointer;
		text-align: left;
		display: flex;
		gap: 0.4rem;
		align-items: baseline;
	}
	.layer-tabs button + button {
		border-left: 0;
	}
	.layer-tabs button.on {
		background: var(--s-ink);
		color: var(--s-paper);
	}
	.layer-tabs small {
		opacity: 0.6;
	}
	.layer-tabs b {
		margin-left: auto;
		color: var(--s-accent);
	}
	.strokes .stroke {
		min-width: 1.9rem;
		padding: 0.25rem 0.35rem;
		border-color: var(--s-ink);
		background: var(--c);
		color: #14110f;
		text-shadow: 0 0 2px #fff;
		font-weight: 700;
	}
	.strokes .stroke.on {
		box-shadow: 0 0 0 2px var(--s-paper), 0 0 0 4px var(--s-accent);
	}
	.strokes .stroke:hover:not(:disabled) {
		background: var(--c);
		color: #14110f;
		transform: translateY(-1px);
	}
	.strokes span {
		font-family: var(--mono);
		font-size: 0.7rem;
		opacity: 0.7;
	}
	.tools .del {
		border-color: var(--s-accent);
		color: var(--s-accent);
	}
	.presets button {
		background: var(--s-accent);
		box-shadow: 2px 2px 0 var(--s-ink);
	}
	.preview canvas {
		touch-action: none;
		cursor: grab;
	}
	.preview canvas:active {
		cursor: grabbing;
	}
	.pv-tools {
		position: absolute;
		right: 0.4rem;
		bottom: 0.4rem;
		display: flex;
		gap: 0.25rem;
		line-height: 1;
	}
	.pv-tools button {
		font-family: var(--mono);
		font-size: 0.7rem;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		border: 2px solid #f1e9dc;
		background: rgba(20, 17, 15, 0.8);
		color: #f1e9dc;
		padding: 0.28rem 0.45rem;
		cursor: pointer;
	}
	.pv-tools button:hover,
	.pv-tools button[aria-pressed='true'] {
		background: #d7ff3d;
		color: #14110f;
		border-color: #d7ff3d;
	}
	.forms button {
		font-family: var(--mono);
		font-size: 0.74rem;
		text-transform: uppercase;
		letter-spacing: 0.06em;
	}
	.layers {
		display: grid;
		grid-template-columns: 6.5rem 1fr;
		align-items: center;
		gap: 0.5rem;
		font-family: var(--mono);
		font-size: 0.72rem;
		text-transform: uppercase;
		letter-spacing: 0.08em;
	}
	.layers input {
		accent-color: var(--s-accent);
	}
	legend .sub {
		text-transform: none;
		letter-spacing: 0;
		opacity: 0.6;
	}
	@keyframes fade {
		from {
			opacity: 0;
		}
	}
	@keyframes rise {
		from {
			transform: translateY(24px) rotate(-1deg);
			opacity: 0;
		}
	}
	@keyframes bob {
		50% {
			transform: translateY(-4px);
		}
	}
	@media (max-width: 760px) {
		.cols {
			grid-template-columns: 1fr;
		}
		.book {
			padding: 1rem;
			box-shadow: 6px 6px 0 var(--s-accent);
		}
		.preview {
			min-height: 120px;
		}
		.pad-col {
			max-width: 22rem;
			margin: 0 auto;
			width: 100%;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.scrim,
		.book,
		.hint {
			animation: none;
		}
	}
</style>
