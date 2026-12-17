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
