#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/* global process, console */
// Switch each component file read from stdin to OnPush and add the import.
// Exits 1 when a file could not be changed, so a loop around it cannot spin forever.
//
//   node scan.mjs --group safe | node switch.mjs

import { readFileSync, writeFileSync } from "node:fs";

const files = readFileSync(0, "utf8")
  .split("\n")
  .map((l) => l.trim())
  .filter(Boolean);
let failed = 0;

for (const file of files) {
  let src = readFileSync(file, "utf8");
  if (/\bchangeDetection:\s*ChangeDetectionStrategy\.OnPush\b/.test(src)) continue;

  const cd = src.match(/\bchangeDetection:\s*([^,}\n]+)/);
  if (cd && !/^ChangeDetectionStrategy\.(Eager|Default)$/.test(cd[1].trim())) {
    console.error(`skipped ${file}: changeDetection is "${cd[1].trim()}", change it by hand`);
    failed++;
    continue;
  } else if (cd) {
    src = src.replace(cd[0], "changeDetection: ChangeDetectionStrategy.OnPush");
  } else if (/@Component\s*\(\s*\{/.test(src)) {
    src = src.replace(
      /@Component\s*\(\s*\{/,
      "$&\n  changeDetection: ChangeDetectionStrategy.OnPush,",
    );
  } else {
    console.error(`skipped ${file}: no @Component({ found`);
    failed++;
    continue;
  }

  const core = src.match(/import\s*\{([^}]*)\}\s*from\s*["']@angular\/core["']/);
  if (!core) {
    console.error(`skipped ${file}: no import from @angular/core`);
    failed++;
    continue;
  }
  if (!/\bChangeDetectionStrategy\b/.test(core[1])) {
    const names = core[1].trim().replace(/,$/, "");
    src = src.replace(core[0], core[0].replace(core[1], ` ${names}, ChangeDetectionStrategy `));
  }

  writeFileSync(file, src);
  console.log(`switched ${file}`);
}

process.exit(failed ? 1 : 0);
