---
name: ssr-uncaught-error-probe
description: Test if a Node SSR server keeps serving after an uncaught error, see which handlers catch it (Angular, winston or your own), and fix the logger, the listen callback and the RxJS hook. Use when an Angular app with server-side rendering goes zoneless, when an SSR pod restarts with exit code 1 and no request in the log explains it, or when a logger with exception handling is added to a Node server.
---

# Probe an SSR server with uncaught errors

One script sits next to this file (Node 18.19 or newer, no dependencies). `<skill>` below is this folder.

```bash
node <skill>/probe.mjs --url http://localhost:4000/ -- node dist/app/server/server.mjs
```

It starts the command after `--` three times on your machine, stops it each time, and changes no
files:

- `exception`: throws in a `setTimeout` inside the server, like an RxJS error nobody handles.
- `rejection`: leaves a promise rejection unhandled.
- `port in use`: takes the port first, then starts the server. It must stop with a non-zero code.

Each line says `ok` or `FAIL` and what the server did. The first two also list the handlers that were
attached: `angular`,
`winston`, the name of your own function, or `none`.

- `--url`: a page of the server. Its port must be the one the server listens on. Any HTTP status
  counts as an answer. Default `http://localhost:4000/`.
- `--wait <ms>`: how long to watch the server after each error. Default 5000. Keep it above 3000,
  because winston can take that long to stop the process.
- `--start <ms>`: how long the server may take to start and answer its first request. Default 30000.
- Exit 0: every check passed. Exit 1: a check failed. Exit 2: the probe could not run (bad flags,
  the port is taken, the server did not start). Ctrl-C or SIGTERM also stops the server, SIGKILL leaves it
  running.

## Rules

- Run it on a local production build, never against a live server. It crashes the process on purpose.
- The server gets your environment variables. Point them at test backends and a test log target.
- Do not add an empty `uncaughtException` listener to turn a `FAIL` into `ok`. Every error must
  still reach the log.

## Steps

1. Build the app, then run the probe with the command that starts production.
2. `exception` or `rejection` stops with `winston` in the handlers: set `exitOnError: false` on the
   logger that has `handleExceptions` or `handleRejections`.
3. `exception` or `rejection` stops with `none`: nothing logs these errors. Add the handlers through
   your logger, with step 2 applied. Angular attaches its own when `server.ts` creates
   `AngularNodeAppEngine` or `CommonEngine` and `Zone` is not loaded yet.
4. `port in use` stops with code 0 or is still running: in the `app.listen` callback, log the error
   and call `process.exit(1)` instead of throwing it.
5. Optional: to log RxJS errors apart, set `config.onUnhandledError` from `rxjs` in
   `src/main.server.ts`. In `server.ts` it has no effect: that file is bundled with its own RxJS.
6. Run the probe again until it exits 0. Then add it to CI after the production build.
7. Alert on the log lines for `uncaughtException` and `unhandledRejection`, and on the label from
   step 5 if you added it: those errors no longer show up as `uncaughtException`. The page that caused the
   error can still return 200, so the status codes will not show it.
8. Fix the code behind each logged error: give the `subscribe` an `error` callback, or `catchError`
   in the pipe. The lint rules `rxjs-x/no-ignored-error` and `rxjs-x/no-ignored-subscribe` find these.

## Limits

- The error comes from the probe, not from a render. It shows what an error does once it reaches the
  process. With zone.js, most errors from a render never get there, so a `FAIL` can
  overstate the risk.
- It cannot tell if the server is still healthy after an error, only that it answers `--url`.
- With `node:cluster`, or a command that starts the real server as a child process, it tests the
  first process, not the others. A child started with `detached: true` keeps running afterwards.
- A server that closes its IPC channel or removes its `message` listeners cannot be tested (exit 2).
- The command must start with `node`. For `npm start`, pass the `node` command behind it.
- It reads handlers after the first request. A handler attached later is not listed.
- It knows Angular's and winston's handlers by their code, so a new version can show as `anonymous`.
