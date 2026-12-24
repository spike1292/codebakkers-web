---
name: angular-remove-safe-navigation-wrappers
description: Remove the `$safeNavigationMigration(...)` wrappers that `ng update` to Angular 22 puts around `?.` in templates, with a script that sorts them by the place that receives the value, writes `?? null` where a DOM property needs it, and lists the unwrapped expressions whose result already changed. Use when a workspace is on Angular 22 or later and its templates contain `$safeNavigationMigration`, or when a page shows "undefined" or NaN after that update.
---

# Remove $safeNavigationMigration

From Angular 22, `a?.b` in a template gives `undefined` when `a` is missing. Before, it gave `null`.
The wrapper keeps `null`. One script sits next to this file (Node 18 or newer). It loads
`@angular/compiler` and TypeScript from the workspace, so run it from the workspace root. `<skill>`
below is this folder.

- `node <skill>/unwrap-safe-nav.mjs <path> [<path> ...]` reads inline templates, `templateUrl` files
  (`.html` and `.svg`) and `host` bindings, and prints one line per finding: kind,
  `file:line:column`, the expression, a note. Nothing changes. `--json` prints the same as JSON.
- Kinds: `unwrap` (null and undefined give the same page: the wrapper can go), `nullish` (a DOM
  property that tells them apart: becomes `a?.b ?? null`), `review` (a component input, a function,
  your own pipe or a strict check receives the value, or the input can be inherited or computed),
  `changed` (never wrapped, but the result is different since Angular 22), `unknown` (the script
  found a wrapper or a template that it cannot read or edit).
- `--write` rewrites every `unwrap` and `nullish`. Output puts `done` in front of each.
- `--write --rest` also turns `review` into `(a?.b ?? null)`. That keeps the behaviour and removes
  the wrapper without a decision. Some stay: a wrapper around a larger expression, such as
  `$safeNavigationMigration(a?.b || c)`, or inside a chain.
- `--hold <file>`: a file with one path per line, a file or a folder, relative to the current
  directory. Nothing under those paths is changed. An entry that matches no scanned file is an error.
- Exit 0: done. Exit 1: with `--write`, a wrapper is left. Only wrappers count, not `changed` lines.
  Exit 2: bad arguments, Angular below 22, or a package it cannot load. Nothing was written.

Rules:

- Pass every folder that has components, libraries included. The script knows an input only when it
  has read the component or directive that declares it.
- A green type check, lint and build prove nothing here: the wrapper does not change the type.
- `changed` lines are possible bugs that are live now. Look at them first, in their own commit.

## Steps

1. Commit or stash first. Dry run: `node <skill>/unwrap-safe-nav.mjs src` (or `apps libs`).
2. Fix each `changed` line. Decide what the page shows when the value is missing and write that:
   `(user()?.score ?? 0) + 1`, `@if (count() == null)`, or an `@if` around the element.
3. `node <skill>/unwrap-safe-nav.mjs --write src`. Keep the output: steps 4 and 5 read it, and a later
   run does not list the `done` lines again. Exit 1 means step 4 or 6 has work.
4. Decide each `review` line. Open the code that receives the value. No check for `null` there: remove
   the wrapper. A `=== null` check: make it `== null`. A default value: `undefined` now triggers it in
   a function, not in a component input. Cannot tell: write `?? null`.
5. In the output of step 3, read the `nullish` lines whose note says `may already print "null"`.
   `[id]`, `[title]`, `[alt]` and `[placeholder]` turn `null` into the text "null", before 22 too. To
   leave the attribute out, write `[attr.id]="user()?.id"`.
6. Fix `unknown` lines by hand. Run the dry run again until no wrapper is left.
7. Run the formatter and the tests. Then open the pages from steps 2 to 5 with the data missing, since
   that is the only state that changed.

## Limits

- A directive or pipe from a package in `node_modules` is not read. If one takes a native property
  (`[value]`, `[disabled]`) as its input, the script sees only the native property. Check those.
- The list of DOM properties was measured on Angular 22.3 in Chromium and WebKit. Angular plans to
  change `[src]` on `img` and `video` in version 23.
- `?? null` also turns a missing last part (`user()` is there, `name` is undefined) into `null`. The
  wrapper left that as `undefined`.
- `[class.x]` and `[style.x]` count as the same. When two sources set one class or style, `undefined`
  falls back to the other source and `null` removes it.
- `changed` finds a `?.` directly in the expression, not a value that passed through `@let`, a
  component or a function first. After an HTML entity its column can be a few characters off. A line
  you decided to leave as it is stays in the list.
- `unknown` covers inline templates with a backslash or `${}`, an HTML entity in or before the wrapper,
  wrappers in `@HostListener`, templates outside the given paths, and files that are not UTF-8.
- `ng update` skips `?.` inside ICU messages (`{count, plural, ...}`). The script does not list a
  function argument there.
- On Angular 22.0 to 22.2 the compiler can warn that `??` is not needed (NG8102). The check is gone
  in 22.3.
- Folders named `node_modules`, `dist`, `coverage`, `tmp` or `out-tsc`, dot folders and links are skipped.
