#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/* global process, console, Buffer */
// Show which built files hold code from the given npm packages, and how many bytes.
// Reads the source maps next to the built files. No dependencies. Node 18 or newer.
//
//   node footprint.mjs <dist> <pkg> [<pkg> ...]   one line per file that holds a package
//   --entry <file>                                an entry file, relative to <dist> (repeatable)
//   --json                                        everything, as JSON
//   --absent                                      exit 1 if any package is found (a CI gate)
//
// Build with source maps first (Angular: `ng build --source-map`). Entries are the scripts that
// the HTML files load, every `server.mjs`, and each --entry. A file an entry reaches through
// static imports is "eager", one only an import() reaches is "lazy", one nothing reaches is
// "orphan". Files without a map are listed on stderr: they are not measured.
// Exit 2: bad arguments, no <dist>, no source maps, a map the script cannot read, or --absent with
// a file that has no map (Angular's generated manifests and assets-chunks/ excepted).

import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, dirname, relative, resolve, basename } from "node:path";

const fail = (msg) => {
  console.error(msg);
  process.exit(2);
};
const args = process.argv.slice(2);
const known = new Set(["--json", "--absent"]);
const flags = new Set();
const entryArgs = [];
const rest = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--entry") entryArgs.push(args[++i] ?? fail("--entry needs a file"));
  else if (!args[i].startsWith("--")) rest.push(args[i]);
  else if (known.has(args[i])) flags.add(args[i]);
  else fail(`unknown flag ${args[i]}`);
}
const [dist, ...pkgs] = rest;
if (!dist || pkgs.length === 0) {
  fail("usage: node footprint.mjs <dist> <pkg> [<pkg> ...] [--entry <file>] [--json] [--absent]");
}
if (!existsSync(dist) || !statSync(dist).isDirectory())
  fail(`${dist} is not a folder: build first`);
const root = resolve(dist);

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
const all = walk(root);
const files = all.filter((f) => /\.(m?js|cjs)$/.test(f));
const fileSet = new Set(files);

// Which package a source path belongs to: the part after the last node_modules/.
const pkgOf = (source) => {
  const m = source?.match(/node_modules\/((?:@[^/]+\/)?[^/]+)\/(?!.*node_modules\/)/);
  return m && pkgs.includes(m[1]) ? m[1] : null;
};

// Base64 VLQ, as in the source map spec. Returns the numbers in one segment.
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const vlq = (seg) => {
  const out = [];
  let value = 0;
  let shift = 0;
  for (const ch of seg) {
    const digit = B64.indexOf(ch);
    value += (digit & 31) * 2 ** shift;
    if (digit & 32) shift += 5;
    else {
      out.push(value % 2 ? -(value - 1) / 2 : value / 2);
      value = 0;
      shift = 0;
    }
  }
  return out;
};

// Count the UTF-8 bytes of generated code that each package maps to in one file.
const bytesByPackage = (code, map) => {
  if (!Array.isArray(map.sources) || typeof map.mappings !== "string") {
    throw new Error("not a plain source map (index maps with sections are not supported)");
  }
  const owner = map.sources.map(pkgOf);
  const lines = code.split("\n");
  const totals = {};
  let source = 0;
  map.mappings.split(";").forEach((line, i) => {
    const segs = line ? line.split(",").map(vlq) : [];
    let col = 0;
    const starts = segs.map((s) => {
      col += s[0];
      if (s.length > 1) source += s[1];
      return { col, pkg: s.length > 1 ? owner[source] : null };
    });
    const text = lines[i] ?? "";
    starts.forEach((s, j) => {
      const end = j + 1 < starts.length ? starts[j + 1].col : text.length;
      if (s.pkg) totals[s.pkg] = (totals[s.pkg] ?? 0) + Buffer.byteLength(text.slice(s.col, end));
    });
  });
  return totals;
};

// Imports between built files: static ones make a file eager, import() makes it lazy.
const specs = (code, re) =>
  [...code.matchAll(re)].map((m) => m[1]).filter((s) => s.startsWith("."));
const staticRe = /(?:import|export)\s*(?:[\w${}*,\s]+from\s*)?["']([^"']+)["']/g;
const dynamicRe = /import\(\s*["']([^"']+)["']\s*\)/g;
const statics = new Map();
const dynamics = new Map();
for (const f of files) {
  const code = readFileSync(f, "utf8");
  const local = (list) => list.map((s) => resolve(dirname(f), s)).filter((p) => fileSet.has(p));
  statics.set(f, local(specs(code, staticRe)));
  dynamics.set(f, local(specs(code, dynamicRe)));
}

// Entries: built scripts the HTML loads, every server.mjs, and --entry.
// A script tag matches a built file by name, so a CDN prefix, a base path or ?v= does not matter.
const entries = new Set(entryArgs.map((e) => resolve(root, e)));
const byName = new Map();
for (const f of files) byName.set(basename(f), [...(byName.get(basename(f)) ?? []), f]);
for (const html of all.filter((f) => f.endsWith(".html"))) {
  const srcs = [...readFileSync(html, "utf8").matchAll(/<script[^>]*\ssrc=["']?([^"'\s>]+)/g)];
  const found = srcs.flatMap((m) => {
    const hits = byName.get(basename(m[1].split(/[?#]/)[0])) ?? [];
    return hits.filter((f) => dirname(f) === dirname(html)).length
      ? hits.filter((f) => dirname(f) === dirname(html))
      : hits;
  });
  found.forEach((f) => entries.add(f));
  if (srcs.length && !found.length) {
    console.error(`${relative(root, html)}: no <script src> is a built file; pass --entry`);
  }
}
files.filter((f) => basename(f) === "server.mjs").forEach((f) => entries.add(f));
for (const e of entries)
  if (!fileSet.has(e)) fail(`entry ${relative(root, e)} is not a built file`);
if (entries.size === 0)
  fail("no entry found: no HTML with <script src>, no server.mjs; pass --entry");

const load = new Map();
const reach = (start, mode) => {
  const todo = [...start];
  while (todo.length) {
    const f = todo.pop();
    if (load.has(f)) continue;
    load.set(f, mode);
    todo.push(...statics.get(f));
  }
};
reach(entries, "eager");
for (let grew = true; grew;) {
  const size = load.size;
  for (const f of [...load.keys()]) reach(dynamics.get(f), "lazy");
  grew = load.size > size;
}

const rows = [];
const noMap = [];
for (const f of files) {
  if (!existsSync(`${f}.map`)) {
    noMap.push({ file: relative(root, f), bytes: Buffer.byteLength(readFileSync(f)) });
    continue;
  }
  let totals;
  try {
    totals = bytesByPackage(readFileSync(f, "utf8"), JSON.parse(readFileSync(`${f}.map`, "utf8")));
  } catch (e) {
    fail(`cannot read ${relative(root, f)}.map: ${e.message}`);
  }
  for (const [pkg, bytes] of Object.entries(totals)) {
    if (bytes > 0)
      rows.push({ file: relative(root, f), pkg, bytes, load: load.get(f) ?? "orphan" });
  }
}
if (noMap.length === files.length) fail(`no .map files in ${dist}: build with source maps first`);
// Angular writes its manifests and prerendered pages as .mjs without maps; any other file without
// a map could hide a package, so --absent cannot pass while one exists.
const generated = (f) => /(^|\/)(angular-app(-engine)?-manifest\.mjs|assets-chunks\/)/.test(f);
const unmeasured = noMap.filter((n) => !generated(n.file));
const absent = pkgs.filter((p) => !rows.some((r) => r.pkg === p));

if (flags.has("--json")) console.log(JSON.stringify({ found: rows, absent, noMap }, null, 2));
else {
  for (const r of rows)
    console.log(`${r.load.padEnd(6)} ${String(r.bytes).padStart(8)} B  ${r.pkg}  ${r.file}`);
  for (const p of absent) console.log(`absent ${p}`);
  for (const n of noMap) console.error(`no map, not measured: ${n.file} (${n.bytes} B)`);
}
if (flags.has("--absent") && unmeasured.length > 0) {
  fail(
    `--absent: ${unmeasured.length} built file(s) without a map, so the answer would be a guess`,
  );
}
process.exit(flags.has("--absent") && rows.length > 0 ? 1 : 0);
