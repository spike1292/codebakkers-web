---
name: reserve-image-space
description: Find the images in a server-rendered page that reserve no space before they load, which of them the image URL can size, and how many sit above each in-page link target. Use when an in-page link or scroll-to-element lands short on phones, when lazy images cause layout shift, or to keep unsized images out of a page in CI.
---

# Reserve image space

One script sits next to this file (Node 18 or newer, no dependencies). `<skill>` below is this
folder. It reads HTML and changes nothing.

- `node <skill>/scan.mjs <url-or-file> [...]` prints one line per image that reserves no space:
  `lazy` or `eager`, `from URL <w>x<h>` when the image URL holds a size, else `no size in URL`, and
  the src. Then one line per anchor target: `#id  N unsized above (M from URL)`. Then a total.
- An image reserves space when it has numeric `width` and `height` attributes, or an inline style
  with `aspect-ratio`, or with both `width` and a `height` that is not `auto`.
- Anchor targets are the ids the page's own `href="#id"` links point to. `--anchor <id>` adds one
  (repeatable), for a target that a script scrolls to.
- `--params <w>,<h>` names the query params that hold the size (repeatable). The default is
  `w,h` and `width,height`. Never use maximums such as `mw,mh`: they give no ratio.
- `--json` prints everything as JSON, a failed input as `{ input, error }`. `--strict` exits 1 when
  any image reserves no space.
- An input that starts with `http://` or `https://` is fetched; anything else is a file path.
- Exit 2: bad arguments, a file it cannot read, or a URL that does not answer 200 within 30 s.

Rules:

- Scan what the server sends, not the source: a URL of the running app, or the prerendered HTML
  in the build output. Images that only the browser adds are not in it.
- Give every image numeric `width` and `height` attributes, plus `height: auto` in CSS, so the
  attributes set a ratio and not a fixed height. When the CMS leaves them out but the URL holds
  the size, read it from the URL in one shared helper that returns nothing unless both values are
  positive integers.
- A ratio times a 0 px width is still 0. Make sure the image's wrapper has a width before the
  image loads (`width: 100%` on a shrink-to-fit `<picture>` or flex item).
- Keep `loading="lazy"` below the fold. Turning it off hides the bug and gives up the speed gain.
- A URL size is a safe ratio only when it is the stored image size or the CDN crops to exactly
  that box. A "fit inside" transform can return another ratio: check one image by eye.

## Steps

1. Scan the page with the bug: `node <skill>/scan.mjs <url>`. Look at the line of the anchor
   target that lands short.
2. For each `from URL` image, pass the URL size to the image as `width` and `height`, through the
   one component or pipe the images share.
3. For each `no size in URL` image, find the size elsewhere (the CMS asset fields, a fixed ratio
   box in CSS) or leave it to a scroll retry.
4. Build, scan again, and tap the link at phone size: the first tap should land where a second tap
   lands.
5. Add `node <skill>/scan.mjs <url> --strict` to CI once the page is clean.

## Limits

- It reads HTML with a small tokenizer, not a full parser, and runs no JavaScript and no CSS. A class that
  sets `aspect-ratio`, a fixed height, or a 0 px wide wrapper is invisible to it: an image it calls
  sized can still collapse, and one it calls unsized can be fine.
- Images inside rich text that the client renders, lazy components, `<template>` and
  `<noscript>` are not seen. Neither is a `srcset` with other ratios.
- The count above a target is in document order, not layout order, and counts eager images too.
- A size in the URL path (`/w_800,h_450/`) is not read; only query params are.
