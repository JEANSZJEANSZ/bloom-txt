# CLAUDE.md — Bloom.txt

Guidance for Claude Code working in this repo. Read before editing.

## What this is

Bloom.txt: static Svelte 5 site. User builds an ASCII wildflower bouquet, writes a letter, sends a gift link. Recipient opens a 4-chapter reveal film (seal → bloom → letter → keep).

- The gift lives in the URL hash (`#/gift/<lz-string token>`). No server needed for the long link.
- Optional short links use a Cloudflare Worker + D1 (`worker/index.ts`, `migrations/`). Short links are created only when the user presses **Copy** on the Send tab.
- Full feature tour: `README.md`. Read it before large feature work.

## Commands

```bash
npm install
npm run dev        # Vite dev server
npm run build      # outputs dist/
npm run preview    # serve dist/
npm test           # vitest run (src/**/*.test.ts, node env)
npm run check      # svelte-check + tsc -p tsconfig.node.json
```

Run `npm test` and `npm run check` before calling a change done.

## Layout

- `src/App.svelte` — route switch: builder / gift reveal / expired / loading. Sets `document.body.dataset.scene`.
- `src/main.ts` — mount.
- `src/components/` — Svelte pages and panels (`BuilderPage`, `RevealPage`, `GiftPlayer`, `LetterEditor`, `Sketchbook`, `DressPanel`, …).
- `src/lib/` — pure logic and rendering helpers. Most logic lives here with a sibling `*.test.ts`.
  - Share/route: `share.ts`, `shortlink.ts`, `gift.test.ts`, `share.test.ts`.
  - Render: `render.ts` (3D), `renderRetro.ts` (retro sprite style), `bouquet3d.ts`, `flora3d.ts`, `dress3d.ts`, `scene.ts`, `draw.ts`.
  - Content: `flowers.ts`, `flowerColors.ts`, `customFlower.ts`, `wrapTile.ts`, `critters.ts`, `occasions.ts`, `music.ts`, `legacyToken.json`.
  - Motion/FX: `motion.ts`, `giftFx.ts`, `fx.ts`, `sparkles.ts`, `glyphField.ts`, `flicker.test.ts`.
  - State: `history.ts`, `forgetSketch.ts`, `defaults.ts`, `types.ts`.
- `src/app.css` — global styles and theme tokens.
- `worker/index.ts` — Worker: `/api/share`, `/api/g/<id>`, `/g/<id>` (serves app with token in meta tag), daily cron sweep. Imports shared code from `src/lib/shortlink.ts`.
- `migrations/` — D1 schema. Add new migrations as new numbered files. Never edit an applied migration.
- `scripts/` — Playwright and screenshot tools (`*.mjs`), and `render-music.py` (synthesises `public/music/*.mp3` with numpy + ffmpeg).
- `public/` — static assets served as-is (favicon, music loops).
- `wrangler.jsonc` — Worker config: static assets from `./dist`, D1 binding `DB`, legacy KV binding `LINKS`, cron `17 3 * * *`.

The git repo root is `source/`, not the parent folder `bloom-txt/`. The parent folder holds a built copy (`index.html`, `assets/`, `music/`, `favicon.svg`). Do not hand-edit those. Rebuild from source instead.

## Conventions

- Svelte 5 runes (`$state`, `$derived`, `$effect`). Keep new components in the same style as neighbours.
- TypeScript strict. `checkJs` is on for `src/**`.
- Tabs for indentation in `.svelte` and `.ts` files, matching existing code.
- Keep rendering and share-link logic pure and testable under `src/lib/`. Put DOM and Svelte code in `components/`.
- New behaviour that changes the gift format must stay backward compatible. Old links must still open. Follow the pattern in `gift.test.ts`, `legacyToken.json`, and the compact optional-field approach used for decorations and bows.
- Respect `prefers-reduced-motion`. Every new animation needs a still or calm path.
- Letter and flower caps live in `src/lib/types.ts` (`MAX_FLOWERS = 16`, note 72 chars, message 600 chars). Change them there only.

## Constraints

- No backend beyond the optional short-link Worker. Do not add accounts, stored user data, or third-party streaming. Music is self-hosted original audio.
- Gift content never leaves the browser except through the explicit Copy action (short link). Do not add analytics or background uploads.
- Rate limits and quotas in `shortlink.ts` (`NEW_PER_IP_DAY` 20, `NEW_GLOBAL_DAY` 3000, `UPDATES_PER_IP_DAY` 300, ~30 req/min per IP, 64 KB token) are product decisions. Change them only when asked.
- Short link lifetime: 7 days until first real open, then 1 year. Bot user agents (`BOT_UA`) do not count as opens.

## Deploy

Cloudflare Pages or Workers with assets. Build: `npm run build`. Output: `dist`. For short links: `npx wrangler d1 migrations apply bloom-links --remote`, then `npm run build && npx wrangler deploy`. `wrangler.jsonc` already holds the D1 id.

## Working notes

- Work in `source/`. Commit only when asked.
- Known untracked or noisy paths: `node_modules/`, `dist/`, `.wrangler/` (all gitignored).
- Keep the Bloom.txt voice in user-facing copy: short, warm, handmade. Avoid hype.
