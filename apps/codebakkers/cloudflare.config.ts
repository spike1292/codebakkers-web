import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "codebakkers",
    compatibilityDate: "2026-12-01",
    workersDev: true,
    previewUrls: true,
    assets: { notFoundHandling: "404-page" },
  },
});
