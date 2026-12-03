---
title: "An environment.ts flag does not remove a lazy chunk. Angular's define option does"
description: "Why a runtime-guarded import() and an environment.ts flag still put a package in every Angular build, the one guard esbuild can remove, and a script that measures what a build emitted."
pubDate: 2026-12-03
type: deep-dive
tags: ["angular", "esbuild", "bundle-size", "feature-flags"]
---

You share code between several Angular apps, and one package in it should load only in some of them: a tracing SDK for a pilot, a payment widget for one brand. The usual move is a guarded dynamic import, `if (flag) await import("pkg")`. The guard works at runtime. The package still ships in every app, as a lazy chunk: a separate file the bundler writes next to the main bundle and loads only when the `import()` runs. This post explains why esbuild keeps that chunk and which guard it can remove. At the end you get a script that checks what a build emitted.

## The guard works at runtime, and the chunk still ships

We ran into this on the platform my team looks after. A tracing SDK for a pilot moved behind a guarded import in a shared server library. The flag and the app name came from environment variables at server start. Tests and the build passed. Apps outside the pilot never ran the SDK. A review then built one of those other apps and searched the output: the SDK's chunks were all there.

To rule out our own setup, we made a fresh app with `ng new --ssr` on Angular 22.3 and guarded `@opentelemetry/api` in two places. The server guard looks like this:

```ts
// server.ts: tracing stays off unless TRACING=on at start
if (process.env["TRACING"] === "on") {
  const { trace } = await import("@opentelemetry/api");
  trace.getTracer("my-app");
}
```

The component did the same with a check on `location.search`. With the flag off, `ng build` still listed a 16 kB lazy chunk in the browser output and two in the server output: one for the server guard, and one for the component, which the server renders too.

At runtime such a chunk costs nothing, since it never loads. It is still in every deploy of every app, and the browser copy is a public file: the server serves the whole browser folder, so anyone can request it.

## What esbuild can see while it parses one file

Angular's application builder bundles with esbuild, and it always turns on code splitting. [esbuild splits off](https://esbuild.github.io/api/#splitting) every `import()` into its own file. It skips an `import()` only when it can prove, while it parses that one file, that the branch never runs. [Its architecture notes](https://github.com/evanw/esbuild/blob/main/docs/architecture.md) describe the order: replace defined identifiers, fold constants, then treat a branch that folds to `false` as dead and ignore the `import()` calls inside it.

A value from `process.env` is unknown until the server starts, so the branch stays alive. The usual Angular answer is a flag in `environment.ts`, set per build with `fileReplacements`, the `angular.json` option that swaps one source file for another in a build configuration. We tried four guards in the fresh app, each with tracing off:

| Guard in the `if`                                        | Chunk in the build |
| -------------------------------------------------------- | ------------------ |
| `process.env["TRACING"] === "on"`                        | yes                |
| `environment.tracing`, with `{ tracing: false }`         | yes                |
| `tracing`, from `export const tracing = false` elsewhere | yes                |
| `TRACING`, set to `false` by Angular's `define` option   | no                 |

The two middle rows look like constants to a reader, but not to the parser. In the file with the `import()`, `environment.tracing` is a property of an imported binding, and esbuild [does no constant propagation across statements](https://esbuild.github.io/api/#minify-considerations). Swapping `environment.ts` with `fileReplacements` changes the value in the other file, not what the parser sees in this one.

Tree shaking does not remove the chunk either. esbuild adds the `import()` calls of every reachable file as extra entry points before tree shaking, so even an `import()` in a function that nothing calls can leave an orphan chunk. That is [an open esbuild issue](https://github.com/evanw/esbuild/issues/3704), and analyzers list those orphan chunks as if they load.

## Make the guard a build-time constant

Angular's `define` option (in the application builder since 17.2) gives esbuild a global identifier and its value. esbuild swaps the value in while it parses, before it folds constants. Angular uses the same trick for itself: `ngServerMode` is a define that is `true` in the server bundle and `false` in the browser bundle, so server-only branches drop out of the browser build. The value is a string of code, and TypeScript needs a declaration for the name:

```json
// angular.json, in the build target's options
"define": { "TRACING": "false" }
```

```ts
// src/tracing.d.ts (tsconfig.app.json includes src/**/*.ts)
declare const TRACING: boolean;

// server.ts
if (TRACING && process.env["TRACING"] === "on") {
  const { trace } = await import("@opentelemetry/api");
  // ...
}
```

With that, the chunk was gone from both the browser and the server output, in the production build and in the development build. Keep the identifier in the `if` test itself. We tried `const on = TRACING; if (on && ...)`, and the server chunk came back: esbuild does not carry the constant from one statement to the next. A test runner that does not read `angular.json`, such as Jest, never gets the define, so a bare `TRACING` throws a `ReferenceError` there. `typeof TRACING !== "undefined" && TRACING` works in both: the build still drops the chunk, and the tests see `false`.

Keep the runtime flag next to the define. The define answers "may this app ever load the package?", which is a fact about the build. The environment variable answers "is it on in this environment?", which you want to change without a rebuild. In an Nx workspace each app has its own build target, so each app can set its own value. For a one-off build, `ng build --define TRACING=false` works too.

`externalDependencies` is the other way out: with this build option Angular leaves the listed packages out of the bundle and expects them in `node_modules` at runtime. In the apps that do not use the package, that moves the problem: if the guard ever opens there, the import fails.

## Measure what the build emitted

Angular already has tools for looking inside a build. `ng build --stats-json` writes esbuild metafiles for [esbuild's analyzer](https://esbuild.github.io/analyze/), and [source-map-explorer](https://github.com/danvk/source-map-explorer) maps the bytes of the files you pass to their sources. Both answer "what is in this file?". Neither answers "is this package anywhere in this build, browser and server, and does it load at start?" as a check that fails CI. Budgets in `angular.json` match bundle names, not packages.

So we wrote a small script. It reads the source map next to each built file and adds up the bytes that come from `node_modules/<pkg>/`. It also follows the imports between the built files, starting from the entries: the scripts the HTML pages load and the server's `server.mjs`. A file an entry reaches through static imports is `eager`, a file only an `import()` reaches is `lazy`, and a file nothing reaches is `orphan`. On the fresh app with the runtime guard, it printed:

```text
lazy      16159 B  @opentelemetry/api  browser/chunk-433N2C6Y.js
lazy      16159 B  @opentelemetry/api  server/chunk-HMNCGKVV.mjs
lazy      16159 B  @opentelemetry/api  server/chunk-T2VOHMS2.mjs
```

With the `define` guard it printed `absent @opentelemetry/api`. To keep it that way, `--absent` makes the script exit 1 when it finds a package, so one step after the build fails the pipeline when the package comes back:

```bash
# CI, after the build you deploy (hidden source maps on)
node .claude/skills/bundle-footprint/footprint.mjs dist/my-app @opentelemetry/api --absent
```

## Tradeoffs: one build per value, and source maps

A define is fixed at build time, so each value is its own build. Per app that costs nothing: each app is already its own build. One build that you promote to several tenants with different packages does not fit, and there a separate entry file per tenant or `externalDependencies` is the better tool.

The scan needs source maps, and source maps can show your source to anyone who fetches them. Scan the build you deploy, with `"sourceMap": { "scripts": true, "hidden": true }` in its configuration: Angular writes the maps but leaves the link to them out of the built files. Then leave the `.map` files out of the upload.

The scan only counts bytes that the maps attribute to a package in `node_modules`. Your own code does not count, and neither does a package that another package bundled without maps. Built files without a map, such as Angular's generated manifests, are listed as not measured. The scan reads files and does not run them, so an `import()` that is still in the code but never runs shows as `lazy`. On the server, Angular loads `main.server.mjs` itself through `import()`, so the scan calls that file lazy, which there means "loads on the first request".

Next time we would make "which app may load this" a build-time fact from the first commit, and put the scan in CI on the same day.

## Your next step: scan one build

The skill and the script are [on GitHub](https://github.com/spike1292/codebakkers-web/tree/main/apps/codebakkers/public/skills/bundle-footprint). Put them in `.claude/skills/` so Claude Code, or another agent that reads `SKILL.md` files, picks them up. If you run the script yourself, any folder works:

```bash
D=.claude/skills/bundle-footprint
U=https://raw.githubusercontent.com/spike1292/codebakkers-web/main/apps/codebakkers/public/skills/bundle-footprint
mkdir -p "$D"
curl -fsSL "$U/{SKILL.md,footprint.mjs}" -o "$D/#1"
ng build --source-map
node "$D/footprint.mjs" dist/<your-app> <package-you-expect-gone>
```

curl fills `#1` with each name from the braces. The script only reads files. Change `dist/<your-app>` to the folder that holds `browser/` and `server/`, and name the packages you expect to be gone. Read [`footprint.mjs`](https://github.com/spike1292/codebakkers-web/blob/main/apps/codebakkers/public/skills/bundle-footprint/footprint.mjs) (about 190 lines) before you run it. This is [the skill file](https://github.com/spike1292/codebakkers-web/blob/main/apps/codebakkers/public/skills/bundle-footprint/SKILL.md), with the steps and the rules for an agent or for you:

```md
---
name: bundle-footprint
description: Find out which built files hold code from given npm packages, how many bytes, and whether each file loads at start or only through a dynamic import. Reads source maps, so it measures what the bundler emitted, not what the code intends. Use when asked whether a package ships in a build, whether a feature flag or guarded import keeps it out, or to stop a package from coming back.
---

# Bundle footprint

One script sits next to this file (Node 18 or newer, no dependencies). `<skill>` below is this
folder.

- `node <skill>/footprint.mjs <dist> <pkg> [<pkg> ...]` prints one line per built file that holds
  code from a package: `eager`, `lazy` or `orphan`, the UTF-8 bytes, the package and the file. A
  package with no code anywhere prints `absent <pkg>`. Built files without a map go to stderr as
  `no map, not measured`. `--json` prints all three as JSON. `--absent` asserts the packages are
  gone: it exits 1 when any is found, so CI can keep them out.
- Entries are the built scripts the HTML files load, every `server.mjs`, and each
  `--entry <file>` (relative to `<dist>`, repeatable). `eager`: an entry reaches the file through
  static imports. `lazy`: only an `import()` reaches it. Lazy code still ships: it sits on the
  server and in the browser folder, ready to load. `orphan`: no entry reaches it. A script tag
  matches a built file by name, so a CDN prefix or `?v=` does not matter; when no tag in an HTML
  file matches, the script says so: pass `--entry`.
- Exit 2: bad arguments (an unknown flag too), no `<dist>`, no entry, no `.map` files, or a map it
  cannot read. With `--absent` also when a built file has no map, except Angular's generated
  manifests and `assets-chunks/`: such a file could hide the package.

Rules:

- Scan the configuration you deploy, with source maps added: `ng build --source-map`, or
  `"sourceMap": { "scripts": true, "hidden": true }` in that configuration, which writes the maps
  without a link to them in the built files. Never upload the `.map` files.
- Judge only from the scan, never from reading the guard in the source. A runtime check, an
  `environment.ts` flag or an exported `const x = false` from another file leaves the chunk in.
- To keep a package out of a build, add a build-time constant the bundler can fold in front of the
  runtime flag: Angular's `define` option (`"define": { "TRACING": "false" }` in the build
  options, plus `declare const TRACING: boolean;` in a `.d.ts`). Write the name in the `if` itself,
  as `typeof TRACING !== "undefined" && TRACING`, so test runners without the define see `false`.
  A copy in a local `const` keeps the chunk.

## Steps

1. Build with source maps, then scan for the packages you expect to be gone:
   `node <skill>/footprint.mjs dist/<app> <pkg>`.
2. For each `lazy` line, find the `import()` that pulls it in and the flag that guards it.
3. Put a `define` constant, set to `false` for this build, in front of that flag. Build and scan
   again.
4. Repeat until every package prints `absent`. Read the `no map` lines: a chunk among them was
   not measured, because the build did not write a map for it.
5. Add `node <skill>/footprint.mjs dist/<app> <pkg> --absent` to CI after the build, so the
   package cannot come back unnoticed.

## Limits

- It sees only bytes that the source maps attribute to `node_modules/<pkg>/`. Code from your own
  files, a package bundled in another package without maps, and code whose map points outside
  `node_modules` (some packages ship their own maps) do not count, or count only in part.
- `eager` and `lazy` come from the import statements between built files. Angular's server loads
  `main.server.mjs` itself through `import()`, so on the server `lazy` can mean "loads on the first
  request".
- A file loaded another way (a worker, a `<link>`, a server file not named `server.mjs`) shows as
  `orphan` unless you pass it with `--entry`.
- It reads files, it does not run them: an `import()` that is still in the code but never runs
  shows as `lazy`. An import inside a string literal counts as a real one.
- Bytes are raw, before compression.
```

The code in this post is MIT licensed. Copy it.
