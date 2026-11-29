/**
 * A looping YouTube clip through the official IFrame Player API on the
 * privacy-enhanced youtube-nocookie.com host. The API script is only loaded
 * for gifts that carry a YouTube song. The player stays visible in the page
 * (see YtDeck.svelte); this module only drives it.
 */
import type { SongHandle } from './music';

type YTPlayer = {
	playVideo(): void;
	pauseVideo(): void;
	seekTo(s: number, allow: boolean): void;
	mute(): void;
	unMute(): void;
	setVolume(v: number): void;
	getCurrentTime(): number;
	getPlayerState(): number;
	getVideoData?: () => { title?: string };
	destroy(): void;
};
type YTNamespace = {
	Player: new (el: HTMLElement, o: Record<string, unknown>) => YTPlayer;
	PlayerState: { ENDED: number; PLAYING: number; PAUSED: number; BUFFERING: number; CUED: number };
};

let apiP: Promise<YTNamespace> | null = null;

/** Load https://www.youtube.com/iframe_api once. */
export function loadYouTubeApi(timeoutMs = 12000): Promise<YTNamespace> {
	if (apiP) return apiP;
	apiP = new Promise<YTNamespace>((resolve, reject) => {
		const w = window as unknown as { YT?: YTNamespace & { loaded?: number }; onYouTubeIframeAPIReady?: () => void };
		if (w.YT?.Player) return resolve(w.YT);
		const prev = w.onYouTubeIframeAPIReady;
		const t = setTimeout(() => reject(new Error('YouTube API timeout')), timeoutMs);
		w.onYouTubeIframeAPIReady = () => {
			clearTimeout(t);
			prev?.();
			if (w.YT) resolve(w.YT);
		};
		const s = document.createElement('script');
		s.src = 'https://www.youtube.com/iframe_api';
		s.async = true;
		s.onerror = () => {
			clearTimeout(t);
			reject(new Error('YouTube API blocked'));
		};
		document.head.appendChild(s);
	});
	apiP.catch(() => (apiP = null));
	return apiP;
}

export type YtClipHandle = SongHandle & {
	/** Call inside the seal tap so iOS lets it play with sound. */
	play(): void;
	/** Resolves when the player can take play() (or false on error). */
	loaded: Promise<boolean>;
	/** 0–100. */
	setVolume(v: number): void;
	playing(): boolean;
	title(): string;
	onerror?: (code: number) => void;
	onstate?: (playing: boolean) => void;
};

/** Embedding refused / video gone: these codes mean "use the fallback song". */
export const YT_FATAL = new Set([2, 5, 100, 101, 150, 153]);

export function mountYouTubeClip(el: HTMLElement, id: string, start: number, end: number): YtClipHandle {
	let player: YTPlayer | null = null;
	let YT: YTNamespace | null = null;
	let muted = false;
	let wantPlay = false;
	let isPlaying = false;
	let stopped = false;
	let vol = 80;
	let timer = 0;
	let resolveReady!: (ok: boolean) => void;
	let resolveLoaded!: (ok: boolean) => void;
	const ready = new Promise<boolean>((r) => (resolveReady = r));
	const loaded = new Promise<boolean>((r) => (resolveLoaded = r));
	const h: YtClipHandle = {
		ready,
		loaded,
		play() {
			wantPlay = true;
			if (player) {
				try {
					if (muted) player.mute();
					else player.unMute();
					player.playVideo();
				} catch {
					/* not ready */
				}
			}
		},
		setMuted(m) {
			muted = m;
			if (!player) return;
			if (m) player.mute();
			else {
				player.unMute();
				player.setVolume(vol);
				if (wantPlay && !isPlaying) player.playVideo();
			}
		},
		setVolume(v) {
			vol = Math.max(0, Math.min(100, Math.round(v)));
			player?.setVolume(vol);
		},
		stop() {
			stopped = true;
			clearInterval(timer);
			try {
				player?.pauseVideo();
			} catch {
				/* gone */
			}
		},
		playing: () => isPlaying,
		title: () => player?.getVideoData?.()?.title ?? '',
		levels(out) {
			// No audio access across origins: a gentle beat-ish meter while playing.
			if (!isPlaying || muted) {
				out.fill(0);
				return;
			}
			const t = performance.now() / 1000;
			for (let i = 0; i < out.length; i++) {
				const a = Math.sin(t * (2.1 + i * 0.37) + i * 1.3) * 0.5 + 0.5;
				const b = Math.sin(t * 5.3 + i * 0.7) * 0.5 + 0.5;
				out[i] = 0.18 + 0.55 * a * (0.6 + 0.4 * b) * (1 - i / (out.length * 1.6));
			}
		},
		position() {
			try {
				return Math.max(0, (player?.getCurrentTime() ?? start) - start);
			} catch {
				return 0;
			}
		},
	};
	const loop = () => {
		if (!player || stopped) return;
		try {
			player.seekTo(start, true);
			player.playVideo();
		} catch {
			/* ignore */
		}
	};
	loadYouTubeApi()
		.then((api) => {
			if (stopped) return;
			YT = api;
			const target = document.createElement('div');
			el.replaceChildren(target);
			player = new api.Player(target, {
				host: 'https://www.youtube-nocookie.com',
				videoId: id,
				width: '100%',
				height: '100%',
				playerVars: { start, end, playsinline: 1, controls: 1, rel: 0, modestbranding: 1, fs: 0, iv_load_policy: 3, disablekb: 1, origin: location.origin },
				events: {
					onReady: () => {
						player?.setVolume(vol);
						if (muted) player?.mute();
						resolveLoaded(true);
						if (wantPlay) h.play();
					},
					onStateChange: (e: { data: number }) => {
						if (!YT) return;
						const was = isPlaying;
						isPlaying = e.data === YT.PlayerState.PLAYING;
						if (isPlaying) resolveReady(true);
						if (e.data === YT.PlayerState.ENDED && wantPlay) loop();
						if (was !== isPlaying) h.onstate?.(isPlaying);
					},
					onError: (e: { data: number }) => {
						h.onerror?.(e.data);
						if (YT_FATAL.has(e.data)) {
							resolveLoaded(false);
							resolveReady(false);
						}
					},
				},
			});
			// Belt and braces: `end` is honoured by the player, but loop on time too.
			timer = window.setInterval(() => {
				if (!player || !isPlaying) return;
				try {
					if (player.getCurrentTime() >= end - 0.15) loop();
				} catch {
					/* ignore */
				}
			}, 250);
		})
		.catch(() => {
			resolveLoaded(false);
			resolveReady(false);
			h.onerror?.(-1);
		});
	return h;
}
