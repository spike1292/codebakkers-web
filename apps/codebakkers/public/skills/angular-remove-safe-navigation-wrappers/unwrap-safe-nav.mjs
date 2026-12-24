#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/* global process, console */
// Usage: node unwrap-safe-nav.mjs [--write] [--rest] [--hold <file>] [--json] <path> [<path> ...]
//
// From Angular 22, `a?.b` in a template gives undefined when `a` is missing; before, it gave null.
// `ng update` wraps many of these expressions in $safeNavigationMigration(...) to keep null.
// This lists every wrapper with what may replace it, and the unwrapped expressions whose result
// changed. It reads inline templates, templateUrl files and host bindings.
//   unwrap   null and undefined end the same here: the wrapper can go
//   nullish  a DOM property that tells them apart: becomes `a?.b ?? null`
//   review   your code or a strict check receives the value: a person decides
//   changed  not wrapped, but the result is different since Angular 22: a person decides
//   unknown  the script cannot read or edit this one
// --write applies unwrap and nullish. --rest (with --write) also turns review into `?? null`.
// --hold names a file with one path per line; nothing in those files or folders is changed.
// @angular/compiler (22 or newer) and TypeScript are loaded from the current directory.
// Exit 0: done. Exit 1: with --write, a wrapper is left. Exit 2: bad input, nothing changed.
import { TextDecoder } from "node:util";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { realpathSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const fail = (msg) => {
  console.error(`unwrap-safe-nav: ${msg}`);
  process.exit(2);
};
process.on("uncaughtException", (e) => fail(e.message));

const args = process.argv.slice(2);
const opts = { write: false, rest: false, json: false, hold: new Set(), paths: [] };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--write" || a === "--rest" || a === "--json") opts[a.slice(2)] = true;
  else if (a === "--hold") {
    const v = args[++i];
    if (v === undefined || v.startsWith("--")) fail("--hold needs a file");
    if (!existsSync(v)) fail(`cannot read hold file ${v}`);
    for (const line of readFileSync(v, "utf8").split(/\r?\n/))
      if (line.trim()) opts.hold.add(line.trim());
  } else if (a.startsWith("-")) fail(`unknown flag ${a}`);
  else opts.paths.push(a);
}
if (!opts.paths.length)
  fail("usage: unwrap-safe-nav.mjs [--write] [--rest] [--hold <file>] [--json] <path>...");
if (opts.rest && !opts.write) fail("--rest works only with --write");

const req = createRequire(join(process.cwd(), "noop.js"));
const load = (name) => {
  try {
    return req(name);
  } catch {
    return fail(`cannot load ${name}; run this from the workspace root`);
  }
};
const major = Number(load("@angular/compiler/package.json").version.split(".")[0]);
if (!(major >= 22)) fail(`Angular ${major}: templates still give null here; update to 22 first`);
const ts = load("typescript");
if (typeof ts.createSourceFile !== "function")
  fail(`typescript ${ts.version} has no classic compiler API; use the version your build uses`);
const ng = await import(pathToFileURL(req.resolve("@angular/compiler")).href);

// ---- What each place does with null and undefined ----
// Measured on Angular 22.3 in Chromium and WebKit, and in domino (server rendering). For href,
// src, action and innerHTML it holds because Angular sanitizes the value first.

const SAME_ANY = /^(hidden|inert|tabIndex|innerHTML|textContent|aria-.+|aria[A-Z].*)$/;
const SAME = {
  a: ["href"],
  area: ["href"],
  audio: ["autoplay", "controls", "loop", "muted"],
  button: ["disabled"],
  canvas: ["width", "height"],
  details: ["open"],
  fieldset: ["disabled"],
  form: ["action"],
  iframe: ["src"],
  img: ["src", "width", "height"],
  input: ["checked", "disabled", "indeterminate", "maxLength", "minLength", "multiple", "readOnly"],
  ol: ["start"],
  optgroup: ["disabled"],
  option: ["disabled", "selected"],
  select: ["disabled", "multiple", "required"],
  td: ["colSpan", "rowSpan"],
  textarea: ["disabled", "maxLength", "minLength", "readOnly", "required"],
  th: ["colSpan", "rowSpan"],
  video: ["autoplay", "controls", "loop", "muted", "src", "width", "height"],
};
SAME.input.push("required");
const THROWS = {
  progress: ["value", "max"],
  meter: ["value", "min", "max", "low", "high", "optimum"],
};
const EMPTY = { input: ["value"], textarea: ["value"] };
const SAME_DIRECTIVE = new Set(["ngIf", "ngForOf", "ngTemplateOutlet"]);
// Pipes from @angular/common: for each input (0 is the value) the ones that tell them apart.
const PIPES = { date: [], number: [], percent: [], uppercase: [], lowercase: [], titlecase: [] };
Object.assign(PIPES, { async: [], keyvalue: [1], currency: [1, 2], slice: [2], json: [0] });
Object.assign(PIPES, { i18nSelect: [1], i18nPlural: [1] });

const registry = new ng.DomElementSchemaRegistry();
const SAFE = { kind: "unwrap", note: "" };
const review = (note) => ({ kind: "review", note });
const STYLING = { ...SAFE, map: true }; // also takes an object, where both leave the entry out
const told = (note) => ({ kind: "review", note, told: true });
const property = (tag, raw) => {
  const name = registry.getMappedPropName(raw);
  if (SAME_ANY.test(name) || SAME[tag]?.includes(name)) return SAFE;
  if (THROWS[tag]?.includes(name)) return { kind: "nullish", note: "undefined throws here" };
  if (EMPTY[tag]?.includes(name) || name === "innerText")
    return { kind: "nullish", note: 'undefined shows the text "undefined"' };
  if (tag && !registry.hasProperty(tag, name, [])) return review(`input ${raw}`);
  return { kind: "nullish", note: `[${raw}] may already print "null"; see SKILL.md` };
};

// ---- Files ----

const SKIP = new Set(["node_modules", "dist", "coverage", "tmp", "out-tsc"]);
const files = new Set();
const walk = (p, top) => {
  const st = top ? statSync(p) : lstatSync(p); // links below the given paths are not followed
  if (st.isDirectory()) {
    for (const e of readdirSync(p)) if (!e.startsWith(".") && !SKIP.has(e)) walk(join(p, e), false);
  } else if (st.isFile() && /(\.[mc]?ts|\.html|\.svg)$/.test(p) && !/\.d\.[mc]?ts$/.test(p))
    files.add(p);
};
for (const p of opts.paths) {
  if (!existsSync(p)) fail(`no such path: ${p}`);
  walk(realpathSync(p), true);
}
const holds = [...opts.hold].map((h) => {
  const real = existsSync(h) ? realpathSync(h) : resolve(h);
  const held = (file) => file === real || file.startsWith(real + sep);
  if (![...files].some(held)) fail(`hold entry matches no scanned file: ${h}`);
  return held;
});

const MARK = "$safeNavigationMigration";
const results = [];
const seen = new Map(); // "file:position" -> result, so one place is reported once
const edits = new Map(); // file -> Map of start position -> edit
const CARE = { unwrap: 0, nullish: 1, changed: 1, review: 2, unknown: 3 };
const report = (kind, file, pos, code, note, edit) => {
  const wrapper = kind !== "changed" && code.startsWith(MARK);
  if (wrapper && notUtf8.has(file)) [kind, note, edit] = ["unknown", "the file is not UTF-8", null];
  const key = `${file}:${pos}:${code.length}`;
  const old = seen.get(key);
  // Seen twice (a two-way binding is an input and an event): keep the careful answer.
  if (old && CARE[old.kind] >= CARE[kind]) return;
  const before = read(file).slice(0, pos).split("\n");
  const at = { line: before.length, column: before[before.length - 1].length + 1 };
  const r = old ?? { kind, file: relative(process.cwd(), file), ...at, note, code, wrapper };
  Object.assign(r, { kind, note });
  if (!old) results.push(r);
  seen.set(key, r);
  if (!wrapper) return;
  if (!edits.has(file)) edits.set(file, new Map());
  if (edit) edits.get(file).set(pos, { ...edit, r });
  else edits.get(file).delete(pos);
};
const texts = new Map();
const notUtf8 = new Set(); // these are read, but never written
const decode = (bytes, encoding) =>
  new TextDecoder(encoding, { fatal: encoding === "utf-8", ignoreBOM: true }).decode(bytes);
const read = (f) => {
  if (texts.has(f)) return texts.get(f);
  const bytes = readFileSync(f);
  let text;
  try {
    text = decode(bytes, "utf-8");
  } catch {
    notUtf8.add(f);
    const bom = bytes.subarray(0, 2).toString("hex");
    text = decode(bytes, { fffe: "utf-16le", feff: "utf-16be" }[bom] ?? "latin1");
  }
  texts.set(f, text);
  return text;
};

// ---- Components, directives and pipes in the scanned files ----

const templates = new Map(); // one { file, text, offset } per external or inline template
const outside = new Set(); // templates of scanned components that are not under the given paths
const hosts = [];
const directives = [];
const classes = new Map(); // class name -> its inputs, and where it gets more of them
const ownPipes = new Set();

const peelTs = (n) =>
  n &&
  (ts.isAsExpression(n) ||
    ts.isParenthesizedExpression(n) ||
    ts.isNonNullExpression(n) ||
    ts.isSatisfiesExpression(n) ||
    ts.isTypeAssertionExpression(n))
    ? peelTs(n.expression)
    : n;
// The value of a name when it is a `const` at the top of the same file.
const follow = (node) => {
  const n = peelTs(node);
  if (!n || !ts.isIdentifier(n)) return n;
  for (const st of n.getSourceFile().statements)
    if (ts.isVariableStatement(st) && st.declarationList.flags & ts.NodeFlags.Const)
      for (const d of st.declarationList.declarations)
        if (d.name.getText() === n.text && d.initializer) return peelTs(d.initializer);
  return n;
};
// The text of a string in the source, or undefined when only running the code would tell.
const str = (node) => {
  const n = follow(node);
  if (n && ts.isStringLiteralLike(n)) return n.text;
  if (!n || !ts.isBinaryExpression(n) || n.operatorToken.kind !== ts.SyntaxKind.PlusToken)
    return undefined;
  const [a, b] = [str(n.left), str(n.right)];
  return a === undefined || b === undefined ? undefined : a + b;
};
const keyOf = (n) => (n && (ts.isIdentifier(n) || ts.isStringLiteralLike(n)) ? n.text : undefined);
const isPlain = (p) => ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p);
const prop = (obj, name) => {
  const p = obj.properties.find((q) => isPlain(q) && keyOf(q.name) === name);
  return p && (p.initializer ?? p.name);
};
// What a name from @angular/core is called there: `Input` for `In` after `import { Input as In }`.
const coreName = (n) => {
  if (ts.isPropertyAccessExpression(n))
    return n.name.text === "required" ? `${coreName(n.expression)}.required` : n.name.text;
  if (!ts.isIdentifier(n)) return "";
  return imported(n)?.name ?? n.text;
};
const imported = (id) => {
  for (const st of id.getSourceFile().statements) {
    if (!ts.isImportDeclaration(st)) continue;
    if (st.importClause?.name?.text === id.text)
      return { name: "default", from: st.moduleSpecifier.text };
    const named = st.importClause?.namedBindings;
    if (!named || !ts.isNamedImports(named)) continue;
    const spec = named.elements.find((e) => e.name.text === id.text);
    if (spec) return { name: (spec.propertyName ?? spec.name).text, from: st.moduleSpecifier.text };
  }
  return undefined;
};
// The compiler options of the workspace, for its path aliases.
const paths = () => {
  const file = ["tsconfig.base.json", "tsconfig.json"].find((f) => existsSync(f));
  const { config } = file ? ts.readConfigFile(file, ts.sys.readFile) : {};
  const host = { ...ts.sys, readDirectory: () => [] };
  const { options } = ts.parseJsonConfigFileContent(config ?? {}, host, process.cwd());
  return { ...options, moduleResolution: ts.ModuleResolutionKind.Bundler };
};
let pathOptions;
// True when a base class comes from a file or package that was not scanned.
const isForeign = (id) => {
  const from = imported(id)?.from;
  if (!from) return false;
  pathOptions ??= paths();
  const { resolvedModule } = ts.resolveModuleName(
    from,
    id.getSourceFile().fileName,
    pathOptions,
    ts.sys,
  );
  return !resolvedModule || !files.has(realpathSync(resolvedModule.resolvedFileName));
};

// `open` means: there can be inputs that this script cannot name.
const inputsOf = (cls, meta) => {
  const own = { inputs: new Set(), open: false, parents: [], names: [] };
  const add = (name) => (name === undefined ? (own.open = true) : own.inputs.add(name.trim()));
  const list = (node, each) => {
    const n = follow(node);
    if (!n) return;
    if (!ts.isArrayLiteralExpression(n)) return (own.open = true);
    n.elements.forEach(each);
  };
  const byAlias = (e) => add(str(e)?.split(":").pop());
  if (meta && !meta.properties.every(isPlain)) own.open = true;
  if (meta) {
    list(prop(meta, "inputs"), (e) => {
      if (!ts.isObjectLiteralExpression(e)) return byAlias(e);
      add(str(prop(e, "alias") ?? prop(e, "name")));
    });
    list(prop(meta, "hostDirectives"), (e) => {
      const d = follow(e);
      if (ts.isIdentifier(d)) own.names.push(d.text);
      else if (!ts.isObjectLiteralExpression(d) || !d.properties.every(isPlain)) own.open = true;
      else list(prop(d, "inputs"), byAlias);
    });
  }
  for (const h of cls.heritageClauses ?? []) {
    if (h.token !== ts.SyntaxKind.ExtendsKeyword) continue;
    const base = h.types[0]?.expression;
    if (!base || !ts.isIdentifier(base) || isForeign(base)) own.open = true;
    else own.parents.push(imported(base)?.name ?? base.text);
  }
  const alias = (arg, name) => {
    const a = follow(arg);
    if (!a) return name;
    if (!ts.isObjectLiteralExpression(a)) return str(a);
    return prop(a, "alias") ? str(prop(a, "alias")) : name;
  };
  for (const m of cls.members) {
    const name = keyOf(m.name);
    if (!name) continue;
    for (const d of (ts.canHaveDecorators(m) && ts.getDecorators(m)) || [])
      if (ts.isCallExpression(d.expression) && coreName(d.expression.expression) === "Input")
        add(alias(d.expression.arguments[0], name));
    const call = ts.isPropertyDeclaration(m) && peelTs(m.initializer);
    if (!call || !ts.isCallExpression(call)) continue;
    const callee = coreName(call.expression);
    if (/^(input|model)$/.test(callee)) add(alias(call.arguments[1], name));
    else if (/^(input|model)\.required$/.test(callee)) add(alias(call.arguments[0], name));
  }
  return own;
};
const literal = (node, what) => {
  if (!node) return null;
  const n = follow(node);
  const file = n.getSourceFile().fileName;
  const text = n.getText();
  if (ts.isStringLiteralLike(n) && !text.includes("\\"))
    return { file, text: text.slice(1, -1), offset: n.getStart() + 1 };
  if (text.includes("?.") && !text.includes(MARK))
    report("unknown", file, n.getStart(), what, "not a plain string without escapes");
  return null;
};
const templateUrl = (file, node) => {
  const url = str(node);
  if (url === undefined)
    return report("unknown", file, node.getStart(), "templateUrl", "not a plain string");
  const path = resolve(dirname(file), url);
  if (!existsSync(path)) return report("unknown", file, node.getStart(), url, "no such file");
  const html = realpathSync(path);
  if (files.has(html)) templates.set(html, { file: html, text: read(html), offset: 0 });
  else outside.add(html);
};
const component = (cls, kind, meta, file) => {
  const css = prop(meta, "selector");
  const selector = str(css);
  const parsed = selector ? ng.CssSelector.parse(selector) : [];
  if (css || !meta.properties.every(isPlain))
    directives.push({ css: selector === undefined ? null : parsed, cls });
  const host = follow(prop(meta, "host"));
  if (host && ts.isObjectLiteralExpression(host))
    for (const p of host.properties) {
      if (!ts.isPropertyAssignment(p) || !/^[[(]/.test(keyOf(p.name) ?? "")) continue;
      const t = literal(p.initializer, "host binding");
      const tag = parsed.length === 1 && kind === "Directive" ? parsed[0].element : null;
      if (t) hosts.push({ ...t, key: p.name.text, tag });
    }
  if (prop(meta, "templateUrl")) templateUrl(file, prop(meta, "templateUrl"));
  const inline = literal(prop(meta, "template"), "inline template");
  if (inline) templates.set(`${inline.file}:${inline.offset}`, inline);
};
const strings = new Map(); // ts file -> [start, end] of each string that holds a wrapper
for (const file of files) {
  if (/\.(html|svg)$/.test(file)) continue;
  const text = read(file);
  const marked = text.includes(MARK);
  const uses = /\b(Component|Directive|Pipe|Input|input|model)\b|\* as /.test(text);
  if (!marked && !(uses && text.includes("@angular/core"))) continue;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const visit = (node) => {
    ts.forEachChild(node, visit);
    if (marked && (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)))
      strings.set(file, [...(strings.get(file) ?? []), [node.getStart(), node.end]]);
    if (!ts.isClassLike(node)) return;
    let own = null;
    for (const d of ts.getDecorators(node) ?? []) {
      if (!ts.isCallExpression(d.expression)) continue;
      const kind = coreName(d.expression.expression);
      const meta = follow(d.expression.arguments[0]);
      if (!/^(Component|Directive|Pipe)$/.test(kind) || !meta) continue;
      if (!ts.isObjectLiteralExpression(meta)) {
        if (kind === "Pipe") continue;
        own = { ...inputsOf(node, null), open: true };
        directives.push({ css: null, cls: own });
        continue;
      }
      if (kind === "Pipe") {
        ownPipes.add(str(prop(meta, "name")));
        continue;
      }
      own = inputsOf(node, meta);
      component(own, kind, meta, file);
    }
    own ??= inputsOf(node, null);
    const name = node.name?.text;
    if (name) classes.set(name, [...(classes.get(name) ?? []), own]);
  };
  visit(sf);
}
// Add what a class inherits. A base class that was not scanned can have any input.
const resolveInputs = (own, done = new Set()) => {
  // A host directive that is only a name gives no inputs, if that name is a class.
  const open = own.open || own.names.some((n) => !classes.has(n));
  const all = { inputs: new Set(own.inputs), open };
  for (const parent of own.parents) {
    if (done.has(parent)) continue;
    done.add(parent);
    if (!classes.has(parent)) all.open = true;
    for (const c of classes.get(parent) ?? []) {
      const more = resolveInputs(c, done);
      more.inputs.forEach((i) => all.inputs.add(i));
      all.open ||= more.open;
    }
  }
  return all;
};
const matcher = new ng.SelectorMatcher();
const anywhere = { inputs: new Set(), open: false }; // directives with a selector we cannot read
for (const { css, cls } of directives) {
  const all = resolveInputs(cls);
  if (css) matcher.addSelectables(css, all);
  else {
    all.inputs.forEach((i) => anywhere.inputs.add(i));
    anywhere.open ||= all.open;
  }
}

// ---- One expression: follow each value to the place that receives it ----

const isMark = (n) =>
  n instanceof ng.Call && n.receiver instanceof ng.PropertyRead && n.receiver.name === MARK;
const peel = (n) =>
  n instanceof ng.NonNullAssert || n instanceof ng.ParenthesizedExpression ? peel(n.expression) : n;
const isSafe = (n) =>
  n instanceof ng.SafePropertyRead || n instanceof ng.SafeKeyedRead || n instanceof ng.SafeCall;
const isChain = (n) =>
  isSafe(n) ||
  ((n instanceof ng.PropertyRead || n instanceof ng.KeyedRead || n instanceof ng.Call) &&
    isChain(n.receiver)) ||
  (n instanceof ng.NonNullAssert && isChain(n.expression));
// True when an unwrapped ?. can be the value of this expression.
const bare = (node) => {
  const n = peel(node);
  if (isMark(n)) return false;
  if (n instanceof ng.Conditional) return bare(n.trueExp) || bare(n.falseExp);
  if (n instanceof ng.Binary && n.operation === "&&") return bare(n.left) || bare(n.right);
  if (n instanceof ng.Binary && /^(\|\||\?\?)$/.test(n.operation)) return bare(n.right);
  return isChain(n);
};
// `null < 5` counts null as 0; `undefined < 5` is false. So they differ only when null gives true.
const COMPARE = { "<": (a, b) => a < b, ">": (a, b) => a > b };
Object.assign(COMPARE, { "<=": (a, b) => a <= b, ">=": (a, b) => a >= b });
const sameCompare = (n) => {
  const value = (side) => {
    const m = peel(side);
    if (m instanceof ng.LiteralPrimitive && !isNullish(m)) return m.value;
    const minus = m instanceof ng.Unary && m.operator === "-" && m.expr;
    return minus instanceof ng.LiteralPrimitive ? -minus.value : undefined;
  };
  const [a, b] = [value(n.left), value(n.right)];
  if (a !== undefined) return !COMPARE[n.operation](a, null);
  return b !== undefined && !COMPARE[n.operation](null, b);
};
const isNullish = (n) =>
  n instanceof ng.LiteralPrimitive && (n.value === null || n.value === undefined);

const scan = (source, ast, sink) => {
  const span = (n) => [n.sourceSpan.start, n.sourceSpan.end];
  const code = (n) => source.text.slice(...span(n));
  const changed = (n, note) =>
    report("changed", source.file, source.offset + span(n)[0], code(n), note);
  // `keep` is true inside a wrapper, where the compiler still gives null.
  // `told` on a sink: null and undefined end the same there, or the code around it reports it.
  const go = (n, to, keep, root = false) => {
    if (!n || typeof n !== "object") return;
    const next = (child, sinkOf = to) => go(child, sinkOf, keep);
    if (n instanceof ng.ASTWithSource) return go(n.ast, to, keep, true);
    if (isMark(n) && n.args.length === 1) return wrapper(n, to, keep, root);
    if (n instanceof ng.Interpolation) return n.expressions.forEach((e) => next(e, SAFE)); // both give ""
    if (n instanceof ng.NonNullAssert || n instanceof ng.ParenthesizedExpression)
      return next(n.expression);
    if (n instanceof ng.PrefixNot) return next(n.expression, SAFE);
    if (n instanceof ng.Conditional) {
      next(n.condition, SAFE);
      next(n.trueExp);
      return next(n.falseExp);
    }
    if (n instanceof ng.TypeofExpression) {
      if (!keep && bare(n.expression)) changed(n, 'typeof gave "object", now "undefined"');
      return next(n.expression, told("typeof"));
    }
    if (n instanceof ng.VoidExpression) return next(n.expression, SAFE);
    if (n instanceof ng.Unary) {
      if (!keep && bare(n.expr)) changed(n, "null counted as 0, undefined gives NaN");
      return next(n.expr, told("arithmetic"));
    }
    if (n instanceof ng.Chain) return n.expressions.forEach((e) => next(e));
    if (n instanceof ng.Binary) return binary(n, to, next, keep);
    if (n instanceof ng.TemplateLiteral) {
      if (!keep && n.expressions.some(bare)) changed(n, '"null" in the text is now "undefined"');
      return n.expressions.forEach((e) => next(e, told("text in a template literal")));
    }
    if (n instanceof ng.BindingPipe) {
      const known = !ownPipes.has(n.name) && Object.hasOwn(PIPES, n.name) && PIPES[n.name];
      return [n.exp, ...n.args].forEach((e, i) =>
        next(e, known && !known.includes(i) ? SAFE : review(`pipe ${n.name}`)),
      );
    }
    if (n instanceof ng.Call || n instanceof ng.SafeCall) {
      next(n.receiver, told("part of a longer chain"));
      return n.args.forEach((e) => next(e, review("function argument")));
    }
    if (n instanceof ng.KeyedRead || n instanceof ng.SafeKeyedRead) {
      next(n.receiver, told("part of a longer chain"));
      if (!keep && bare(n.key)) changed(n, 'the key "null" is now "undefined"');
      return next(n.key, told("key"));
    }
    if (n instanceof ng.PropertyRead || n instanceof ng.SafePropertyRead)
      return next(n.receiver, told("part of a longer chain"));
    if (to.map && n instanceof ng.LiteralMap) return n.values.forEach((e) => next(e, SAFE));
    // Arrays, objects, arrow functions and anything newer: look at every child.
    for (const [key, value] of Object.entries(n)) {
      if (/span$/i.test(key)) continue;
      for (const child of Array.isArray(value) ? value : [value])
        if (child instanceof ng.AST) next(child, review("inside an array, object or function"));
        else if (child?.expression instanceof ng.AST) next(child.expression, review("spread"));
    }
  };
  const binary = (n, to, next, keep) => {
    const op = n.operation;
    if (/^(&&|\|\||\?\?)$/.test(op)) {
      // `ng update` never wraps these, also when the result goes to a place that sees a difference.
      const sees = !keep && !to.told && to.kind !== "unwrap" && bare(n);
      if (sees) changed(n, `${op} now gives undefined, not null`);
      const inner = sees ? { ...to, told: true } : to;
      return [next(n.left, op === "&&" ? inner : SAFE), next(n.right, inner)];
    }
    if (op === "==" || op === "!=") return [next(n.left, SAFE), next(n.right, SAFE)];
    if (op === "===" || op === "!==") {
      for (const [a, b] of [
        [n.left, n.right],
        [n.right, n.left],
      ]) {
        const literalOther = b instanceof ng.LiteralPrimitive && !isNullish(b);
        if (!keep && bare(a) && !bare(b) && !literalOther)
          changed(n, `${op} sees undefined, not null`);
        next(a, literalOther ? SAFE : told(`${op} comparison`));
      }
      return;
    }
    if (COMPARE[op] && sameCompare(n)) return [next(n.left, SAFE), next(n.right, SAFE)];
    const assign = /^([-+*/%]|\*\*|&&|\|\||\?\?)?=$/.test(op);
    if (!keep && (bare(n.right) || (!assign && bare(n.left)))) {
      if (assign) changed(n, "stores undefined, not null");
      else if (op === "+") changed(n, '"null" is now "undefined" in text, NaN in a sum');
      else if (/^([-*/%]|\*\*)$/.test(op)) changed(n, "null counted as 0, undefined gives NaN");
      else if (op === "in" && bare(n.left)) changed(n, 'the key "null" is now "undefined"');
      else if (/^[<>]=?$/.test(op)) changed(n, "null counted as 0, undefined is always false");
    }
    next(n.left, told(`operator ${op}`));
    next(n.right, told(`operator ${op}`));
  };
  const wrapper = (n, to, keep, root) => {
    const inner = n.args[0];
    const [start, end] = span(n);
    const text = code(inner);
    // HTML entities (`&amp;`) shift the positions the parser gives. The sweep below reports these.
    if (!code(n).startsWith(`${MARK}(`) || !code(n).endsWith(")") || /&#?\w+;/.test(code(n)))
      return;
    let { kind, note } = to;
    let nested = 0;
    const count = (m, spine) => {
      if (!(m instanceof ng.AST)) return;
      if (isMark(m) || (!spine && isSafe(m))) nested++;
      for (const [k, v] of Object.entries(m))
        for (const c of Array.isArray(v) ? v : [v])
          count(
            c,
            spine && (k === "receiver" || (k === "expression" && m instanceof ng.NonNullAssert)),
          );
    };
    count(inner, true);
    if (nested) [kind, note] = ["review", "not a single ?. chain"];
    let edit = null;
    if (keep) [kind, note] = ["review", "inside another wrapper"];
    else if (note !== "part of a longer chain" && !nested) {
      const nullish = kind !== "unwrap";
      const body = nullish ? `${text} ?? null` : text;
      const plain = nullish ? root : isChain(inner);
      edit = { start: source.offset + start, end: source.offset + end, kind, was: code(n) };
      edit.to = plain ? body : `(${body})`;
    }
    report(kind, source.file, source.offset + start, code(n), note, edit);
    go(inner, review("inside another wrapper"), true);
  };
  go(ast, sink, false);
};

// ---- Templates and host bindings ----

const claimed = (name, attrs) => {
  const el = new ng.CssSelector();
  el.setElement(name);
  for (const [k, v] of attrs) {
    el.addAttribute(k, v);
    if (k === "class") v.split(/\s+/).forEach((c) => c && el.addClassName(c));
  }
  const all = { inputs: new Set(anywhere.inputs), open: anywhere.open };
  matcher.match(el, (_, own) => {
    own.inputs.forEach((i) => all.inputs.add(i));
    all.open ||= own.open;
  });
  return all;
};
const bindingSink = (tag, a, own) => {
  const type = ng.BindingType;
  if ([type.Attribute, type.Class, type.Style].includes(a.type)) return SAFE;
  if (a.type !== type.Property) return review(`binding ${a.name}`);
  if (own.inputs.has(a.name)) return review(`input ${a.name}`);
  if (/^ng(Class|Style)$/.test(a.name)) return STYLING;
  if (SAME_DIRECTIVE.has(a.name)) return SAFE;
  if (own.open) return review(`${a.name} can be an inherited or computed input`);
  if (a.name === "class" || a.name === "style") return STYLING;
  return tag ? property(tag, a.name) : review(`[${a.name}] on a template or SVG element`);
};
class Visitor extends ng.TmplAstRecursiveVisitor {
  constructor(source) {
    super();
    this.scan = (ast, sink) => scan(source, ast, sink);
  }
  bindings(node, tag, own) {
    const attrs = node.attributes.map((a) => [a.name, a.value ?? ""]);
    const bound = [...node.inputs, ...(node.outputs ?? []), ...(node.templateAttrs ?? [])];
    const inputs = claimed(tag ?? "ng-template", [...attrs, ...bound.map((b) => [b.name, ""])]);
    for (const a of [...node.inputs, ...(node.templateAttrs ?? [])])
      if (a.value instanceof ng.AST) this.scan(a.value, bindingSink(own ? tag : null, a, inputs));
    for (const o of node.outputs ?? []) this.scan(o.handler, told("event handler"));
  }
  visitElement(el) {
    this.bindings(el, el.name.replace(/^:svg:|^:math:/, ""), !el.name.startsWith(":"));
    ng.tmplAstVisitAll(this, el.children);
  }
  visitTemplate(t) {
    // `<div *ngIf>`: the element inside repeats the inputs of the template, so skip those here.
    const own = t.tagName === "ng-template" || t.tagName === null;
    this.bindings(own ? t : { ...t, inputs: [], outputs: [] }, null, false);
    ng.tmplAstVisitAll(this, t.children);
  }
  visitContent(c) {
    ng.tmplAstVisitAll(this, c.children);
  }
  visitBoundText(t) {
    this.scan(t.value, SAFE);
  }
  visitLetDeclaration(d) {
    this.scan(d.value, review("@let value"));
  }
  visitIfBlockBranch(b) {
    if (b.expression) this.scan(b.expression, SAFE);
    super.visitIfBlockBranch(b);
  }
  visitSwitchBlock(b) {
    const cases = (b.groups ?? [b]).flatMap((g) => g.cases).filter((c) => c.expression);
    const literal = (c) => {
      const e = c.expression.ast ?? c.expression;
      return e instanceof ng.LiteralPrimitive && !isNullish(e);
    };
    this.scan(b.expression, cases.every(literal) ? SAFE : review("@switch value"));
    super.visitSwitchBlock(b);
  }
  visitSwitchBlockCase(c) {
    if (c.expression) this.scan(c.expression, review("@case value"));
    super.visitSwitchBlockCase(c);
  }
  visitForLoopBlock(b) {
    this.scan(b.expression, SAFE);
    this.scan(b.trackBy, review("track value"));
    super.visitForLoopBlock(b);
  }
  visitDeferredTrigger(t) {
    if (t.value instanceof ng.AST) this.scan(t.value, SAFE);
  }
  visitIcu(icu) {
    for (const v of Object.values(icu.vars)) this.scan(v.value, review("select or plural value"));
    for (const p of Object.values(icu.placeholders)) if (p.value) this.scan(p.value, SAFE);
  }
}
const interesting = (text) => text.includes(MARK) || text.includes("?.");
const parseOptions = { preserveWhitespaces: true, preserveLineEndings: true };
Object.assign(parseOptions, { preserveSignificantWhitespace: true, leadingTriviaChars: [] });
for (const source of templates.values()) {
  if (!interesting(source.text)) continue;
  const parsed = ng.parseTemplate(source.text, source.file, parseOptions);
  if (parsed.errors?.length) {
    const why = String(parsed.errors[0].msg ?? parsed.errors[0]).split("\n")[0];
    report("unknown", source.file, source.offset, "template", `cannot parse: ${why}`);
  } else ng.tmplAstVisitAll(new Visitor(source), parsed.nodes);
}
const parser = new ng.Parser(new ng.Lexer());
for (const source of hosts) {
  if (!interesting(source.text)) continue;
  const name = source.key.slice(1, -1);
  const isEvent = source.key.startsWith("(");
  const at = ng.parseTemplate("<a></a>", source.file).nodes[0].sourceSpan;
  const ast = isEvent
    ? parser.parseAction(source.text, at, 0)
    : parser.parseBinding(source.text, at, 0);
  if (ast.errors.length) {
    report("unknown", source.file, source.offset, "host binding", "cannot parse");
    continue;
  }
  let sink = told("event handler");
  if (!isEvent && /^(attr|class|style)(\.|$)/.test(name)) sink = STYLING;
  else if (!isEvent) sink = property(source.tag, name);
  scan(source, ast, sink);
}
// Last, a plain text search: every wrapper that was not reported above is one the script missed.
for (const file of [...files, ...outside]) {
  const text = read(file);
  if (!text.includes(MARK)) continue;
  const found = new Set(
    results.filter((r) => r.wrapper).map((r) => `${r.file}:${r.line}:${r.column}`),
  );
  const missed = [];
  const isMarkup = /\.(html|svg)$/.test(file);
  for (const [from, to] of isMarkup ? [[0, text.length]] : (strings.get(file) ?? [])) {
    // Comments become spaces, so what is in them is not found and positions stay the same.
    const part = text.slice(from, to).replace(/<!--[\s\S]*?-->/g, (c) => " ".repeat(c.length));
    for (const m of part.matchAll(/\$safeNavigationMigration\s*\(/g))
      missed.push({ 0: m[0], index: from + m.index });
  }
  for (const m of missed) {
    const before = text.slice(0, m.index).split("\n");
    const at = `${before.length}:${before[before.length - 1].length + 1}`;
    if (found.has(`${relative(process.cwd(), file)}:${at}`)) continue;
    let [end, depth] = [m.index + m[0].length, 1];
    for (; depth && end < text.length; end++) depth += { "(": 1, ")": -1 }[text[end]] ?? 0;
    let why = "not read by the script (HTML entity, escape, or no component found)";
    if (outside.has(file)) why = "the template is outside the given paths";
    report("unknown", file, m.index, text.slice(m.index, end), why);
  }
}

// ---- Write and print ----

if (opts.write) {
  const todo = [];
  for (const [file, list] of edits) {
    if (holds.some((held) => held(file))) continue;
    const mine = [...list.values()].filter((e) => e.kind !== "review" || opts.rest);
    let text = read(file);
    for (const e of mine.sort((a, b) => b.start - a.start)) {
      if (text.slice(e.start, e.end) !== e.was) fail(`${file} does not match its parse`);
      text = text.slice(0, e.start) + e.to + text.slice(e.end);
    }
    if (mine.length) todo.push([file, text, mine]);
  }
  for (const [file, text, mine] of todo)
    try {
      writeFileSync(file, text);
      for (const e of mine) e.r.done = true;
    } catch (err) {
      console.error(`unwrap-safe-nav: cannot write ${file} (${err.code})`);
    }
}
const order = ["unwrap", "nullish", "review", "changed", "unknown"];
results.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column);
const total = Object.fromEntries(order.map((k) => [k, results.filter((r) => r.kind === k).length]));
const left = results.filter((r) => r.wrapper && !r.done).length;
if (opts.json) console.log(JSON.stringify({ total, left, results }, null, 2));
else {
  for (const r of results) {
    const wrapped = r.wrapper && r.code.startsWith(`${MARK}(`) && r.code.endsWith(")");
    const code = (wrapped ? r.code.slice(MARK.length + 1, -1) : r.code).replace(/\s+/g, " ").trim();
    const state = r.done ? "done " : "";
    console.log(
      `${state}${r.kind}  ${r.file}:${r.line}:${r.column}  ${code}${r.note && `  (${r.note})`}`,
    );
  }
  console.log(
    order.map((k) => `${total[k]} ${k}`).join(", ") + (opts.write ? `; ${left} left` : ""),
  );
}
// Not process.exit(): that can cut off long output in a pipe.
process.exitCode = opts.write && left ? 1 : 0;
