#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/* global process, console, fetch, setTimeout, clearTimeout, URL, AbortSignal */
// Starts a Node server, raises an uncaught error inside it, and reports if it keeps serving.
//
// Usage: node probe.mjs [--url http://localhost:4000/] [--wait 5000] [--start 30000] -- node <server file> [args]
//   --url    a page of the server; its port must be the one the server listens on
//   --wait   ms to watch the server after each error (winston can take 3000 ms to exit)
//   --start  ms the server gets to answer its first request
// Exit code: 0 = every check passed, 1 = a check failed, 2 = the probe could not run.
// A signal (Ctrl-C, a CI timeout) stops the server too, and exits with 128 + the signal number.
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const MAX_MS = 2 ** 31 - 1; // a longer timer fires at once
const probePid = new URL(import.meta.url).searchParams.get("probe-pid"); // set by startServer()
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class ProbeError extends Error {}

let current; // the server that runs now
let interrupted = false;

if (probePid) insideServer();
else {
  for (const [signal, code] of Object.entries({
    SIGHUP: 129,
    SIGINT: 130,
    SIGQUIT: 131,
    SIGTERM: 143,
  })) {
    process.on(signal, async () => {
      interrupted = true;
      if (current) await stopServer(current);
      process.exit(code);
    });
  }
  process.on("exit", () => current && kill(current, "SIGKILL"));
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof ProbeError ? error.message : error);
    process.exitCode = 2;
  }
}

// Runs in the server process, loaded with --import before the server's own code.
function insideServer() {
  // Skip worker threads and the server's own child processes, like cluster workers.
  if (!process.send || process.ppid !== Number(probePid)) return;
  const { listeners } = process; // zone.js replaces this function later and hides older listeners
  process.on("message", (message) => {
    const kind = message?.ssrErrorProbe;
    if (!kind) return;
    const names = (event) => listeners.call(process, event).map(label);
    let handlers = kind === "rejection" ? names("unhandledRejection") : [];
    // Node hands a rejection without its own listener to the uncaughtException listeners.
    if (handlers.length === 0) handlers = names("uncaughtException");
    process.send({ ssrErrorProbe: "ready", handlers }, () => {
      if (kind === "exception") {
        setTimeout(() => {
          throw new Error("ssr-uncaught-error-probe: test exception");
        });
      } else {
        // An async function, because zone.js replaces Promise and keeps its rejections to itself.
        (async () => {
          throw new Error("ssr-uncaught-error-probe: test rejection");
        })();
      }
    });
  });
  process.channel.unref(); // the probe must not keep the server alive
}

function label(listener) {
  if (/bound _(uncaughtException|unhandledRejection)/.test(listener.name)) return "winston";
  if (/console\.error\(\s*["'`](uncaughtException|unhandledRejection)/.test(String(listener))) {
    return "angular";
  }
  return listener.name || "anonymous";
}

function stop(message) {
  throw new ProbeError(message);
}

function parse(argv) {
  const split = argv.indexOf("--");
  const command = split < 0 ? [] : argv.slice(split + 1);
  const flags = split < 0 ? argv : argv.slice(0, split);
  const options = { url: "http://localhost:4000/", wait: 5000, start: 30000 };
  for (let i = 0; i < flags.length; i += 2) {
    const name = flags[i].replace(/^--/, "");
    const value = flags[i + 1];
    if (!Object.hasOwn(options, name) || value === undefined)
      stop(`Unknown or empty flag: ${flags[i]}`);
    options[name] = name === "url" ? value : Number(value);
  }
  for (const ms of [options.wait, options.start]) {
    if (!(ms > 0 && ms <= MAX_MS)) stop(`--wait and --start need a number of ms, up to ${MAX_MS}.`);
  }
  if (!URL.canParse(options.url) || !/^https?:$/.test(new URL(options.url).protocol)) {
    stop(`Not an http or https URL: ${options.url}`);
  }
  if (command[0] !== "node" || command.length < 2) {
    stop(
      "Give the server command after --, starting with node: -- node dist/app/server/server.mjs",
    );
  }
  return { ...options, args: command.slice(1) };
}

// Resolves to undefined when the page answers within ms, or to the reason it did not.
async function noAnswer(url, ms) {
  try {
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(ms) });
    await response.body?.cancel();
  } catch (error) {
    return error.cause?.code ?? error.message;
  }
}

function startServer(args) {
  if (interrupted) stop("Interrupted.");
  const hook = `--import=${pathToFileURL(SELF).href}?probe-pid=${process.pid}`;
  const child = spawn(process.execPath, args, {
    env: {
      ...process.env,
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} ${hook}`.trim(),
    },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    detached: process.platform !== "win32", // its own process group, so kill() reaches its children
  });
  const server = (current = { child, output: "", exited: null });
  const keep = (data) => (server.output = (server.output + data).slice(-2000));
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  server.done = new Promise((resolve) => {
    child.once("exit", (code, signal) =>
      resolve((server.exited = { code, signal, at: Date.now() })),
    );
  });
  return server;
}

// Returns false when there is nothing left to stop.
function kill({ child }, signal) {
  try {
    if (process.platform === "win32") child.kill(signal);
    else process.kill(-child.pid, signal);
    return process.platform !== "win32";
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
    return false;
  }
}

async function stopServer(server) {
  if (!server.exited) {
    kill(server, "SIGTERM");
    const timer = setTimeout(() => kill(server, "SIGKILL"), 2000);
    await server.done;
    clearTimeout(timer);
  }
  // Child processes can outlive the server and keep its port: wait until they are gone too.
  for (let i = 0; i < 40 && kill(server, "SIGKILL"); i++) await sleep(50);
  // A child in its own process group can still hold these pipes, which would keep the probe alive.
  server.child.stdout.destroy();
  server.child.stderr.destroy();
  if (current === server) current = undefined; // a signal can run this function twice
}

async function checkError(kind, { url, wait, start, args }) {
  const server = startServer(args);
  try {
    const startedAt = Date.now();
    const left = () => startedAt + start - Date.now();
    let reason;
    while ((reason = await noAnswer(url, Math.max(left(), 1)))) {
      if (server.exited) stop(`The server stopped before it answered.\n${server.output}`.trim());
      if (left() < 500) stop(`No answer on ${url} (${reason}).\n${server.output}`.trim());
      await sleep(200);
    }
    const boot = Date.now() - startedAt;
    const reply = new Promise((resolve) => {
      server.child.on("message", (message) => {
        if (message?.ssrErrorProbe === "ready") resolve(message.handlers);
      });
      setTimeout(resolve, 5000).unref();
      server.done.then(() => setTimeout(resolve, 200)); // the reply can arrive after the exit
    });
    const raisedAt = Date.now();
    server.child.send({ ssrErrorProbe: kind }, () => {}); // a closed channel shows as no reply
    const names = await reply;
    if (!names && server.exited) {
      stop(`The server stopped by itself after its first answer.\n${server.output}`.trim());
    }
    if (!names)
      stop(
        "The probe could not reach the server process: it closed its IPC channel or removed the message listeners.",
      );
    await Promise.race([sleep(wait), server.done]);
    const handlers = `handlers: ${names.join(", ") || "none"}`;
    if (server.exited) {
      const seconds = ((server.exited.at - raisedAt) / 1000).toFixed(1);
      const how = server.exited.signal ?? `code ${server.exited.code}`;
      return { kind, boot, ok: false, result: `stopped after ${seconds} s (${how})`, handlers };
    }
    const ok = !(await noAnswer(url, 5000 + boot));
    return { kind, boot, ok, result: ok ? "still serving" : "running, but no answer", handlers };
  } finally {
    await stopServer(server);
  }
}

async function checkPortInUse({ url, wait, args }, boot) {
  const { port, protocol } = new URL(url);
  const blocker = createServer((socket) => socket.destroy());
  await new Promise((resolve, reject) => {
    blocker
      .once("error", (error) => reject(new ProbeError(`Cannot take the port: ${error.message}`)))
      .listen(Number(port) || (protocol === "https:" ? 443 : 80), resolve);
  });
  const server = startServer(args);
  try {
    // A server that starts slowly also finds out slowly that the port is taken.
    await Promise.race([sleep(Math.min(boot + wait, MAX_MS)), server.done]);
    const { exited } = server;
    const result = exited ? `stopped (${exited.signal ?? `code ${exited.code}`})` : "still running";
    return { kind: "port in use", ok: Boolean(exited && exited.code !== 0), result, handlers: "" };
  } finally {
    await stopServer(server);
    blocker.close();
  }
}

async function main(argv) {
  const options = parse(argv);
  if (!(await noAnswer(options.url, 5000)))
    stop(`Something already answers on ${options.url}. Stop it first.`);
  const results = [];
  for (const kind of ["exception", "rejection"]) results.push(await checkError(kind, options));
  results.push(await checkPortInUse(options, Math.max(...results.map((r) => r.boot))));
  for (const { kind, ok, result, handlers } of results) {
    console.log(
      `${ok ? "ok  " : "FAIL"}  ${kind.padEnd(11)}  ${result.padEnd(30)}  ${handlers}`.trimEnd(),
    );
  }
  process.exitCode = results.every((r) => r.ok) ? 0 : 1;
}
