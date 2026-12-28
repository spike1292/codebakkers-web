# Cloudflare setup

One-time setup to get **codebakkers.com** live on Cloudflare Workers static assets (with **henkbakker.net** redirecting to it),
deployed from GitHub Actions with the Cloudflare CLI `cf`.

> `codebakkers.com`, `henkbakker.net` and `henkbakker.dev` reach the Workers through [routes](#9-worker-routes).

---

## 1. Cloudflare account + zones

Add both domains as zones (needed because we deploy to **apex** domains, not subdomains).

1. Cloudflare dashboard → **Add a site** → `codebakkers.com` → choose the **Free** plan.
2. Repeat for `henkbakker.net`.
3. Cloudflare shows you **two nameservers** per zone (usually the same pair for both).

Keep the tab open — you need those nameservers in step 2.

## 2. Point DNS at Cloudflare (Hostinger)

Registration stays at Hostinger; only DNS moves.

1. [hpanel.hostinger.com](https://hpanel.hostinger.com/domains) → **Domains** → `codebakkers.com`
2. **DNS / Nameservers** → _Change nameservers_ → **Use custom nameservers**
3. Paste the two Cloudflare nameservers → save.
4. Repeat for `henkbakker.net`.

Propagation is usually minutes, but can take up to 24h. Cloudflare emails you when each zone is active.

> **henkbakker.dev** is registered at TransIP. Add it as a zone too, then in TransIP → **Domein &
> Hosting** → `henkbakker.dev` → **Nameservers**, replace the `nsone.net` servers with the two
> Cloudflare nameservers. Registration stays at TransIP; only DNS moves.

## 3. The two Workers

Each app has a `cloudflare.config.ts` with the Worker name (`codebakkers`, `henkbakker`). There is
nothing to create by hand: the first deploy creates the Worker.

| Event          | Command (run in `apps/<app>`) | Result                                      |
| -------------- | ----------------------------- | ------------------------------------------- |
| Push to `main` | `cf deploy ./<dir>`           | Production, `<app>.<subdomain>.workers.dev` |
| Pull request   | `cf previews deploy ./<dir>`  | Preview named after the branch              |

The URLs are in the job summary of the **Deploy** workflow.

## 4. GitHub secrets

The deploy workflow needs two secrets. Until they're set, CI builds but **skips** deploying
(it logs a notice rather than failing).

**Account ID** — Cloudflare dashboard → any zone → right-hand sidebar → **Account ID**, or:

```bash
bunx cf auth whoami
```

**API token** — dashboard → **My Profile → API Tokens → Create Token → Create Custom Token**:

| Field          | Value                                                    |
| -------------- | -------------------------------------------------------- |
| Permission     | **Account · Workers Scripts · Edit**                     |
| Permission     | **Zone · Workers Routes · Edit**                         |
| Account        | your account                                             |
| Zone Resources | `codebakkers.com`, `henkbakker.net` and `henkbakker.dev` |
| TTL            | leave default                                            |

Then add both to the repo — GitHub → **Settings → Secrets and variables → Actions → New repository secret**:

| Secret name             | Value              |
| ----------------------- | ------------------ |
| `CLOUDFLARE_API_TOKEN`  | the token you made |
| `CLOUDFLARE_ACCOUNT_ID` | your account ID    |

Or from the CLI:

```bash
gh secret set CLOUDFLARE_API_TOKEN
gh secret set CLOUDFLARE_ACCOUNT_ID
```

Push to `main` — the site should deploy. Check **Actions → Deploy**.

## 5. Hostnames

| Hostnames                                | Served by            |
| ---------------------------------------- | -------------------- |
| `codebakkers.com`, `www.codebakkers.com` | `codebakkers` Worker |
| `henkbakker.net`, `www.henkbakker.net`   | `henkbakker` Worker  |
| `henkbakker.dev`, `www.henkbakker.dev`   | `henkbakker` Worker  |

The Worker routes are in each `cloudflare.config.ts`. A deploy from `main` applies them to
production.

## 6. Redirects

`henkbakker.net`, `henkbakker.dev` and the old GitHub Pages site should point at `codebakkers.com`.

**henkbakker.net** and **henkbakker.dev** — nothing to configure. CI deploys `apps/henkbakker/public/_redirects`
(`/* → https://codebakkers.com/:splat`) to the `henkbakker` Worker, which gets the
`henkbakker.net` and `henkbakker.dev` routes (+ `www`).

**spike1292.github.io** — repo archived and GitHub Pages disabled (2026-10). Not Cloudflare's concern.

> In-app redirects (old `/posts/*`, `/about`) ship via `apps/codebakkers/public/_redirects` — nothing to configure.

## 7. Web analytics

Cloudflare Web Analytics — cookieless, no consent banner needed. The beacon token is injected at build time by CI.

### Get the token

1. Dashboard → **Analytics & Logs → Web Analytics → Add a site**.
2. Add `codebakkers.com`. When it shows the JS snippet, copy just the **token** — the value of
   `data-cf-beacon={"token": "…"}`. You don't need the snippet itself; the site already renders it.

> Adding the site under Web Analytics is enough — no DNS or page changes required.

### Add it as a GitHub secret

| Secret name                   | Token for       |
| ----------------------------- | --------------- |
| `CF_BEACON_TOKEN_CODEBAKKERS` | codebakkers.com |

```bash
gh secret set CF_BEACON_TOKEN_CODEBAKKERS
```

`.github/workflows/deploy.yml` maps it to `PUBLIC_CF_BEACON_TOKEN` for the build.

### How it behaves

- Token set → a single deferred `beacon.min.js` is emitted, with `spa: true` so client-side
  navigations (Astro prefetch) are counted too.
- Token unset → **nothing is rendered**. That's the default for local dev, PR previews and forks,
  so no beacon fires and nothing is collected.
- To test locally, copy `apps/<app>/.env.example` to `.env` and fill in the token.

Data shows up under **Web Analytics** within a few minutes of the first real page view.

---

## 8. Search for Agents

[Search for Agents](https://developers.cloudflare.com/ai-search/how-to/search-for-agents/) is in
beta on all plans. It indexes site content and serves search results in Markdown at
`GET /.well-known/search?q=...`. Cloudflare adds `agent:instructions`, `agent:endpoint`,
`agent:method` and `agent:documentation` meta tags to the `<head>` of HTML responses.

### Turn it on

1. In the Cloudflare dashboard, select **codebakkers.com** and open **Overview**.
2. Under **Quick Actions**, turn on **Search for Agents**.
3. Review the default settings and pricing notice, then confirm.
4. Wait for AI Search to crawl and index the site before testing.

This creates an AI Search instance named `search-for-agents-<ZONE_ID>` in the `default` namespace.
It uses `https://codebakkers.com` as its source and Discover as its crawl mode.

[Markdown for Agents](https://developers.cloudflare.com/fundamentals/reference/markdown-for-agents/)
is optional. It converts individual pages to Markdown on request and is available on Pro,
Business and Enterprise plans and to SSL for SaaS customers.

### Free-plan limits

[AI Search billing](https://developers.cloudflare.com/ai-search/platform/limits-pricing/) began on
2026-12-01. Workers Free allows up to 500 pages crawled per day and includes 1,000 semantic queries
and 1,000 full-text queries per month.

### Test

Check for Markdown results with source references:

```bash
curl --fail --silent --show-error --get 'https://codebakkers.com/.well-known/search' \
  --data-urlencode 'q=Kubernetes migration'
```

Check for the four discovery tags by name:

```bash
curl --fail --silent --show-error --header 'Accept: text/html' 'https://codebakkers.com/' |
  grep -oE 'name="agent:(instructions|endpoint|method|documentation)"'
```

## 9. Worker routes

`codebakkers.com`, `henkbakker.net` and `henkbakker.dev` (each with `www`) moved from Pages to the
Workers with routes on 2026-12-28, with no downtime. The routes are `triggers` in each
`cloudflare.config.ts`.

A route needs a proxied DNS record. Each hostname has `AAAA 100::`, proxied: a dummy address, because
the Worker answers before Cloudflare contacts it. Keep these records. The hostnames are no longer
custom domains of the Pages projects.

**Check**

```bash
curl -I https://henkbakker.net/blog/            # 301 to https://codebakkers.com/blog/
curl -I https://henkbakker.dev/blog/            # 301 to https://codebakkers.com/blog/
curl -I https://codebakkers.com/                # 200
curl -I https://codebakkers.com/about           # 301 to /cv
curl -I https://codebakkers.com/does-not-exist  # 404
```

Also check `/.well-known/search?q=test` (step 8) and Web Analytics (step 7).

**Roll back**

Revert the bad commit on `main`; the deploy puts the old version live. Keep the `triggers` and do not
delete a route: nothing answers behind `100::`.

To go back to Pages while its projects exist: replace the `AAAA` record with a proxied `CNAME` to
`<project>.pages.dev` (the route still answers), add the hostname to the Pages project as a custom
domain, and wait until it is active. Only then delete the route in the dashboard and in
`cloudflare.config.ts`.

**Custom Domains (optional, later)**

A Custom Domain replaces the route and the DNS record. There can be a short gap while Cloudflare makes
the certificate. For each hostname: delete its `AAAA` record, add it as a Custom Domain on the Worker,
then delete the route. Record it as
`domains: [...]` in `cloudflare.config.ts`.

## Verify

- [ ] Both zones **Active** in Cloudflare
- [ ] Actions → **Deploy** green, no "skipping deploy" notice
- [ ] https://codebakkers.com serves over HTTPS
- [ ] `curl -I https://henkbakker.net/blog/` → `301` to https://codebakkers.com/blog/
- [ ] `https://codebakkers.com/search` returns results (Pagefind index ships with the build)
- [ ] `curl -s https://codebakkers.com | grep cloudflareinsights` → beacon present (analytics wired)

## Differences from Pages

- Slash redirects (`/blog` → `/blog/`) use status `307`. Pages used `308`.
- `workers.dev` URLs send `X-Robots-Tag: noindex` (`apps/codebakkers/public/_headers`).
- Redirect responses from `henkbakker` do not send the Pages default headers.
- HTML is served as `text/html` without `charset`; the pages declare it in `<meta>`.
- A 404 sends `cache-control: public, max-age=0, must-revalidate`. Pages sent `no-store`.
- Pages adds its own Web Analytics beacon to each page. Workers does not. The beacon from
  `CF_BEACON_TOKEN_CODEBAKKERS` stays.

## Tool versions

CI pins `oven-sh/setup-bun` to Bun 1.5.0. `cf` comes from the lockfile and needs Node 22.19 or later.

## Troubleshooting

| Symptom                              | Cause / fix                                                                             |
| ------------------------------------ | --------------------------------------------------------------------------------------- |
| CI says "skipping deploy"            | `CLOUDFLARE_API_TOKEN` secret missing (step 4)                                          |
| `Authentication error [code: 10000]` | Token lacks a permission from step 4, or wrong account ID                               |
| Custom domain stuck "Initializing"   | Zone nameservers not active yet — finish step 2 and wait                                |
| Old blog URLs 404                    | `_redirects` only applies to the deployed `codebakkers` Worker; confirm it's in `dist/` |
| No analytics data                    | Beacon secret missing/misnamed, or the site isn't added under Web Analytics (step 7)    |

## Sources

- [Migrate from Pages to Workers](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/)
- [Cloudflare CLI in CI](https://developers.cloudflare.com/cf/ci/)
- [Workers Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
- [Onboard a domain to Cloudflare](https://developers.cloudflare.com/fundamentals/manage-domains/add-site/)
- [Search for Agents](https://developers.cloudflare.com/ai-search/how-to/search-for-agents/)
- [AI Search limits and pricing](https://developers.cloudflare.com/ai-search/platform/limits-pricing/)
