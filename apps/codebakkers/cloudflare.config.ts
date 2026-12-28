import { defineConfig, triggers } from "cf/config";

export default defineConfig(({ isPreview }) => ({
  worker: {
    name: "codebakkers",
    compatibilityDate: "2026-12-01",
    workersDev: true,
    previewUrls: true,
    // ponytail: preview uploads reject `triggers`
    triggers: isPreview
      ? undefined
      : [
          triggers.fetch({ pattern: "codebakkers.com/*", zone: "codebakkers.com" }),
          triggers.fetch({ pattern: "www.codebakkers.com/*", zone: "codebakkers.com" }),
        ],
    assets: { notFoundHandling: "404-page" },
  },
}));
