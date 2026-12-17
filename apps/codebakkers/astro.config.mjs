import { defineConfig } from "astro/config";
import mdx from "@astrojs/mdx";
import sitemap from "@astrojs/sitemap";
import llms from "astro-llms-md";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { URL } from "node:url";
import { SITE } from "./src/consts.ts";

// Reuse the post date Astro validated and rendered. Listing pages also depend on post files.
function lastmod(url) {
  const path = new URL(url).pathname.replace(/^\/|\/$/g, "");
  const tag = path.startsWith("blog/tag/");
  if (path.startsWith("blog/") && !tag) {
    const html = readFileSync(new URL(`./dist/${path}/index.html`, import.meta.url), "utf8");
    for (const [, json] of html.matchAll(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,
    )) {
      const entry = JSON.parse(json);
      if (entry["@type"] === "BlogPosting") return entry.dateModified;
    }
    return undefined;
  }
  const route = tag ? "blog/tag/[tag]" : path === "blog" ? "blog/index" : path || "index";
  const file = `src/pages/${route}.astro`;
  if (!existsSync(file)) return undefined;
  const sources = [file];
  if (!path || path === "blog" || tag) sources.push("src/content/posts");
  return (
    execFileSync("git", ["--literal-pathspecs", "log", "-1", "--format=%cI", "--", ...sources], {
      encoding: "utf8",
    }).trim() || undefined
  );
}

// codebakkers.com — personal site, blog, company
export default defineConfig({
  site: "https://codebakkers.com",
  integrations: [
    mdx(),
    llms({
      name: SITE.title,
      description: SITE.description,
      contentSelector: "main",
      titleSelector: "title",
      excludeSelectors: ["form"],
      exclude: ["search/**"],
      generateLlmsFullTxt: false,
    }),
    sitemap({
      filter: (page) => !["/404", "/search"].includes(new URL(page).pathname.replace(/\/$/, "")),
      serialize: (item) => ({ ...item, lastmod: lastmod(item.url) }),
    }),
  ],
  prefetch: true,
  // Explicit: Astro 7 changes the default to 'jsx', which strips whitespace between
  // inline elements (e.g. "· <a>company details</a> ·"). `true` keeps HTML-aware
  // compression — the v5/v6 behaviour. Currently a no-op; it's a no-surprise upgrade guard.
  compressHTML: true,
  markdown: {
    shikiConfig: {
      themes: { light: "github-light-default", dark: "github-dark-default" },
      wrap: true,
    },
  },
  vite: { ssr: { noExternal: ["@codebakkers/ui", /^@fontsource/] } },
});
