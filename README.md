# codebakkers-web

Monorepo for **codebakkers.com** — personal site, blog and company page. **henkbakker.net**
redirects to it via `apps/henkbakker/public/_redirects`. Astro · Bun workspaces · Turborepo · Cloudflare Workers.

## Structure

```
apps/
  henkbakker/    → henkbakker.net — only a `public/_redirects` file, 301 to codebakkers.com
  codebakkers/   → codebakkers.com — personal site + THE BLOG + company:
                    /, /blog, /blog/<slug>, /cv, /faith, /company, /search, /rss.xml, /privacy, 404
packages/
  ui/            → @codebakkers/ui — brand tokens, global CSS, fonts, components
                    (Header, Footer, ThemeToggle, BaseHead, Analytics, JsonLd, Prose, …)
```

## Features

- Unified Pine-green brand; **Fraunces + Inter + JetBrains Mono** self-hosted (no external font calls).
  `packages/ui/src/components/Fonts.astro` declares the **latin subset of the wght axis only**
  (3 files, ~122 KB) and preloads the two render-critical faces — importing the Fontsource
  packages wholesale would ship 16 @font-face rules across every subset.
- **Light/dark toggle** defaulting to OS, no flash of wrong theme
- Blog: **Shiki** dual-theme code blocks + copy buttons, reading time, TOC on deep-dives,
  related posts, **Pagefind** static search, RSS
- **Build-time image optimization** — `astro:assets` `<Picture>` (AVIF + WebP + JPEG fallback,
  responsive `widths`/`sizes`). Source images live in `apps/*/src/assets/`, **not** `public/`:
  files in `public/` are copied verbatim and never optimized.
- **Cloudflare Web Analytics** (cookieless, beacon token via `PUBLIC_CF_BEACON_TOKEN`)
- SEO: JSON-LD (BlogPosting / Person / Organization / Breadcrumb), sitemap, OG image
- WCAG AA: skip links, landmarks, `aria-current`, reduced-motion, focus styles
- Content types: weekly `field-report`, monthly `deep-dive`

## Requirements

- Node 22.19+ · Bun 1.5 (`bun --version`)

## Develop

```bash
bun install
bun dev:codebakkers   # http://localhost:4321
```

> Search only works after a full build (Pagefind indexes `dist/`).

## Build / quality

```bash
bun run build       # also runs `pagefind --site dist`
bun run check:astro # astro check (.astro files); also writes .astro/types.d.ts
bun check           # bun type check (.ts files); run check:astro first on a fresh clone
bun lint            # bun linter, reads eslint.config.js
bun fmt             # bun formatter, reads .prettierrc.json; `bun fmt --check` only checks
```

## Deploy — `cf` + GitHub Actions

`.github/workflows/deploy.yml` builds the apps and deploys them as Cloudflare Workers static assets:
`cf deploy` on push to `main`, `cf previews deploy` on PRs. Each app has a `cloudflare.config.ts`.
Add these GitHub repo secrets:

- `CLOUDFLARE_API_TOKEN` (Workers Scripts: Edit, Workers Routes: Edit)
- `CLOUDFLARE_ACCOUNT_ID`

`.github/workflows/ci.yml` runs build + type-check + lint + format on every PR, plus best-effort
a11y (pa11y-ci), link-check and `bun audit` jobs.

> **Step-by-step setup runbook: [`docs/cloudflare-setup.md`](docs/cloudflare-setup.md)**

## DNS & redirects (Hostinger → Cloudflare)

1. Add codebakkers.com, henkbakker.net and henkbakker.dev to Cloudflare; switch nameservers at
   Hostinger (.com, .net) and TransIP (.dev).
2. codebakkers.com and henkbakker.net reach the Workers through
   [Worker routes](docs/cloudflare-setup.md#9-worker-routes). henkbakker.dev still runs on Pages.
3. No dashboard redirect rules needed. Old `/posts/*` and `/about` paths are handled by `apps/codebakkers/public/_redirects`.

## The weekly post (Phase 2 — not built yet)

Each Monday a job drafts from that week's Essent commits + memory vault + Jira (local CLI),
runs a governance filter, and produces: a **PR** adding `apps/codebakkers/src/content/posts/<slug>.md`
(personal voice; you review + merge), plus `weekly/<date>/codecask.md` and `weekly/<date>/linkedin.md`
(company voice; you paste). Monthly, a longer deep-dive. `PLAN.md` and `weekly/` are gitignored.

## Adding a post

```markdown
---
title: "Post title"
description: "One-line summary for listings + RSS."
pubDate: 2026-07-13
type: field-report # or: deep-dive
tags: ["angular", "edge"]
draft: false
---

Body in Markdown.
```

Files can be `.md` or `.mdx`. Use `.mdx` when you want to embed components:

```mdx
import Callout from "../../components/Callout.astro";

<Callout type="tip">Interactive bits go here.</Callout>
```

## Licensing

- **Code** — MIT (`LICENSE`)
- **Content** (posts + page copy) — CC BY-NC 4.0 (`LICENSE-CONTENT.md`)

## Before first deploy

- Portrait lives at `apps/codebakkers/src/assets/henk.jpeg` (optimized at build). Replace the file to change it — no code changes.
- Replace the LinkedIn URL in `apps/codebakkers/src/consts.ts`.
- Add the two Cloudflare secrets in GitHub.
- Add the analytics secret `CF_BEACON_TOKEN_CODEBAKKERS` (see `docs/cloudflare-setup.md` §7).
