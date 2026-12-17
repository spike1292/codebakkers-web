---
title: "Removing the OnPush line after Angular 22"
description: "Angular 22 made OnPush the default, so the explicit line in your components now repeats it. Why eslint --fix breaks files when it removes the line, and a script that removes it safely and lists what would bring it back."
pubDate: 2026-12-17
type: deep-dive
tags: ["angular", "change-detection", "eslint", "codemod"]
---

Angular 22 made OnPush the default change detection strategy. A component with no `changeDetection` property now behaves as if it said `changeDetection: ChangeDetectionStrategy.OnPush`. If your team added that line to every component, each of those lines now repeats the default. This post shows how to remove it in one pass without breaking the build, and how to keep it out. You get a script and a skill that do the removal.

## Why the line has to go

[Angular 22.0.0](https://github.com/angular/angular/blob/main/CHANGELOG.md) changed the default. The old behaviour is now called [`ChangeDetectionStrategy.Eager`](https://angular.dev/api/core/ChangeDetectionStrategy), added in 21.2, and `Default` is a deprecated alias of it. The `ng update` migration adds `Eager` to components that had no strategy, so an app behaves as before, and it leaves the OnPush lines alone. No [migration](https://angular.dev/reference/migrations) removes them.

The line keeps spreading. New components are copied from old ones, and an AI agent that reads the code learns that every component sets OnPush. It also hides the real opt-outs: when every component names a strategy, the one that says `Eager` for a reason looks like all the others. Without the line, any `changeDetection` property is a decision someone made.

## Why not eslint --fix

Since 22.2.0, angular-eslint's [`prefer-on-push-component-change-detection`](https://github.com/angular-eslint/angular-eslint/blob/main/packages/eslint-plugin/docs/rules/prefer-on-push-component-change-detection.md) rule has an `allowExplicitOnPush` option. Set to `false`, it reports the explicit line and offers an autofix. We tried it on a small test workspace with the hard cases, on angular-eslint 22.8.0 and TypeScript 6.0.3. `eslint --fix` removed the line and the `ChangeDetectionStrategy` import in 7 files, and then the type check failed in 3:

```text
src/app/a.component.spec.ts(13,29): error TS2304: Cannot find name 'ChangeDetectionStrategy'.
src/app/d.component.ts(8,23): error TS2304: Cannot find name 'ChangeDetectionStrategy'.
src/app/two.component.ts(9,20): error TS2304: Cannot find name 'ChangeDetectionStrategy'.
```

The fix removes the import even when the file still uses it. Here that was a spec with `TestBed.overrideComponent`, a class body that uses the enum, and a second component on `Eager`. The rule also missed components that import the enum under an alias or through `import * as ng`. So we let the rule guard the result, and a script do the cleanup.

## A script that reads the syntax tree

The script parses each file with the TypeScript compiler API, so OnPush inside a comment or a template string is never a hit. The scripts in [the earlier OnPush post](/blog/onpush-scan-switch-rescan/) use regular expressions, which do match those. For each `@Component` it reads the `changeDetection` value, following the names from the `@angular/core` import, aliases and namespace imports included. It removes an OnPush line with its comma and its comments, keeps `Eager` and `Default`, and lists a value it cannot read as `unknown`. Then it removes the import only when nothing else in the file uses it.

Without flags it is a dry run. `--write` makes the change, and `--hold <file>` names files or folders that keep their line. On the test workspace `--write` removed 8 lines, with one file held, and the type check passed. The file with two components keeps its import:

```diff
 import { ChangeDetectionStrategy, Component } from '@angular/core';

-@Component({ selector: 'app-one', template: '1', changeDetection: ChangeDetectionStrategy.OnPush })
+@Component({ selector: 'app-one', template: '1' })
 export class OneComponent {}

 @Component({
   selector: 'app-two',
   template: '2',
   changeDetection: ChangeDetectionStrategy.Eager,
 })
```

It loads TypeScript from your workspace, because Angular 22 needs TypeScript 6.0 and TypeScript 7 no longer ships the classic compiler API. It refuses to run below Angular 22, where a component without the line is `Eager`.

## Find what puts the line back

Removing the line from components took one run. Finding what kept writing it back took longer: generator defaults, a custom generator template, docs, and the agent instruction file. The dry run lists those places too. This is the test workspace, trimmed to the lines that are not plain removals:

```text
doc       docs/components.md:3    (shows the line; check the text by hand)
generator nx.json:3    (adds the line back to new components; change by hand)
default   src/app/a.component.spec.ts:14    (deprecated alias of Eager; write Eager)
unknown   src/app/f.component.ts:8  FComponent  (changeDetection is not a ChangeDetectionStrategy member)
generator tools/generators/component/files/__name__.component.ts.template:6    (adds the line back to new components; change by hand)
9 explicit OnPush found, 2 Eager kept, 0 held, 1 unknown, 2 generator, 2 doc, 1 Default
```

A `"changeDetection": "OnPush"` default in `nx.json` or `project.json` was right before 22. The component generator in `@nx/angular` 24.1 leaves the line out on 22, but an older generator or a custom template still writes it. When we changed our template, a snapshot test of the generator failed on a trailing comma. The `default` line is in a spec, because the v22 migration rewrites `Default` to `Eager` in decorators but not in `TestBed.overrideComponent`. The instruction file told agents to set OnPush, so until it said "omit changeDetection", agents put the line back. With `--write` the script exits 1 while an `unknown` or `generator` line is left.

## Turn on the lint option

When the dry run prints no `explicit` line, set the option, so a new OnPush line fails the lint:

```js
{
  files: ["**/*.ts"],
  rules: {
    "@angular-eslint/prefer-on-push-component-change-detection": [
      "error",
      { allowExplicitOnPush: false },
    ],
  },
}
```

The rule also reports every `Eager` component. Keep it at `warn` while the ones the v22 migration added wait for review: moving them to OnPush changes behaviour, and [the earlier post](/blog/onpush-scan-switch-rescan/) covers that job. A component that must stay on `Eager` gets a disable comment with the reason, like our debug panel that shows live state:

```ts
@Component({
  selector: "app-debug-panel",
  templateUrl: "./debug-panel.component.html",
  // eslint-disable-next-line @angular-eslint/prefer-on-push-component-change-detection -- shows live state, must re-render every tick
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class DebugPanelComponent {}
```

## Tradeoffs

A library that still supports Angular below 22 keeps the line. The app's build finishes a published library's components with a step called the linker, and the linker treats a missing strategy as OnPush only for library code compiled with Angular 22 or later ([`hasOnPushByDefault`](https://github.com/angular/angular/blob/main/packages/compiler-cli/linker/src/file_linker/partial_linkers/partial_component_linker_1.ts)). Put the library's folder in the hold file and turn the option off for that folder in the ESLint config.

The script changes `@Component` only, so test overrides stay as they are. In docs it finds the line as code, not a sentence like "always use OnPush", so read the instruction files yourself. And `switch.mjs` from the earlier post still writes the line on Angular 22, so run this script after it.

## Your next step: run the dry run

The skill and the script are [on GitHub](https://github.com/spike1292/codebakkers-web/tree/main/apps/codebakkers/public/skills/angular-remove-explicit-onpush). Put them in `.claude/skills/` so Claude Code, or another agent that reads `SKILL.md` files, picks them up, and run the script from the workspace root, where your TypeScript and Angular are installed:

```bash
D=.claude/skills/angular-remove-explicit-onpush
U=https://raw.githubusercontent.com/spike1292/codebakkers-web/main/apps/codebakkers/public/skills/angular-remove-explicit-onpush
mkdir -p "$D"
curl -fsSL "$U/{SKILL.md,strip-onpush.mjs}" -o "$D/#1"
node "$D/strip-onpush.mjs" .
```

curl fills `#1` with each name from the braces. Read [`strip-onpush.mjs`](https://github.com/spike1292/codebakkers-web/blob/main/apps/codebakkers/public/skills/angular-remove-explicit-onpush/strip-onpush.mjs) (about 410 lines) before you run it with `--write`, and commit first so the change is one diff. If `.claude/skills/` sits inside the repo, commit or ignore that folder first. This is [the skill file](https://github.com/spike1292/codebakkers-web/blob/main/apps/codebakkers/public/skills/angular-remove-explicit-onpush/SKILL.md), with the steps for an agent or for you:

```md
---
name: angular-remove-explicit-onpush
description: Remove the now redundant `changeDetection: ChangeDetectionStrategy.OnPush` from Angular 22+ components with a script that reads the syntax tree and keeps imports still in use, list the generators and docs that would bring it back and the deprecated `Default` lines, then turn on angular-eslint's `allowExplicitOnPush: false`. Use when a workspace is on Angular 22 or later and its components still say OnPush, or when asked to clean up change detection after the v22 update.
---

# Remove explicit OnPush

One script sits next to this file (Node 18 or newer, no dependencies of its own). It loads
TypeScript from the workspace, so run it from the workspace root. `<skill>` below is this folder.

- `node <skill>/strip-onpush.mjs <path> [<path> ...]` reads the files under the paths (`.ts`,
  `.mts`, `.cts`, `.tsx`, the generator files and the docs) and prints one line per finding: kind,
  `file:line`, the class name and a note. Nothing changes. `--json` prints the same as JSON. The
  summary goes to stderr.
- Kinds: `explicit` (an OnPush line it will remove), `eager` (an Eager or Default opt-out it
  keeps), `unknown` (it cannot tell: a variable, a spread or computed key, a spread or computed key
  before the OnPush line, a file that does not parse or cannot be read), `held` (an OnPush or `unknown` line in a held file),
  `generator` (a generator default in `nx.json`, `angular.json`, `project.json` or
  `workspace.json`, or a generator template, that adds the line to new components), `doc` (a
  `.md`, `.mdx` or `.snap` file that shows the line), `default` (every use of the deprecated
  `ChangeDetectionStrategy.Default`, so one in a decorator is listed as `eager` and `default`).
- `--write` removes every `explicit` line, with its comma, a comment at the end of that line and
  the comment lines directly above it (no blank line between), and the `ChangeDetectionStrategy` import when nothing else
  in the file uses it. It changes only `@Component` metadata. Output says `removed` instead of
  `explicit`, or `unwritten` when it could not write the file.
- `--hold <file>`: a file with one path per line, a file or a folder, relative to the current
  directory. Files under those paths keep their OnPush line. An entry that matches no scanned file
  is an error, so a typo cannot hold nothing.
- Exit 2: bad arguments, no TypeScript with the classic compiler API, Angular below 22 (read
  from `@angular/core`; `--angular <major>` overrides when it cannot be read), or a folder it
  cannot list. All of these stop the run before any write. Exit 1: `--write` left an `unknown`,
  `generator` or `unwritten` line for a person. Exit 0 otherwise.

Rules:

- Only on Angular 22 or later. Before 22, a component without the line is not OnPush.
- A library that still supports Angular below 22 keeps the line: hold its folder. A library that
  supports 22 and later only is cleaned like an app.
- This pass changes no behaviour. Leave every Eager component as it is, including the ones the v22
  migration added. Moving one to OnPush is a separate change, reviewed per component.
- Judge the result by the compiler and the tests, not by the diff.

## Steps

1. Commit or stash first, so the change is one reviewable diff.
2. Dry run over the whole workspace: `node <skill>/strip-onpush.mjs .` Read the `eager`,
   `unknown` and `default` lines.
3. List any file or folder that must keep the line in a hold file, then
   `node <skill>/strip-onpush.mjs --write --hold hold.txt .` Exit 1 means step 4 has work.
4. Fix the leftovers by hand. An `unknown`: read the value, remove an OnPush by hand, or add the
   file to the hold file. A `generator` line: drop the OnPush default or the template line. A
   `doc` line: rewrite the text. A `default`: write `Eager`.
5. Search the agent instruction files (`AGENTS.md`, `CLAUDE.md`, `.github/copilot-instructions.md`
   and the like) for a rule that says to set OnPush, and change it to "omit changeDetection".
6. Run the formatter, the type check and the tests. Run the dry run again: it must print no
   `explicit` line.
7. Turn on the lint option, so the line stays out:
   `"@angular-eslint/prefer-on-push-component-change-detection": ["error", { "allowExplicitOnPush": false }]`.
   It reports Eager components and held OnPush lines too. Keep it at `warn` while many Eager
   components from the v22 migration wait for review, turn the option off for a held folder in
   the ESLint config, and put an `eslint-disable-next-line` with the reason above a single
   component you keep.

## Limits

- It changes `@Component` only. A strategy in `TestBed.overrideComponent` or elsewhere is listed
  when it is `Default`, never changed.
- It knows `Component` and `ChangeDetectionStrategy` only when they are imported from
  `@angular/core` itself, not through a file that re-exports them.
- `generator` and `doc` match the text `ChangeDetectionStrategy.OnPush` (or
  `"changeDetection": "OnPush"` in the config files). Prose such as "use OnPush" is not found;
  step 5 covers the usual place.
- It skips dot folders except `.github`, and folders named `node_modules`, `dist`, `coverage`,
  `tmp` or `out-tsc` at any depth. It does not follow symbolic links below the given paths.
- A local variable with the name `ChangeDetectionStrategy` counts as a use, so the import stays,
  and `noUnusedLocals` then reports it. The type check in step 6 finds it.
- After `--write` the code may need the formatter: a removed item can leave a short line or a
  stray space. A comment on a removed import line stays behind.
- It does not read a base class: Angular does not inherit `changeDetection`.
```

The code in this post is MIT licensed. Copy it.
