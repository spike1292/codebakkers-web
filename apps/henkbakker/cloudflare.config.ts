import { defineConfig, triggers } from "cf/config";

export default defineConfig({
  worker: {
    name: "henkbakker",
    compatibilityDate: "2026-12-01",
    workersDev: true,
    previewUrls: true,
    triggers: [
      triggers.fetch({ pattern: "henkbakker.net/*", zone: "henkbakker.net" }),
      triggers.fetch({ pattern: "www.henkbakker.net/*", zone: "henkbakker.net" }),
    ],
  },
});
