import js from "@eslint/js";
import ts from "typescript-eslint";
import astro from "eslint-plugin-astro";

export default [
  {
    // NB: these must be `**/…` — a bare "dist/**" only matches at the repo root,
    // not apps/*/dist, which is where the generated output actually lives.
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.astro/**",
      "**/.turbo/**",
      "**/.cloudflare/**",
      "**/public/pagefind/**",
    ],
  },
  js.configs.recommended,
  ...ts.configs.recommended,
  ...astro.configs.recommended,
  {
    files: ["**/*.astro"],
    languageOptions: { parserOptions: { parser: ts.parser } },
  },
  {
    // ponytail: bun lint 1.5 flags generic calls in <script> blocks (false positive), re-enable when fixed
    files: ["**/*.astro", "**/*.astro/**"],
    rules: { "@typescript-eslint/no-unused-expressions": "off" },
  },
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
      // Empty catch is deliberate here — storage/clipboard access can throw and we don't care.
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },
];
