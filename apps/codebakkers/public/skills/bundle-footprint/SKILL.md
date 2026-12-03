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
