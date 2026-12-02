#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/* global process, console */
// Sort the Angular components that are not OnPush yet into migration groups.
// Text matching, no dependencies. Node 18 or newer.
//
//   node scan.mjs                     counts and one line per component, with the reason
//   node scan.mjs --group safe        only the file paths of one group
//   node scan.mjs --json              everything, as JSON
//   --root <dir>                      where to look (default: the current directory)
//   --impure translate,other          impure pipes from libraries (default: translate)
//   --hold held.txt                   files to keep on Eager, one path per line
//   --angular 21                      the Angular major version (default: read from node_modules)
//
// Angular 22 made OnPush the default, so there a component without `changeDetection` is OnPush
// and only an explicit Eager (or the deprecated Default) is a candidate. Before 22, a component
// without `changeDetection` is Eager.

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname, relative, resolve } from "node:path";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const root = resolve(opt("root", "."));
const group = opt("group");
const holdFile = opt("hold");
const held = new Set(
  holdFile && existsSync(holdFile)
    ? readFileSync(holdFile, "utf8")
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((f) => resolve(f))
    : [],
);
function angularMajor() {
  if (opt("angular")) return Number(opt("angular"));
  const installed = join(root, "node_modules/@angular/core/package.json");
  if (existsSync(installed))
    return Number(JSON.parse(readFileSync(installed, "utf8")).version.split(".")[0]);
  const pkg = join(root, "package.json");
  const range =
    existsSync(pkg) && JSON.parse(readFileSync(pkg, "utf8")).dependencies?.["@angular/core"];
  const major = range && range.match(/\d+/);
  if (major) return Number(major[0]);
  console.error(
    "scan: Angular version unknown, treating a missing changeDetection as Eager (pass --angular)",
  );
  return 0;
}
const onPushByDefault = angularMajor() >= 22;
const SKIP = new Set(["node_modules", "dist", "coverage", "tmp", ".angular", ".nx", ".git"]);

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (/(?<!\.spec|\.d)\.ts$/.test(entry.name)) yield path;
  }
}

// Read every class once: name, base class, component metadata, template.
const classes = new Map();
const impure = new Set(opt("impure", "translate").split(",").filter(Boolean));
for (const file of walk(root)) {
  const src = readFileSync(file, "utf8");
  const pipe = src.match(/@Pipe\s*\(\s*\{[^}]*\bpure:\s*false[^}]*\}/);
  const pipeName = pipe && pipe[0].match(/\bname:\s*["'`]([\w$]+)["'`]/);
  if (pipeName && pipeName[1] !== "async") impure.add(pipeName[1]);

  const cls = src.match(/class\s+(\w+)(?:<[^>{]*>)?(?:\s+extends\s+(\w+))?/);
  if (!cls) continue;
  const info = { file, src, name: cls[1], base: cls[2], component: /@Component\s*\(/.test(src) };
  if (info.component) {
    const cd = src.match(/\bchangeDetection:\s*([^,}\n]+)/);
    const value = cd && cd[1].trim();
    info.strategy = !cd
      ? onPushByDefault
        ? "onpush"
        : "eager"
      : /^ChangeDetectionStrategy\.OnPush$/.test(value)
        ? "onpush"
        : /^ChangeDetectionStrategy\.(Eager|Default)$/.test(value)
          ? "eager"
          : "unknown";
    info.onPush = info.strategy === "onpush";
    const selector = src.match(/\bselector:\s*["'`]([^"'`]+)["'`]/);
    info.tags = selector
      ? selector[1]
          .split(",")
          .map((s) => s.trim())
          .filter((s) => /^[a-z][\w-]*$/.test(s))
      : [];
    const inline = src.match(
      /\btemplate:\s*(?:`([\s\S]*?)`|'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/,
    );
    const url = src.match(/\btemplateUrl:\s*["'`]([^"'`]+)["'`]/);
    const tplPath = url && join(dirname(file), url[1]);
    info.template = inline
      ? (inline[1] ?? inline[2] ?? inline[3])
      : tplPath && existsSync(tplPath)
        ? readFileSync(tplPath, "utf8")
        : null;
  }
  classes.set(info.name, info);
}

const byTag = new Map();
for (const c of classes.values()) for (const tag of c.tags ?? []) byTag.set(tag, c);

// The class source plus its base classes: a subscribe in a base class counts for every subclass.
function withBases(c) {
  let src = c.src;
  for (
    let base = classes.get(c.base), depth = 0;
    base && depth < 10;
    base = classes.get(base.base), depth++
  )
    src += base.src;
  return src;
}

const HARD = [
  [/\.subscribe\s*\(/, "subscribes"],
  [/\b(setTimeout|setInterval|requestAnimationFrame)\s*\(/, "uses a timer"],
  [/\.then\s*\(|\bawait\b/, "waits on a promise"],
  [/\baddEventListener\s*\(/, "adds a DOM listener"],
  [/\bget\s+\w+\s*\(\s*\)/, "has a getter"],
];
const DYNAMIC = /ViewContainerRef|createComponent\s*\(|ngComponentOutlet/i;

const results = [];
for (const c of classes.values()) {
  if (!c.component || c.onPush) continue;
  const src = withBases(c);
  const template = c.template ?? "";
  const pipes = [...template.matchAll(/(?<!\|)\|(?!\|)\s*([A-Za-z_$][\w$]*)/g)].map((m) => m[1]);
  const injected = [
    ...src.matchAll(
      /(?:(?:private|public|protected|readonly)\s+(\w+)\s*:|(\w+)\s*=\s*inject\s*\()/g,
    ),
  ].map((m) => m[1] ?? m[2]);
  const children = [...new Set([...template.matchAll(/<([a-z][\w]*-[\w-]*)/g)].map((m) => m[1]))];

  const keep = held.has(c.file) ? ["held back by hand"] : [];
  const impureUsed = pipes.filter((p) => impure.has(p));
  if (impureUsed.length) keep.push(`impure pipe: ${[...new Set(impureUsed)].join(", ")}`);
  if (DYNAMIC.test(src + template)) keep.push("loads components at runtime");
  const hard = HARD.filter(([re]) => re.test(src)).map(([, why]) => why);
  const readsService = injected.filter((name) => new RegExp(`\\b${name}\\s*\\.`).test(template));
  if (readsService.length) hard.push(`template reads service state: ${readsService.join(", ")}`);
  if (c.template === null) hard.push("template not found");
  if (c.strategy === "unknown") hard.push("changeDetection is set from an expression");
  const eagerChildren = children.filter((t) => byTag.has(t) && !byTag.get(t).onPush);
  const external = children.filter((t) => !byTag.has(t));

  const [name, reasons] = keep.length
    ? ["keep-eager", keep]
    : hard.length
      ? ["hard", hard]
      : eagerChildren.length
        ? ["waiting", [`children not OnPush: ${eagerChildren.join(", ")}`]]
        : ["safe", []];
  results.push({
    file: relative(process.cwd(), c.file),
    component: c.name,
    group: name,
    reasons,
    external,
  });
}

if (group) {
  for (const r of results) if (r.group === group) console.log(r.file);
} else if (args.includes("--json")) {
  console.log(JSON.stringify(results, null, 2));
} else {
  const order = ["safe", "waiting", "hard", "keep-eager"];
  for (const g of order) console.log(`${g}: ${results.filter((r) => r.group === g).length}`);
  for (const r of results.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group)))
    console.log(
      `${r.group.padEnd(10)} ${r.file}${r.reasons.length ? `  (${r.reasons.join("; ")})` : ""}`,
    );
}
