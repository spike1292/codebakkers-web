import { defineConfig } from "astro/config";
import mdx from "@astrojs/mdx";
import sitemap from "@astrojs/sitemap";
import llms from "astro-llms-md";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { URL } from "node:url";
import { SITE } from "./src/consts.ts";

// Posts: updatedDate ?? pubDate. Other pages: last git commit date of the source file
// (needs a full clone: fetch-depth 0 in CI).
function lastmod(url) {
  const path = new URL(url).pathname.replace(/^\/|\/$/g, "");
  const post = path.match(/^blog\/([^/]+)$/)?.[1];
  const postFile =
    post && ["md", "mdx"].map((e) => `src/content/posts/${post}.${e}`).find(existsSync);
  if (postFile) {
    const front = readFileSync(postFile, "utf8").split("---")[1] ?? "";
    const date = (k) => front.match(new RegExp(`^${k}:\\s*["']?([^"'\\s]+)`, "m"))?.[1];
    return new Date(date("updatedDate") ?? date("pubDate")).toISOString();
  }
  const file = `src/pages/${path || "index"}${path.startsWith("blog") && !path.includes("/") ? "/index" : ""}.astro`;
  if (!existsSync(file)) return undefined;
  return (
    execFileSync("git", ["log", "-1", "--format=%cI", "--", file], { encoding: "utf8" }).trim() ||
    undefined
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
      filter: (page) => !page.includes("/404") && !page.includes("/search"),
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
