#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/* global process, console, fetch, URL, AbortSignal */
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
// An input that starts with http:// or https:// is fetched; anything else is a file path.
// An image reserves space when it has numeric width and height attributes, or an inline style
// with an aspect-ratio, or with both a width and a height that is not auto. Anchor targets are
// the ids that the page's own href="#id" links point to, plus each --anchor.
// Exit 2: bad arguments, a file that cannot be read, or a URL that does not answer 200 within
// 30 seconds (the other inputs are still scanned and printed).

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
    if (a === "--anchor") {
      const id = v.replace(/^#/, "");
      if (!id) fail("--anchor needs an id");
      anchors.push(id);
    } else {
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
    const res = await fetch(input, { redirect: "follow", signal: AbortSignal.timeout(30000) });
    if (res.status !== 200) return { error: `HTTP ${res.status}` };
    return { html: await res.text(), base: res.url };
  } catch (e) {
    const cause = e.cause?.code || e.cause?.message;
    return { error: cause ? `${e.message} (${cause})` : e.message };
  }
}

const named = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };
const decode = (s) =>
  s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|quot|apos|lt|gt));/gi, (all, dec, hex, name) => {
    if (name) return named[name.toLowerCase()];
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

// A small tokenizer: start tags with their attributes, end tags, and the text it skips. It knows
// comments, raw text elements and <template>, which is enough to find images and ids.
const RAW = new Set(["script", "style", "textarea", "title", "noscript", "xmp", "iframe"]);
const SPACE = /[\s/]/;
function* tags(html) {
  let i = 0;
  let inTemplate = 0;
  let inForeign = 0; // inside <svg> or <math>, where <title/> and <style/> close themselves
  const n = html.length;
  while (i < n) {
    const lt = html.indexOf("<", i);
    if (lt < 0) return;
    i = lt + 1;
    if (html.startsWith("!--", i)) {
      if (html.startsWith("!-->", i) || html.startsWith("!--->", i)) i = html.indexOf(">", i) + 1;
      else i = (html.indexOf("-->", i + 3) + 1 || n - 2) + 2;
      continue;
    }
    if (html[i] === "!" || html[i] === "?") {
      i = html.indexOf(">", i) + 1 || n;
      continue;
    }
    const end = html[i] === "/";
    if (end) i++;
    if (!/[a-zA-Z]/.test(html[i] || "")) continue;
    let j = i;
    while (j < n && !/[\s/>]/.test(html[j])) j++;
    const name = html.slice(i, j).toLowerCase();
    const attrs = {};
    // Attributes, as the HTML spec splits them: a name runs to whitespace, / > or =.
    while (j < n && html[j] !== ">") {
      if (SPACE.test(html[j])) {
        j++;
        continue;
      }
      let k = j + 1;
      while (k < n && !/[\s/>=]/.test(html[k])) k++;
      const key = html.slice(j, k).toLowerCase();
      while (k < n && /\s/.test(html[k])) k++;
      let value = "";
      if (html[k] === "=") {
        k++;
        while (k < n && /\s/.test(html[k])) k++;
        const q = html[k];
        if (q === '"' || q === "'") {
          const close = html.indexOf(q, k + 1);
          const stop = close < 0 ? n : close;
          value = html.slice(k + 1, stop);
          k = stop + 1;
        } else {
          const v = k;
          while (k < n && !/[\s>]/.test(html[k])) k++;
          value = html.slice(v, k);
        }
      }
      if (!(key in attrs)) attrs[key] = decode(value);
      j = k;
    }
    const selfClosing = html[j - 1] === "/";
    i = j + 1;
    if ((name === "svg" || name === "math") && !(selfClosing && !end))
      inForeign = Math.max(0, inForeign + (end ? -1 : 1));
    if (name === "template") inTemplate = Math.max(0, inTemplate + (end ? -1 : 1));
    if (end) continue;
    if (!inTemplate) yield { name, attrs };
    if (RAW.has(name) && !inForeign) {
      const close = new RegExp(`</${name}[\\s/>]`, "gi");
      close.lastIndex = i;
      const hit = close.exec(html);
      i = hit ? hit.index : n;
    }
  }
}

const positive = (v) => v !== undefined && /^\s*\d+(\.\d+)?\s*$/.test(v) && Number(v) > 0;

function reserves(a) {
  if (positive(a.width) && positive(a.height)) return true;
  const style = (a.style || "").toLowerCase();
  if (/(^|;)\s*aspect-ratio\s*:\s*(?!auto\s*(!important\s*)?(;|$))[^;\s]/.test(style)) return true;
  return (
    /(^|;)\s*width\s*:\s*[^;\s]/.test(style) && /(^|;)\s*height\s*:\s*(?!auto\b)[^;\s]/.test(style)
  );
}

function sizeFromUrl(src, base) {
  if (!src.trim() || src.trim().startsWith("#")) return null;
  let url;
  try {
    url = new URL(src, base);
  } catch {
    return null;
  }
  const whole = (v) => v !== null && /^\d+$/.test(v) && Number(v) > 0;
  for (const [w, h] of pairs) {
    const wv = url.searchParams.get(w);
    const hv = url.searchParams.get(h);
    if (whole(wv) && whole(hv)) return { width: Number(wv), height: Number(hv) };
  }
  return null;
}

function scan(html, base) {
  const images = [];
  const ids = new Map();
  const linked = new Set();
  for (const { name, attrs: a } of tags(html)) {
    if (a.id && !ids.has(a.id)) ids.set(a.id, images.length);
    if (name === "a" && a.href?.startsWith("#") && a.href.length > 1) linked.add(a.href.slice(1));
    if (name !== "img") continue;
    const src = a.src || "";
    const ok = reserves(a);
    images.push({
      src,
      loading: (a.loading || "").toLowerCase() === "lazy" ? "lazy" : "eager",
      reserves: ok,
      fromUrl: ok ? null : sizeFromUrl(src, base),
    });
  }
  // Like a browser: try the fragment as written, then percent-decoded.
  const find = (frag) => {
    if (ids.has(frag)) return frag;
    try {
      const d = decodeURIComponent(frag);
      return ids.has(d) ? d : null;
    } catch {
      return null;
    }
  };
  const unsized = images.filter((i) => !i.reserves);
  const targets = [];
  const seen = new Set();
  for (const frag of [...linked, ...anchors]) {
    const id = find(frag);
    if (seen.has(id ?? frag)) continue;
    seen.add(id ?? frag);
    if (id === null) {
      targets.push({ id: frag, found: false });
      continue;
    }
    const above = images.slice(0, ids.get(id)).filter((i) => !i.reserves);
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
for (const input of inputs) {
  const { html, base, error } = await read(input);
  if (error) console.error(`${input}: ${error}`);
  results.push(error ? { input, error } : { input, ...scan(html, base) });
}

if (json) console.log(JSON.stringify(results, null, 2));
else {
  for (const r of results) {
    if (r.error) continue;
    const p = inputs.length > 1 ? `${r.input}  ` : "";
    for (const i of r.unsized) {
      const fix = i.fromUrl ? `from URL ${i.fromUrl.width}x${i.fromUrl.height}` : "no size in URL";
      console.log(`${p}${i.loading.padEnd(5)}  unsized  ${fix.padEnd(22)}  ${i.src || "(no src)"}`);
    }
    for (const t of r.targets) {
      if (!t.found) console.log(`${p}#${t.id}  no element with this id`);
      else
        console.log(`${p}#${t.id}  ${t.unsizedAbove} unsized above (${t.fixableAbove} from URL)`);
    }
    const fixable = r.unsized.filter((i) => i.fromUrl).length;
    console.log(`${p}${r.images} images, ${r.unsized.length} unsized, ${fixable} sizable from URL`);
  }
}
// exitCode, not exit(): exit() can cut off output that is still going to a pipe.
if (results.some((r) => r.error)) process.exitCode = 2;
else if (strict && results.some((r) => r.unsized.length)) process.exitCode = 1;
