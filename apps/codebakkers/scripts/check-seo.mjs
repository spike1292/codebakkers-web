import process from "node:process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DIST = "dist";
const SITE = "https://codebakkers.com";
const pages = readdirSync(DIST, { recursive: true }).filter(
  (f) => f.endsWith(".html") && !f.startsWith("404"),
);
const errors = [];
const warnings = [];
const titles = new Map();
const decode = (s) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
const meta = (html, attr, name) =>
  html.match(new RegExp(`<meta ${attr}="${name}" content="([^"]*)"`))?.[1];
const required = {
  Person: ["name", "url"],
  Organization: ["name", "url"],
  WebSite: ["name", "url", "publisher"],
  BlogPosting: ["headline", "datePublished", "author", "publisher", "image", "url"],
};

for (const page of pages) {
  const html = readFileSync(join(DIST, page), "utf8");
  if (/http-equiv="refresh"/.test(html)) continue;
  const title = decode(html.match(/<title>([^<]*)<\/title>/)?.[1] ?? "");
  const description = decode(meta(html, "name", "description") ?? "");

  if (!title) errors.push(`${page}: no <title>`);
  else if (title.length > 60) warnings.push(`${page}: title is ${title.length} chars (max 60)`);
  if (!description) errors.push(`${page}: no meta description`);
  else if (description.length > 160)
    warnings.push(`${page}: description is ${description.length} chars (max 160)`);
  if (!/<link rel="canonical"/.test(html)) errors.push(`${page}: no canonical link`);
  if (!meta(html, "property", "og:image")) errors.push(`${page}: no og:image`);
  titles.set(title, [...(titles.get(title) ?? []), page]);

  const defined = new Set();
  const refs = [];
  const walk = (v) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== "object") return;
    if (v["@id"]) {
      if (Object.keys(v).length === 1) refs.push(v["@id"]);
      else defined.add(v["@id"]);
    }
    Object.values(v).forEach(walk);
  };
  for (const [, json] of html.matchAll(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,
  )) {
    let data;
    try {
      data = JSON.parse(json);
    } catch (e) {
      errors.push(`${page}: JSON-LD does not parse (${e.message})`);
      continue;
    }
    walk(data);
    for (const item of [data["@graph"] ?? data].flat()) {
      const missing = (required[item["@type"]] ?? []).filter((k) => !item[k]);
      if (missing.length)
        errors.push(`${page}: ${item["@type"]} JSON-LD has no ${missing.join(", ")}`);
    }
  }
  for (const id of ["person", "organization", "website"])
    if (!defined.has(`${SITE}/#${id}`))
      errors.push(`${page}: JSON-LD does not define ${SITE}/#${id}`);
  for (const id of refs)
    if (!defined.has(id)) errors.push(`${page}: JSON-LD refers to ${id}, which no block defines`);
}

for (const [title, on] of titles)
  if (on.length > 1) warnings.push(`same title "${title}" on ${on.join(", ")}`);

for (const w of warnings) globalThis.console.warn(`warn  ${w}`);
for (const e of errors) globalThis.console.error(`error ${e}`);
globalThis.console.log(
  `${pages.length} pages, ${errors.length} errors, ${warnings.length} warnings`,
);
if (errors.length) process.exit(1);
