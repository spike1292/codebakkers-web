import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "henkbakker",
    compatibilityDate: "2026-12-01",
    workersDev: true,
    previewUrls: true,
  },
});
