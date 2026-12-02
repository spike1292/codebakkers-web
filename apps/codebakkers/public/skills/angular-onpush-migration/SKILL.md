---
name: angular-onpush-migration
description: Move an Angular codebase from Eager change detection to OnPush in safe batches. A static scan sorts the components, a loop switches the safe ones from the leaves up, and each hard case gets a test proven by a mutation check. Use when asked to migrate components to OnPush, or to find which components can switch.
---

# Angular OnPush migration

Two scripts sit next to this file (Node 18 or newer, no dependencies). Run them from the workspace
root. `<skill>` below is this folder.

- `node <skill>/scan.mjs` sorts every component that is not OnPush yet into `safe`, `waiting`,
  `hard` or `keep-eager`, with the reason. `--group <name>` prints only file paths, `--json`
  everything, `--impure a,b` names impure pipes from libraries (default: `translate`),
  `--hold held.txt` keeps the listed files on Eager, and `--angular <n>` sets the Angular major
  version (default: read from `node_modules`). From v22 OnPush is the default, so there a component
  without `changeDetection` already counts as OnPush, and an explicit `Eager` is the target.
- `node <skill>/switch.mjs` reads file paths on stdin, sets `ChangeDetectionStrategy.OnPush` and
  the import. A file it cannot change (a strategy from a variable) is named, skipped, and exits 1.

Rules:

- Never switch a `hard` component without the test in step 4. Leave `keep-eager` on Eager, and
  list those components with their reason in the merge request.
- Pass the same `--impure`, `--hold` and `--angular` flags to every scan.
- Only change a spec to make an OnPush run pass when the spec sets a component field directly and
  then calls `detectChanges()`. Route it through an input, a signal or a real event, and say so.
- The bulk switch (all rounds of step 2) is one commit, so step 3 can undo it with `HEAD~1`. Each
  hard case is its own commit. Keep `safe.txt`, `switched.txt`, `files.txt` and `held.txt` out of commits.
- One merge request per library or domain, small enough to review. Shared UI libraries go first.
- Take every number you report from the scan output.

## 1. Baseline

Run the tests on a clean branch, save the output as `baseline.log`, and report the scan's counts.

## 2. Switch the safe group, then rescan

```bash
while node <skill>/scan.mjs --hold held.txt --group safe > safe.txt && [ -s safe.txt ]; do
  cat safe.txt >> switched.txt
  node <skill>/switch.mjs < safe.txt || break
done
```

Start with an empty `switched.txt`. Each round makes the parents of the switched components safe.
If `switch.mjs` stops on a file, fix it or add it to `held.txt`, and run the loop again: it appends,
so earlier rounds stay listed. Then run the formatter on the files in
`switched.txt`, build, and commit.

## 3. Run the suite on both strategies

```bash
sort -u switched.txt > files.txt
if [ -s files.txt ]; then
  <test command> > onpush.log
  git checkout HEAD~1 --pathspec-from-file=files.txt   # back to Eager
  <test command> > eager.log
  git checkout HEAD --pathspec-from-file=files.txt     # restore
fi
```

Compare the failing tests in both logs with `baseline.log`. A test that fails only on OnPush: add
its component to `held.txt`, put it back on Eager with every switched component that contains it
(`git checkout HEAD~1 -- <files>`), amend the commit and run step 2 again.

## 4. Hard cases, one at a time

For each `hard` component: write a test that changes state without an input (emit on the stream,
resolve the promise, set the signal), then call `fixture.detectChanges()` and assert the DOM. The
tests run on Zone.js, as an app full of Eager components does (zoneless, Eager needs signals too).
It must pass on Eager. Switch the component and make the state reach the template (a signal, `toSignal`, the
`async` pipe, `markForCheck()`): it must pass. Mutation check: undo only that fix and keep OnPush.
The test must fail; if it passes, improve it or keep the component on Eager. Commit each one.

## Limits

Text matching, no compiler: one component per file, element selectors only, no projected content
(`<ng-content>`), no children from outside the root (`--json` lists them as `external`). It cannot
see a parent that mutates an input in place (`items.push(x)`): an OnPush child needs a new
reference. Step 3 is the net for that. When the scan is unsure, it says `hard`.
