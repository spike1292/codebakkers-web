import { defineConfig, triggers } from "cf/config";

export default defineConfig(({ isPreview }) => ({
  worker: {
    name: "henkbakker",
    compatibilityDate: "2026-12-01",
    workersDev: true,
    previewUrls: true,
    // ponytail: preview uploads reject `triggers`
    triggers: isPreview
      ? undefined
      : [
          triggers.fetch({ pattern: "henkbakker.net/*", zone: "henkbakker.net" }),
          triggers.fetch({ pattern: "www.henkbakker.net/*", zone: "henkbakker.net" }),
          triggers.fetch({ pattern: "henkbakker.dev/*", zone: "henkbakker.dev" }),
          triggers.fetch({ pattern: "www.henkbakker.dev/*", zone: "henkbakker.dev" }),
        ],
  },
}));
