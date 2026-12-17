#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/* global process, console */
// Usage: node strip-onpush.mjs [--write] [--hold <file>] [--json] [--angular <major>] <path> [<path> ...]
//
// From Angular 22, OnPush is the default change detection, so
// `changeDetection: ChangeDetectionStrategy.OnPush` in a @Component is noise.
// Without --write this lists every such line. With --write it removes them, and the
// ChangeDetectionStrategy import when nothing else in the file uses it. Only @Component
// metadata changes: TestBed overrides, Eager components and other code stay as they are.
// It also lists what it does not change: generator defaults and templates that would add the
// line back, docs and snapshots that show it, and the deprecated ChangeDetectionStrategy.Default.
// TypeScript (the classic compiler API, 5.x or 6.x) is loaded from the current directory.
// Exit 0: done. Exit 1: with --write, a line is left for a person (unknown, generator,
// unwritten). Exit 2: bad input.
import { readFileSync, writeFileSync, readdirSync, statSync, lstatSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, resolve, basename, sep } from "node:path";

const USAGE =
  "usage: strip-onpush.mjs [--write] [--hold <file>] [--json] [--angular <major>] <path>...";
const fail = (msg) => {
  console.error(`strip-onpush: ${msg}`);
  process.exit(2);
};
process.on("uncaughtException", (e) => fail(e.message));

const args = process.argv.slice(2);
const opts = { write: false, json: false, hold: new Set(), angular: null, paths: [] };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--write") opts.write = true;
  else if (a === "--json") opts.json = true;
  else if (a === "--hold" || a === "--angular") {
    const v = args[++i];
    if (v === undefined || v.startsWith("--")) fail(`${a} needs a value`);
    if (a === "--angular") {
      opts.angular = Number(v);
      if (!Number.isInteger(opts.angular))
        fail(`--angular needs a major version number, got "${v}"`);
    } else {
      let list = "";
      try {
        list = readFileSync(v, "utf8");
      } catch (e) {
        fail(`cannot read hold file ${v} (${e.code || e.message})`);
      }
      for (const line of list.split(/\r?\n/)) if (line.trim()) opts.hold.add(resolve(line.trim()));
    }
  } else if (a.startsWith("-")) fail(`unknown flag ${a}`);
  else opts.paths.push(a);
}
if (!opts.paths.length) fail(USAGE);

const req = createRequire(join(process.cwd(), "noop.js"));
let ts;
try {
  ts = req("typescript");
} catch {
  fail("no typescript in this project; run it from the workspace root");
}
if (typeof ts.createSourceFile !== "function") {
  fail(`typescript ${ts.version} has no classic compiler API; use the 6.x your Angular build uses`);
}
let major = opts.angular;
if (major === null) {
  try {
    major = Number(req("@angular/core/package.json").version.split(".")[0]);
  } catch {
    fail("cannot read @angular/core; pass --angular <major>");
  }
}
if (!(major >= 22)) {
  fail(
    `Angular ${major}: OnPush is the default only from 22; removing the line would make these components Eager`,
  );
}

const SKIP = new Set(["node_modules", "dist", "coverage", "tmp", "out-tsc"]);
const CONFIGS = new Set(["nx.json", "angular.json", "project.json", "workspace.json"]);
const TEMPLATE = /\.template$|__tpl__|__tmpl__|__template__/;
const DOCS = /\.(md|mdx|snap)$/;
const CODE = /\.[mc]?tsx?$/;
const DECL = /\.d\.[mc]?ts$/;
const files = new Set();
// Symbolic links below the given paths are not followed, so a link loop cannot hang the walk.
const walk = (p, top) => {
  const st = top ? statSync(p) : lstatSync(p);
  if (st.isDirectory()) {
    for (const e of readdirSync(p)) {
      if ((!e.startsWith(".") || e === ".github") && !SKIP.has(e)) walk(join(p, e), false);
    }
  } else if (st.isFile()) files.add(resolve(p));
};
for (const p of opts.paths) {
  if (!existsSync(p)) fail(`no such path: ${p}`);
  walk(p, true);
}
const under = (file, h) => file === h || file.startsWith(h + sep);
for (const h of opts.hold) {
  if (![...files].some((f) => under(f, h)))
    fail(`hold entry matches no scanned file: ${relative(process.cwd(), h)}`);
}
const isHeld = (file) => [...opts.hold].some((h) => under(file, h));

const results = [];
const add = (kind, file, text, pos, name, note = "") => {
  const line = text.slice(0, pos).split("\n").length;
  results.push({ kind, file: relative(process.cwd(), file), line, name, note });
};

// Remove one item of a comma list (object properties, import specifiers) and its comma.
// An item alone on its line goes with the whole line, a comment at the end of that line, and the
// comment lines directly above it (up to a blank line). Comments of other items stay.
const lineStart = (text, pos) => text.lastIndexOf("\n", pos - 1) + 1;
const blank = (s) => /^[ \t]*$/.test(s);
const cut = (text, node, list) => {
  const start = node.getStart();
  const end = node.getEnd();
  const i = list.indexOf(node);
  const m = text.slice(end).match(/^[ \t]*(,?)[ \t]*/);
  const hadComma = m[1] === ",";
  const afterEnd = end + m[0].length;
  const rest = text.slice(afterEnd).match(/^(\/\/[^\n]*|\/\*[^\n]*?\*\/[ \t]*)?(\r?\n|$)/);
  let top = start;
  const comments = ts.getLeadingCommentRanges(text, node.getFullStart()) || [];
  for (let k = comments.length - 1; k >= 0; k--) {
    const c = comments[k];
    const gap = text.slice(c.end, top);
    if (blank(gap)) top = c.pos;
    else if (/^[ \t]*\r?\n[ \t]*$/.test(gap) && blank(text.slice(lineStart(text, c.pos), c.pos)))
      top = c.pos;
    else break;
  }
  const from = lineStart(text, top);
  if (blank(text.slice(from, top)) && rest) {
    const ranges = [[from, afterEnd + rest[0].length]];
    const prevEnd = i > 0 ? list[i - 1].getEnd() : -1;
    // last item without a trailing comma: drop the comma after the previous item
    if (!hadComma && i === list.length - 1 && prevEnd >= 0 && text[prevEnd] === ",") {
      ranges.push([prevEnd, prevEnd + 1]);
    }
    return ranges;
  }
  if (hadComma) return [[start, afterEnd]];
  if (i > 0) {
    const prevEnd = list[i - 1].getEnd();
    if (/^\s*,\s*$/.test(text.slice(prevEnd, start))) return [[prevEnd, end]];
  }
  // a comma that stays behind is a legal trailing comma; the formatter tidies it
  return [[start, end]];
};
const apply = (text, ranges) => {
  ranges.sort((a, b) => b[0] - a[0]);
  for (const [s, e] of ranges) text = text.slice(0, s) + text.slice(e);
  return text;
};

const core = (sf) => {
  const names = { component: new Set(), cds: new Set(), ns: new Set(), specs: [] };
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || st.moduleSpecifier.text !== "@angular/core") continue;
    const b = st.importClause?.namedBindings;
    if (!b) continue;
    if (ts.isNamespaceImport(b)) names.ns.add(b.name.text);
    else
      for (const el of b.elements) {
        const orig = (el.propertyName || el.name).text;
        if (orig === "Component") names.component.add(el.name.text);
        if (orig === "ChangeDetectionStrategy") {
          names.cds.add(el.name.text);
          names.specs.push({ el, decl: st, list: [...b.elements] });
        }
      }
  }
  return names;
};
const isCds = (e, n) =>
  (ts.isIdentifier(e) && n.cds.has(e.text)) ||
  (ts.isPropertyAccessExpression(e) &&
    ts.isIdentifier(e.expression) &&
    n.ns.has(e.expression.text) &&
    e.name.text === "ChangeDetectionStrategy");
const isComponent = (e, n) =>
  (ts.isIdentifier(e) && n.component.has(e.text)) ||
  (ts.isPropertyAccessExpression(e) &&
    ts.isIdentifier(e.expression) &&
    n.ns.has(e.expression.text) &&
    e.name.text === "Component");
// an identifier in a name slot (`x.Name`, `{ Name: 1 }`, a member name) is not a use of the import
const isNameSlot = (node) => {
  const p = node.parent;
  if (ts.isImportSpecifier(p)) return true;
  if (ts.isPropertyAccessExpression(p)) return p.name === node;
  return (
    (ts.isBindingElement(p) && p.propertyName === node) ||
    (p.name === node &&
      (ts.isPropertyAssignment(p) ||
        ts.isPropertyDeclaration(p) ||
        ts.isMethodDeclaration(p) ||
        ts.isPropertySignature(p) ||
        ts.isMethodSignature(p) ||
        ts.isGetAccessorDeclaration(p) ||
        ts.isSetAccessorDeclaration(p) ||
        ts.isEnumMember(p)))
  );
};
// a file that cannot be read is listed and skipped, so a run that already wrote files still ends with its list
const read = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch (e) {
    add("unknown", file, "", 0, "", `cannot read (${e.code ?? e.message}); not changed`);
    return null;
  }
};

for (const file of files) {
  const name = basename(file);
  if (CONFIGS.has(name) || TEMPLATE.test(name)) {
    const text = read(file);
    if (text === null) continue;
    const re = CONFIGS.has(name)
      ? /"changeDetection"\s*:\s*"OnPush"/g
      : /ChangeDetectionStrategy\.OnPush/g;
    for (const m of text.matchAll(re)) {
      add(
        "generator",
        file,
        text,
        m.index,
        "",
        "adds the line back to new components; change by hand",
      );
    }
    continue;
  }
  if (DOCS.test(name)) {
    const text = read(file);
    if (text === null) continue;
    for (const m of text.matchAll(/ChangeDetectionStrategy\.OnPush/g)) {
      add("doc", file, text, m.index, "", "shows the line; check the text by hand");
    }
    continue;
  }
  if (!CODE.test(name) || DECL.test(name)) continue;
  const text = read(file);
  if (text === null || !text.includes("@angular/core")) continue;
  const held = isHeld(file);
  const kind = (k) => (held ? "held" : k);
  const sf = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    name.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  if (sf.parseDiagnostics?.length) {
    add(
      kind("unknown"),
      file,
      text,
      sf.parseDiagnostics[0].start || 0,
      "",
      "does not parse; not changed",
    );
    continue;
  }
  const n = core(sf);
  const ranges = [];
  const mark = results.length;
  const visit = (node) => {
    if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === "Default" &&
      isCds(node.expression, n)
    ) {
      add("default", file, text, node.getStart(), "", "deprecated alias of Eager; write Eager");
    }
    if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      const cls = node.name?.text || "(anonymous)";
      for (const d of ts.getDecorators?.(node) || []) {
        const call = d.expression;
        if (!ts.isCallExpression(call) || !isComponent(call.expression, n)) continue;
        const arg = call.arguments[0];
        if (!arg || !ts.isObjectLiteralExpression(arg)) {
          add(kind("unknown"), file, text, d.getStart(), cls, "metadata is not an object literal");
          continue;
        }
        const props = [...arg.properties];
        const at = props.findIndex(
          (q) =>
            q.name &&
            !ts.isComputedPropertyName(q.name) &&
            (q.name.text ?? q.name.escapedText) === "changeDetection",
        );
        const p = props[at];
        if (!p) {
          if (
            props.some(
              (q) => ts.isSpreadAssignment(q) || (q.name && ts.isComputedPropertyName(q.name)),
            )
          ) {
            add(
              kind("unknown"),
              file,
              text,
              d.getStart(),
              cls,
              "spread or computed key in metadata",
            );
          }
          continue;
        }
        const v = ts.isPropertyAssignment(p) ? p.initializer : null;
        const member =
          v && ts.isPropertyAccessExpression(v) && isCds(v.expression, n) ? v.name.text : null;
        if (member === "OnPush") {
          if (held) add("held", file, text, p.getStart(), cls);
          else if (
            props
              .slice(0, at)
              .some(
                (q) => ts.isSpreadAssignment(q) || (q.name && ts.isComputedPropertyName(q.name)),
              )
          ) {
            // a spread or computed key before the line may set Eager; removing the line would let it through
            add(
              "unknown",
              file,
              text,
              p.getStart(),
              cls,
              "spread or computed key before changeDetection; not changed",
            );
          } else {
            add(opts.write ? "removed" : "explicit", file, text, p.getStart(), cls);
            ranges.push(...cut(text, p, props));
          }
        } else if (member === "Eager" || member === "Default") {
          add("eager", file, text, p.getStart(), cls, "kept: this one opts out of OnPush");
        } else {
          add(
            kind("unknown"),
            file,
            text,
            p.getStart(),
            cls,
            "changeDetection is not a ChangeDetectionStrategy member",
          );
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  if (!ranges.length || !opts.write) continue;
  let out = apply(text, ranges);
  // drop the ChangeDetectionStrategy import when nothing else uses it
  const sf2 = ts.createSourceFile(
    file,
    out,
    ts.ScriptTarget.Latest,
    true,
    name.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const n2 = core(sf2);
  const used = new Set();
  const scan = (node) => {
    if (ts.isIdentifier(node) && n2.cds.has(node.text) && !isNameSlot(node)) used.add(node.text);
    ts.forEachChild(node, scan);
  };
  scan(sf2);
  const imp = [];
  for (const s of n2.specs) {
    if (used.has(s.el.name.text)) continue;
    if (s.list.length > 1 || s.decl.importClause.name) imp.push(...cut(out, s.el, s.list));
    else
      imp.push([
        s.decl.getStart(),
        s.decl.getEnd() + (out.slice(s.decl.getEnd()).match(/^[ \t]*\r?\n/)?.[0].length || 0),
      ]);
  }
  out = apply(out, imp);
  try {
    writeFileSync(file, out);
  } catch (e) {
    for (const r of results.slice(mark)) {
      if (r.kind === "removed")
        Object.assign(r, { kind: "unwritten", note: `not written: ${e.code || e.message}` });
    }
  }
}

if (opts.json) console.log(JSON.stringify(results, null, 2));
else
  for (const r of results) {
    console.log(
      `${r.kind.padEnd(9)} ${r.file}:${r.line}  ${r.name}${r.note ? `  (${r.note})` : ""}`,
    );
  }
const count = (k) => results.filter((r) => r.kind === k).length;
const changed = count(opts.write ? "removed" : "explicit");
console.error(
  `${changed} explicit OnPush ${opts.write ? "removed" : "found"}, ${count("eager")} Eager kept, ` +
    `${count("held")} held, ${count("unknown")} unknown, ${count("generator")} generator, ` +
    `${count("doc")} doc, ${count("default")} Default` +
    (count("unwritten") ? `, ${count("unwritten")} unwritten` : ""),
);
const leftover = count("unknown") + count("generator") + count("unwritten");
process.exit(opts.write && leftover ? 1 : 0);
