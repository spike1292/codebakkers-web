---
title: "Why a zoneless Angular server can stop after one uncaught error"
description: "In zoneless Angular SSR, an uncaught async error reaches the Node process. Angular keeps it running, a logger can still stop it. A script shows what yours does."
pubDate: 2027-01-04
type: deep-dive
tags: ["angular", "zoneless", "server-side-rendering", "node"]
---

An Angular app that renders on a Node server handles many visitors in one process. When that app moves to zoneless, an async error that used to be logged and forgotten can stop the whole process, and every page being rendered at that moment fails with it. This post shows which errors do that, why the logger decides the outcome, and which three places to check. You get a script and a skill that test your own server.

## What zone.js did for the server

Zone.js wraps timers and promises so Angular can tell when async work is done. Zoneless means running Angular without it. The wrapping had a side effect: an error thrown in a timer during a render stayed inside Angular's zone, where Angular logged it.

This component throws such an error. The `subscribe` has no `error` callback, so RxJS throws the error again in a `setTimeout`, where no `try` or `catch` of yours can reach it:

```ts
@Component({ selector: "app-offers", template: "<p>Offers</p>" })
export class OffersComponent {
  constructor() {
    inject(OfferService)
      .load()
      .subscribe((offers) => this.show(offers));
  }
  // ...
}
```

Without zone.js, that error becomes an `uncaughtException` event on the Node process. A rejected promise that nobody handles becomes an `unhandledRejection`. Node stops the process on both, unless something listens for them.

## Angular listens, and so does your logger

Since version 20, Angular [covers this](https://angular.dev/best-practices/error-handling). When `server.ts` creates `AngularNodeAppEngine`, and zone.js is not loaded, [`@angular/ssr`](https://github.com/angular/angular-cli/blob/v22.3.0/packages/angular/ssr/node/src/errors.ts) adds two listeners:

```ts
process
  .on("unhandledRejection", (error) => console.error("unhandledRejection", error))
  .on("uncaughtException", (error) => console.error("uncaughtException", error));
```

So a new zoneless app keeps serving. The trouble starts with a second listener. Many Node servers write their log with a library, winston for example, and its `handleExceptions` option adds a listener of its own. Node calls every listener, and winston's ends with `process.exit(1)`, because its `exitOnError` option is `true` by default.

With zone.js, that listener never saw these render errors, because they stayed inside the zone. After the move to zoneless, it gets them. We found this while preparing server-rendered apps for zoneless, by reading what the logger does with an exception.

To see it happen, we built one small app on Angular 22.3 twice, with and without zone.js, and logged with winston 3.19. One page left an error uncaught, while other requests kept coming in:

| Build    | Logger                            | Uncaught error in a timer | Unhandled rejection   |
| -------- | --------------------------------- | ------------------------- | --------------------- |
| zone.js  | winston, `handleExceptions`       | keeps serving             | keeps serving         |
| zoneless | none                              | keeps serving             | keeps serving         |
| zoneless | winston, `handleExceptions`       | stops after 3 seconds     | keeps serving         |
| zoneless | the same, plus `handleRejections` | stops after 3 seconds     | stops after 3 seconds |
| zoneless | both, with `exitOnError: false`   | keeps serving             | keeps serving         |

Two details make this hard to spot. The page with the error returned status 200 with its full HTML, while the requests of other visitors that were still open when the process stopped got no answer. And winston gives its log up to 3 seconds to finish before it exits, so the server stops well after the request that caused it.

## Three places to check

The first is the file that creates your logger. Log both kinds of error, and do not exit:

```ts
export const logger = winston.createLogger({
  transports: [new winston.transports.Console({ handleExceptions: true, handleRejections: true })],
  exitOnError: false,
});
```

The second is the `listen` callback. The `server.ts` that the Angular CLI generates throws when the port is taken. With an exception listener that does not exit, that error is only logged and the server never starts. Angular's own listener is enough for that, so an app without winston needs this change too. In our test the process then ended with exit code 0, which tells a process manager that all went well. Stop it yourself:

```ts
app.listen(port, (error) => {
  if (error) {
    console.error(error);
    process.exit(1);
  }
});
```

The third is optional. RxJS has a hook for errors that no `subscribe` handles, so you can log them with their own label. Set it in `main.server.ts`. In `server.ts` it did nothing in our test, because the Angular build bundles that file apart from the app, each with its own copy of RxJS.

```ts
import { config as rxjsConfig } from "rxjs";

rxjsConfig.onUnhandledError = (error) => console.error("rxjs unhandled", error);
```

## Test it on your own server

Your code shows the listeners you add, but a dependency can add more. So the script starts your server three times: once to throw an error inside it, once to leave a promise rejected, and once on a port that is taken. After each error it checks if the server still answers. This is the zoneless build with winston's defaults:

```text
$ node probe.mjs -- node dist/app/server/server.mjs
FAIL  exception    stopped after 3.0 s (code 1)    handlers: winston, angular
ok    rejection    still serving                   handlers: angular
ok    port in use  stopped (code 1)
```

With the first two changes in place, all three lines say `ok` and the script exits 0, so it can run in CI after the production build.

## Tradeoffs

Node's documentation [warns against this](https://nodejs.org/api/process.html#warning-using-uncaughtexception-correctly): after an uncaught exception the process is in an undefined state, and the safe answer is to restart it. We chose to keep serving because one bad page would otherwise fail the pages of everyone else on that server, and because it matches what zone.js did before. That choice fits a server that only renders pages. A server that also writes data should finish its open requests and restart.

Keeping the server up also hides the error from anyone who watches restarts or status codes. Set an alert on the log lines for `uncaughtException` and `unhandledRejection`, and on your own label if you use the RxJS hook, because those errors then skip the other two. Then fix the code behind each one. For a `subscribe`, that is an `error` callback or a `catchError`. The lint rules [`rxjs-x/no-ignored-error`](https://github.com/JasonWeinzierl/eslint-plugin-rxjs-x/blob/main/docs/rules/no-ignored-error.md) and [`no-ignored-subscribe`](https://github.com/JasonWeinzierl/eslint-plugin-rxjs-x/blob/main/docs/rules/no-ignored-subscribe.md) find the ones without a callback.

Our first version changed the error handling on every server. A review pointed out that the zone.js apps did not need it, so it became part of the zoneless switch.

The script raises its own error instead of rendering your pages. It shows what an error does once it reaches the process, not which of your components will throw one. On an app that still has zone.js it can report `FAIL` for an error that a page would never let through.

## Your next step: run the script

The skill and the script are [on GitHub](https://github.com/spike1292/codebakkers-web/tree/main/apps/codebakkers/public/skills/ssr-uncaught-error-probe). Read [`probe.mjs`](https://github.com/spike1292/codebakkers-web/blob/main/apps/codebakkers/public/skills/ssr-uncaught-error-probe/probe.mjs) (about 250 lines) first, because it crashes the server on purpose. Run it on your own machine or in CI, with environment variables that point at test backends.

Put both files in `.claude/skills/` so Claude Code, or another agent that reads `SKILL.md` files, picks them up. Build your app, then run:

```bash
D=.claude/skills/ssr-uncaught-error-probe
U=https://raw.githubusercontent.com/spike1292/codebakkers-web/main/apps/codebakkers/public/skills/ssr-uncaught-error-probe
mkdir -p "$D"
curl -fsSL "$U/{SKILL.md,probe.mjs}" -o "$D/#1"
node "$D/probe.mjs" --url http://localhost:4000/ -- node dist/app/server/server.mjs
```

curl fills `#1` with each name from the braces. Change the URL and the server path to yours. This is [the skill file](https://github.com/spike1292/codebakkers-web/blob/main/apps/codebakkers/public/skills/ssr-uncaught-error-probe/SKILL.md), with the steps for an agent or for you:

````md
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
````

The code in this post is MIT licensed. Copy it.
