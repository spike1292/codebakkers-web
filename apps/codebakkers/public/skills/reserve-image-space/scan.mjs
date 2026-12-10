#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/* global process, console, fetch, URL */
// List the images in a server-rendered page that reserve no space, which of them the image URL
// could size, and how many sit above each in-page anchor target. Read-only. No dependencies.
// Node 18 or newer.
//
//   node scan.mjs <url-or-file> [<url-or-file> ...]
//   --params <w>,<h>   query params that hold the size (repeatable; default w,h and width,height)
//   --anchor <id>      also count the images above this id (repeatable)
//   --json             everything, as JSON
//   --strict           exit 1 when any image reserves no space (a CI gate)
//
// An image reserves space when it has numeric width and height attributes, or an inline style
// with aspect-ratio, or with both width and height. Anchor targets are the ids that the page's
// own href="#id" links point to, plus each --anchor.
// Exit 2: bad arguments, a file that cannot be read, or a URL that does not answer 200 (the other
// inputs are still scanned and printed).

import { readFileSync } from "node:fs";

const fail = (msg) => {
  console.error(msg);
  process.exit(2);
};

const inputs = [];
const pairs = [];
const anchors = [];
let json = false;
let strict = false;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--json") json = true;
  else if (a === "--strict") strict = true;
  else if (a === "--params" || a === "--anchor") {
    const v = args[++i];
    if (!v || v.startsWith("--")) fail(`${a} needs a value`);
    if (a === "--anchor") anchors.push(v.replace(/^#/, ""));
    else {
      const p = v.split(",").map((s) => s.trim());
      if (p.length !== 2 || !p[0] || !p[1]) fail(`--params takes two names: --params w,h`);
      pairs.push(p);
    }
  } else if (a.startsWith("--")) fail(`unknown flag ${a}`);
  else inputs.push(a);
}
if (!inputs.length)
  fail("usage: node scan.mjs <url-or-file> [...] [--params w,h] [--anchor id] [--json] [--strict]");
if (!pairs.length) pairs.push(["w", "h"], ["width", "height"]);

async function read(input) {
  try {
    if (!/^https?:\/\//i.test(input))
      return { html: readFileSync(input, "utf8"), base: "file:///" };
    const res = await fetch(input, { redirect: "follow" });
    if (res.status !== 200) return { error: `HTTP ${res.status}` };
    return { html: await res.text(), base: res.url };
  } catch (e) {
    return { error: e.message };
  }
}

const decode = (s) =>
  s.replace(
    /&(amp|quot|#39|apos|lt|gt);/g,
    (_, e) => ({ amp: "&", quot: '"', "#39": "'", apos: "'", lt: "<", gt: ">" })[e],
  );

function attrs(raw) {
  const out = {};
  const re = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(raw))) {
    const k = m[1].toLowerCase();
    if (!(k in out)) out[k] = decode(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return out;
}

const positive = (v) => v !== undefined && /^\s*\d+(\.\d+)?\s*$/.test(v) && Number(v) > 0;

function reserves(a) {
  if (positive(a.width) && positive(a.height)) return true;
  const style = (a.style || "").toLowerCase();
  if (/(^|;)\s*aspect-ratio\s*:/.test(style)) return true;
  return /(^|;)\s*width\s*:/.test(style) && /(^|;)\s*height\s*:\s*(?!auto)/.test(style);
}

function sizeFromUrl(src, base) {
  let url;
  try {
    url = new URL(src, base);
  } catch {
    return null;
  }
  for (const [w, h] of pairs) {
    const wv = url.searchParams.get(w);
    const hv = url.searchParams.get(h);
    if (positive(wv ?? undefined) && positive(hv ?? undefined))
      return { width: Number(wv), height: Number(hv) };
  }
  return null;
}

function scan(html, base) {
  // Comments, scripts, styles and templates hold no rendered elements.
  const body = html.replace(
    /<!--[\s\S]*?-->|<(script|style|template|noscript)\b[\s\S]*?<\/\1\s*>/gi,
    "",
  );
  const tag =
    /<([a-zA-Z][\w:-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/g;
  const images = [];
  const ids = [];
  const linked = new Set();
  let m;
  while ((m = tag.exec(body))) {
    const name = m[1].toLowerCase();
    const a = attrs(m[2]);
    if (a.id) ids.push({ id: a.id, before: images.length });
    if (name === "a" && a.href && a.href.startsWith("#") && a.href.length > 1) {
      try {
        linked.add(decodeURIComponent(a.href.slice(1)));
      } catch {
        linked.add(a.href.slice(1));
      }
    }
    if (name !== "img") continue;
    const src = a.src || "";
    images.push({
      src,
      loading: (a.loading || "").toLowerCase() === "lazy" ? "lazy" : "eager",
      reserves: reserves(a),
      fromUrl: reserves(a) ? null : sizeFromUrl(src, base),
    });
  }
  const unsized = images.filter((i) => !i.reserves);
  const wanted = new Set([...linked, ...anchors]);
  const targets = [];
  for (const id of wanted) {
    const hit = ids.find((x) => x.id === id);
    if (!hit) {
      targets.push({ id, found: false });
      continue;
    }
    const above = images.slice(0, hit.before).filter((i) => !i.reserves);
    targets.push({
      id,
      found: true,
      unsizedAbove: above.length,
      fixableAbove: above.filter((i) => i.fromUrl).length,
    });
  }
  return { images: images.length, unsized, targets };
}

const results = [];
let unreadable = false;
for (const input of inputs) {
  const { html, base, error } = await read(input);
  if (error) {
    console.error(`${input}: ${error}`);
    unreadable = true;
  } else results.push({ input, ...scan(html, base) });
}

if (json) console.log(JSON.stringify(results, null, 2));
else {
  for (const r of results) {
    const p = results.length > 1 ? `${r.input}  ` : "";
    for (const i of r.unsized) {
      const fix = i.fromUrl ? `from URL ${i.fromUrl.width}x${i.fromUrl.height}` : "no size in URL";
      console.log(`${p}${i.loading.padEnd(5)}  unsized  ${fix.padEnd(22)}  ${i.src || "(no src)"}`);
    }
    for (const t of r.targets) {
      if (!t.found) console.log(`${p}#${t.id}  no element with this id`);
      else
        console.log(`${p}#${t.id}  ${t.unsizedAbove} unsized above (${t.fixableAbove} from URL)`);
    }
    console.log(
      `${p}${r.images} images, ${r.unsized.length} unsized, ${r.unsized.filter((i) => i.fromUrl).length} sizable from URL`,
    );
  }
}
if (unreadable) process.exit(2);
if (strict && results.some((r) => r.unsized.length)) process.exit(1);
