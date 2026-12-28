import { defineConfig, triggers } from "cf/config";

export default defineConfig({
  worker: {
    name: "codebakkers",
    compatibilityDate: "2026-12-01",
    workersDev: true,
    previewUrls: true,
    triggers: [
      triggers.fetch({ pattern: "codebakkers.com/*", zone: "codebakkers.com" }),
      triggers.fetch({ pattern: "www.codebakkers.com/*", zone: "codebakkers.com" }),
    ],
    assets: { notFoundHandling: "404-page" },
  },
});
