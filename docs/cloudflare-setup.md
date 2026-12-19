# Cloudflare setup

One-time setup to get **codebakkers.com** live on Cloudflare Pages (with **henkbakker.net** redirecting to it),
deployed from GitHub Actions via Wrangler (direct upload).

Order matters: create the Pages projects **before** the first CI deploy — in CI Wrangler can't
prompt to create a missing project, it just fails.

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

## 3. Create the two Pages projects

Install/authenticate Wrangler locally (it's already a devDependency):

```bash
bunx wrangler login
```

Create both projects — names must match the `--project-name` values in `.github/workflows/deploy.yml`:

```bash
bunx wrangler pages project create codebakkers --production-branch main
bunx wrangler pages project create henkbakker  --production-branch main  # redirect-only
```

Each gets a `*.pages.dev` URL you can test against before DNS is live.

## 4. GitHub secrets

The deploy workflow needs two secrets. Until they're set, CI builds but **skips** deploying
(it logs a notice rather than failing).

**Account ID** — Cloudflare dashboard → any zone → right-hand sidebar → **Account ID**, or:

```bash
bunx wrangler whoami
```

**API token** — dashboard → **My Profile → API Tokens → Create Token → Create Custom Token**:

| Field      | Value                                 |
| ---------- | ------------------------------------- |
| Permission | **Account · Cloudflare Pages · Edit** |
| Account    | your account                          |
| TTL        | leave default                         |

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

## 5. Attach the custom domains

Per project: Cloudflare dashboard → **Workers & Pages** → select project → **Custom domains** → **Set up a domain**.

| Project       | Domains                                                                        |
| ------------- | ------------------------------------------------------------------------------ |
| `codebakkers` | `codebakkers.com`, `www.codebakkers.com`                                       |
| `henkbakker`  | `henkbakker.net`, `www.henkbakker.net`, `henkbakker.dev`, `www.henkbakker.dev` |

Because the zones live in the same account, Cloudflare creates the DNS records itself. HTTPS certs
issue automatically (a few minutes).

## 6. Redirects

`henkbakker.net`, `henkbakker.dev` and the old GitHub Pages site should point at `codebakkers.com`.

**henkbakker.net** and **henkbakker.dev** — nothing to configure. CI deploys `apps/henkbakker/_redirects`
(`/* → https://codebakkers.com/:splat`) to the `henkbakker` Pages project, which holds the
`henkbakker.net` and `henkbakker.dev` custom domains (+ `www`) from step 5.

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

## Verify

- [ ] Both zones **Active** in Cloudflare
- [ ] `bunx wrangler pages project list` shows `codebakkers` + `henkbakker`
- [ ] Actions → **Deploy** green, no "skipping deploy" notice
- [ ] https://codebakkers.com serves over HTTPS
- [ ] `curl -I https://henkbakker.net/blog/` → `301` to https://codebakkers.com/blog/
- [ ] `https://codebakkers.com/search` returns results (Pagefind index ships with the build)
- [ ] `curl -s https://codebakkers.com | grep cloudflareinsights` → beacon present (analytics wired)

## Action versions

CI pins `oven-sh/setup-bun` to Bun 1.5.0 and `cloudflare/wrangler-action@v4` — the majors that target
Node 24. Older majors still work but emit a Node 20 deprecation warning on every run.

**Note:** `wrangler-action@v4` installs **Wrangler v4** by default (independent of the `wrangler`
devDependency used locally). Pin `wranglerVersion` in the workflow if you ever need v3.

## Troubleshooting

| Symptom                              | Cause / fix                                                                              |
| ------------------------------------ | ---------------------------------------------------------------------------------------- |
| `Project not found` in CI            | Step 3 wasn't run, or the name doesn't match `--project-name` in deploy.yml              |
| CI says "skipping deploy"            | `CLOUDFLARE_API_TOKEN` secret missing (step 4)                                           |
| `Authentication error [code: 10000]` | Token lacks **Cloudflare Pages · Edit**, or wrong account ID                             |
| Custom domain stuck "Initializing"   | Zone nameservers not active yet — finish step 2 and wait                                 |
| Old blog URLs 404                    | `_redirects` only applies to the deployed `codebakkers` project; confirm it's in `dist/` |
| No analytics data                    | Beacon secret missing/misnamed, or the site isn't added under Web Analytics (step 7)     |

## Sources

- [Cloudflare Pages — Direct Upload with CI](https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/)
- [Cloudflare Pages — Custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/)
- [Onboard a domain to Cloudflare](https://developers.cloudflare.com/fundamentals/manage-domains/add-site/)
- [Search for Agents](https://developers.cloudflare.com/ai-search/how-to/search-for-agents/)
- [AI Search limits and pricing](https://developers.cloudflare.com/ai-search/platform/limits-pricing/)
- [cloudflare/wrangler-action](https://github.com/cloudflare/wrangler-action)
