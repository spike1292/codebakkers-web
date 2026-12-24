---
title: "Removing the safe navigation wrappers after Angular 22"
description: "Angular 22 changed what ?. gives in a template, and ng update wrapped the old behaviour in $safeNavigationMigration. The place that receives the value decides whether a wrapper can go, and a script can sort them."
pubDate: 2026-12-28
type: deep-dive
tags: ["angular", "templates", "codemod", "migration"]
---

After the update to Angular 22, many templates are full of `$safeNavigationMigration(...)`. The `ng update` migration put it there, and the Angular docs call it a "temporary migration aid only". Removing it can put the word "undefined" in an input field or stop a component halfway through rendering, while the type check and the build stay green. This post shows which wrappers can go, which need a small change, and which expressions went wrong without ever getting a wrapper. You get a script and a skill that sort them.

## What the update changed

Before Angular 22, `user()?.name` in a template gave `null` when there was no user. In TypeScript the same expression gives `undefined`. [Angular 22 follows TypeScript](https://github.com/angular/angular/pull/68084), so templates now give `undefined` too.

To keep apps working, `ng update` wraps many of these expressions:

```html
<input [value]="$safeNavigationMigration(user()?.name)" />
```

The wrapper is not a real function. It tells the compiler to keep giving `null` here. The docs advise you to stop relying on the difference and remove it, because it ["may be removed in a future version of Angular"](https://angular.dev/guide/templates/expression-syntax). Angular ships a migration that adds the wrappers and none that takes them out.

## The place that receives the value decides

We first searched for code that compares with `null`, and trusted the type check for the rest. That missed the DOM properties. The type checker reads the wrapper as [the expression inside it](https://github.com/angular/angular/blob/main/packages/compiler/src/typecheck/ops/expression.ts), so it sees no difference when the wrapper goes.

What matters is where the value ends up. The browser converts `null` and `undefined` in its own way for each DOM property. We rendered 128 bindings on Angular 22.3 in Chromium and WebKit, with the data missing:

| The value goes to                                             | With `null`     | With `undefined`     |
| ------------------------------------------------------------- | --------------- | -------------------- |
| `{{ }}`, `[attr.x]`, `@if`, `[disabled]`, `[src]` on an image | empty or off    | the same             |
| `[value]` on an input or textarea                             | empty           | the text "undefined" |
| `[value]` on `<progress>` or `<meter>`                        | 0               | an error             |
| `[id]`, `[title]`, `[alt]`                                    | the text "null" | the text "undefined" |
| a component input, a function argument, your own pipe         | depends on code | depends on code      |

In the first row the wrapper does nothing. The error in the third row costs more than one element: Angular stops there, so the rest of that component's template stays empty.

The fourth row was wrong before the update too. A missing user gave `title="null"`, and the wrapper keeps that bug alive.

For the DOM properties that see a difference, `?? null` gives the same result as the wrapper when the user is missing, in plain Angular:

```html
<input [value]="user()?.name ?? null" />
```

## Some expressions never got a wrapper

The migration skips expressions that it thinks cannot tell the two apart, and it skips too many. This line got no wrapper:

```html
<p>Next level: {{ user()?.score! + 1 }}</p>
```

With `null` it showed 1, because `null` counts as 0 in a sum. With `undefined` it shows NaN. In the same way `user()?.score! < 5` was true and is now false, and `'user-' + user()?.id` now ends in "undefined". Expressions with `&&` or `||` are skipped as well, so `[value]="editing() && user()?.name"` puts "undefined" in the input. These changed on the day of the update, with nothing in the diff.

[A fix for arithmetic and comparisons](https://github.com/angular/angular/pull/72598) was merged on 21 December 2026 and is not in 22.3.4, the latest release when we wrote this. If you have already run the migration, a newer version does not go back over your templates by itself. So the script lists these expressions too.

## Sort the wrappers with a script

The script parses each template with the Angular compiler from your workspace and follows every `?.` to the place that receives it. It sorts what it finds into four groups: `unwrap` (the wrapper can go), `nullish` (needs `?? null`), `review` (your code receives the value) and `changed` (never wrapped, different since 22). What it cannot read is `unknown`. Without flags it changes nothing:

```text
$ node unwrap-safe-nav.mjs src
unwrap  src/app/profile.html:1:13  user()?.photo
unwrap  src/app/profile.html:2:7  user()?.joined
nullish  src/app/profile.html:3:17  user()?.name  (undefined shows the text "undefined")
nullish  src/app/profile.html:4:30  user()?.score  (undefined throws here)
review  src/app/profile.html:5:22  user()?.name  (input heading)
changed  src/app/profile.html:6:19  user()?.score! + 1  ("null" is now "undefined" in text, NaN in a sum)
2 unwrap, 2 nullish, 1 review, 1 changed, 0 unknown
```

Start with the `changed` lines, because users can see those today. Decide what the page shows without data and write that down, for example `(user()?.score ?? 0) + 1`. Give them their own commit.

Then run it with `--write`. It removes the `unwrap` wrappers, writes `?? null` for the `nullish` ones and leaves the rest to you:

```diff
-<img [src]="$safeNavigationMigration(user()?.photo)" alt="" />
-<p>{{ $safeNavigationMigration(user()?.joined) | date }}</p>
-<input [value]="$safeNavigationMigration(user()?.name)" />
-<progress max="100" [value]="$safeNavigationMigration(user()?.score)"></progress>
+<img [src]="user()?.photo" alt="" />
+<p>{{ user()?.joined | date }}</p>
+<input [value]="user()?.name ?? null" />
+<progress max="100" [value]="user()?.score ?? null"></progress>
 <app-card [heading]="$safeNavigationMigration(user()?.name)" />
```

We ran it with `--write --rest` (more on `--rest` below) over the 128 test bindings and built the app before and after. Both browsers rendered the same page.

## Decide the ones your own code receives

For a `review` line, open the code that receives the value:

- **It never checks for `null`.** Remove the wrapper.
- **It has a `=== null` check.** Change it to `== null`, which matches both.
- **It is a function with a default parameter.** The default now applies, because JavaScript uses it for `undefined` and not for `null`. A component input is different: `input("No title")` receives `undefined` and does not fall back to its default.

When you cannot tell, `--write --rest` writes `?? null` there as well. That keeps the old behaviour, but nothing in the code then says that someone still has to decide. It leaves a wrapper around a larger expression, such as `a?.b || c`, for you.

Then test with the data missing. That is the only state that changed, and a test that always has a user will not see it.

## Tradeoffs

`?? null` is not free. It adds noise to the template, and the next reader will wonder why it is there. I would still take it over the wrapper, because it is plain syntax and not a temporary aid. For `[id]`, `[title]`, `[alt]` and `[placeholder]`, an attribute binding such as `[attr.title]="user()?.name"` is better: it leaves the attribute out when there is no user.

The script reads your source, not your packages. When a directive from a library takes `[value]` or `[disabled]` as its own input, the script sees only the native property, so check those by hand.

There is also a switch for the whole project. With `"legacyOptionalChaining": true` under `angularCompilerOptions`, all our test bindings gave `null` again, sums and comparisons included. It is in [the compiler's options](https://github.com/angular/angular/blob/main/packages/compiler-cli/src/ngtsc/core/api/src/public_options.ts), but we found no mention of it in the docs. We would use it to stop the damage for a week, and not build on it.

## Your next step: run the dry run

The skill and the script are [on GitHub](https://github.com/spike1292/codebakkers-web/tree/main/apps/codebakkers/public/skills/angular-remove-safe-navigation-wrappers). Put them in `.claude/skills/`, where Claude Code or another agent that reads `SKILL.md` files finds them. Run this from the workspace root, and change `src` to the folders with your components, such as `apps libs`:

```bash
D=.claude/skills/angular-remove-safe-navigation-wrappers
U=https://raw.githubusercontent.com/spike1292/codebakkers-web/main/apps/codebakkers/public/skills/angular-remove-safe-navigation-wrappers
mkdir -p "$D"
curl -fsSL "$U/{SKILL.md,unwrap-safe-nav.mjs}" -o "$D/#1"
node "$D/unwrap-safe-nav.mjs" src
```

curl fills `#1` with each name from the braces. Read [`unwrap-safe-nav.mjs`](https://github.com/spike1292/codebakkers-web/blob/main/apps/codebakkers/public/skills/angular-remove-safe-navigation-wrappers/unwrap-safe-nav.mjs) (about 750 lines) before you use `--write`, and commit first so the change is one diff. This is [the skill file](https://github.com/spike1292/codebakkers-web/blob/main/apps/codebakkers/public/skills/angular-remove-safe-navigation-wrappers/SKILL.md), with the steps for an agent or for you:

```md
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
```

The code in this post is MIT licensed. Copy it.
