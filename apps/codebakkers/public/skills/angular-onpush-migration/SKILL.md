---
name: angular-onpush-migration
description: Move an Angular codebase from the default (Eager) change detection to OnPush in safe batches. A static scan sorts the components, a loop switches the safe ones from the leaves up, and each hard case gets a test proven by a mutation check. Use when asked to migrate components to OnPush, or to find which components can switch.
---

# Angular OnPush migration

Two scripts sit next to this file (Node 18 or newer, no dependencies). Run them from the workspace
root. `<skill>` below is this folder.

- `node <skill>/scan.mjs` sorts every component that is not OnPush yet into `safe`, `waiting`,
  `hard` or `keep-eager`, with the reason. `--group <name>` prints only file paths, `--json` prints
  everything, `--impure a,b` names impure pipes from libraries (default: `translate`), and
  `--hold held.txt` keeps the listed files on Eager.
- `node <skill>/switch.mjs` reads file paths on stdin, sets `changeDetection:
ChangeDetectionStrategy.OnPush` and adds the import. It names and skips a file it cannot change,
  and then exits 1.

Rules:

- Never switch a `hard` component without the test in step 4. Leave `keep-eager` on Eager, and
  list those components with their reason in the merge request.
- Pass the same `--impure` and `--hold` flags to every scan.
- Only change a spec to make an OnPush run pass when the spec sets a component field directly and
  then calls `detectChanges()`. Route it through an input, a signal or a real event, and say so.
- The bulk switch (all rounds of step 2) is one commit, so step 3 can undo it with `HEAD~1`. Each
  hard case is its own commit. Keep `safe.txt`, `switched.txt` and `held.txt` out of commits.
- One merge request per library or domain, under 60 files. Shared UI libraries go first.
- Take every number you report from the scan output.

## 1. Baseline

Run the tests on a clean branch, save the output as `baseline.log`, and report the scan's counts.

## 2. Switch the safe group, then rescan

```bash
rm -f safe.txt switched.txt
while node <skill>/scan.mjs --hold held.txt --group safe > safe.txt && [ -s safe.txt ]; do
  cat safe.txt >> switched.txt
  node <skill>/switch.mjs < safe.txt || break
done
```

Each round makes the parents of the switched components safe. If `switch.mjs` stops on a file, fix
that file or add it to `held.txt`, and run the loop again. Then run the formatter on the files in
`switched.txt` (for example `npx prettier --write $(cat switched.txt)`), build, and commit.

## 3. Run the suite on both strategies

```bash
<test command> > onpush.log
git checkout HEAD~1 -- $(cat switched.txt)   # back to Eager for one run
<test command> > eager.log
git checkout HEAD -- $(cat switched.txt)     # restore the switch
```

Compare the failing tests in both logs with `baseline.log`. A test that fails only on OnPush: add
its component to `held.txt`, and put it back on Eager with every component in `switched.txt` that
contains it (`git checkout HEAD~1 -- <files>`). Amend the commit and run step 2 again.

## 4. Hard cases, one at a time

For each `hard` component, in the order the scan lists them:

1. Write a test that changes state without an input: emit on the stream, advance the timer,
   resolve the promise or set the signal. Then call `fixture.detectChanges()` and assert the DOM.
2. Run it on Eager. It must pass.
3. Switch the component, and make the state reach the template: a signal, `toSignal`, the `async`
   pipe, or `markForCheck()`. Run the test. It must pass.
4. Mutation check: undo only that fix and keep OnPush. The test must fail. If it passes, it does
   not guard the update: improve the test, or keep the component on Eager.
5. Commit the component with its test.

## Limits

Text matching, no compiler: one component per file, element selectors only, no projected content
(`<ng-content>`), no children from outside the root (`--json` lists them as `external`). It cannot
see a parent that mutates an input in place (`items.push(x)`): an OnPush child needs a new
reference. Step 3 is the net for that. When the scan is unsure, it says `hard`.
