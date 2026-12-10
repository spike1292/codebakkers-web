---
title: "Lazy images push in-page links off target on phones. Reserve their space from the image URL"
description: "Why the first tap on an in-page link lands short when lazy images above the target have no size, why NgOptimizedImage and scroll anchoring do not fix it, and a script that finds the images to size."
pubDate: 2026-12-14
type: deep-dive
tags: ["angular", "layout-shift", "lazy-loading", "web-performance"]
---

A link that jumps to a section further down the same page is a common call to action: "Compare plans", "Contact us". On a phone, the first tap on such a link can land on the wrong section, while the second tap lands right. The cause is lazy-loaded images above the target that have no size yet. This post explains why the scroll misses, why `NgOptimizedImage` and CSS scroll anchoring do not fix it, and how we gave every image its size from the image URL. At the end you get a script that lists the images to fix.

## The first tap lands short, the second one works

We saw this on the platform my team looks after. A call-to-action link scrolled smoothly to a section near the bottom of a long content page. On a phone, the first tap stopped well above it. A second tap, or a fresh load of the page with the `#id` in the URL, landed right, so the bug looked flaky.

It came from a performance change some weeks earlier. That change added `loading="lazy"` to the pictures in a text-and-image content block, so the browser fetches them only when the user scrolls near them. That is the right default below the fold, but those images had no `width` and no `height`.

## The scroll position is computed once, the images grow later

Angular's `ViewportScroller.scrollToAnchor()` reads where the target element is, subtracts the offset for a sticky header, and calls `window.scrollTo()` with that number. [Its source](https://github.com/angular/angular/blob/main/packages/common/src/viewport_scroller.ts) shows nothing that follows the element afterwards. Any script that computes a position and scrolls to it works the same way.

An image that has not loaded has a width and height of 0, [MDN notes](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/img). With the usual `max-width: 100%; height: auto` and no attributes, it takes no space at all. Now follow the smooth scroll down the page. Chrome starts loading a lazy image once it is within a fixed distance of the viewport, 1250 px on a fast connection, [web.dev explains](https://web.dev/articles/browser-level-image-lazy-loading). The images between the screen and the target load during the scroll, grow from 0 px to their full height, and push the target down. The scroll still stops at the number it computed at the start. By the second tap the images have loaded, so the number is right.

## Why the standard tools do not fix it

Turning lazy loading off makes the bug go away and gives up the speed gain. We did not want that trade.

`NgOptimizedImage`, Angular's image directive, [requires](https://angular.dev/guide/image-optimization) `width` and `height`, or `fill`, and throws error NG02954 in development when both are missing. It does not know the numbers: its image loaders build URLs, and nothing in it reads a size from one. So it asks our question again: where do the width and height come from? `fill` mode needs a parent with a size, which moves the question up one element.

CSS scroll anchoring keeps the content you are looking at in place when something above it changes size. The [spec](https://drafts.csswg.org/css-scroll-anchoring/) picks its anchor from what is inside the viewport. Our images grow between the screen and the target, below anything on screen, so there is nothing for it to correct. That is our reading of the spec; no document describes this case. Safari only [shipped scroll anchoring in version 27](https://webkit.org/blog/17967/news-from-wwdc26-webkit-in-safari-27-beta/), so iPhones on older versions have none at all.

`scroll-margin-top` sets how far below a sticky header a target lands. It is an offset, and does nothing about content that grows after the scroll.

## Read the size from the image URL, in one helper

The browser can reserve space before an image loads when the image has `width` and `height` attributes. The [HTML spec](https://html.spec.whatwg.org/multipage/rendering.html#attributes-for-embedded-content-and-images) maps the two to an `aspect-ratio` of `auto <width> / <height>`, and `height: auto` in CSS turns them into a ratio, not a fixed height, as [web.dev shows](https://web.dev/articles/optimize-cls).

Our CMS left the attributes out of its image output, but its image URLs held the size as `w` and `h` query params. Many image services do the same: the [Contentful Images API](https://www.contentful.com/developers/docs/references/images-api/) and imgix both take `w` and `h`. Changing the CMS output would have worked too, but needed a CMS deploy; reading the URL needed none. This helper returns a size only when both values are positive integers, so a broken URL gives no attributes instead of wrong ones:

```ts
// image-size.ts: the size a CMS wrote into an image URL, or null
export function sizeFromUrl(src: string): { width: number; height: number } | null {
  let params: URLSearchParams;
  try {
    // CMS output often escapes & as &amp;; a fragment is never part of the query
    const clean = src.replaceAll("&amp;", "&").split("#")[0];
    params = new URL(clean, "https://placeholder.invalid").searchParams;
  } catch {
    return null;
  }
  const width = Number(params.get("w"));
  const height = Number(params.get("h"));
  const ok = (n: number) => Number.isInteger(n) && n > 0;
  return ok(width) && ok(height) ? { width, height } : null;
}
```

Call it from the one place every CMS image already passes through, such as a shared image component. A second image component imports the same helper, so both read URLs the same way. Images that already sit in a box with a fixed ratio keep their own CSS. In a component, `[attr.width]` leaves the attribute out when the value is `null` or `undefined`:

```ts
// cms-image.ts: the template and styles; the class holds
// size = computed(() => sizeFromUrl(this.src()))
template: `<picture>
  <img [src]="src()" [alt]="alt()" loading="lazy"
       [attr.width]="size()?.width" [attr.height]="size()?.height" />
</picture>`,
styles: `picture { display: block; width: 100%; }
  img { max-width: 100%; height: auto; }`,
```

In a fresh Angular 22 app with server-side rendering, the prerendered HTML carries `width="1200" height="600"`, so the space is there before any JavaScript runs.

## Width and height reserve nothing in a wrapper without a width

With the attributes in place, the text-and-image block still shifted. Its `<picture>` element was a flex item that took the width of its content. Before the image loaded, that content was 0 px wide, so the image's `width: 100%` was 0 px too. A ratio times 0 px is still 0. Giving the wrapper `width: 100%` fixed it, and `max-width: 100%` on the image, in place of a full-width class, keeps small images at their own size on a desktop. In another component, an older `height: 100%` rule beat `height: auto` and had to go for these images.

So check the computed size of an image before it loads: in dev tools, block the image request and look at the box.

## Keep a scroll retry for what you cannot size

A teammate had built the other fix the same week: a service that scrolls again when the page height changes after an anchor scroll. It waits until the scroll settles, stops as soon as the user scrolls or taps, and gives up after a few seconds. It treats the symptom, and when it fires the user sees a second jump.

We keep both. The size from the URL stops most shifts before they happen, so the retry rarely has work to do. The retry covers what the helper never sees: images inside rich text, which arrive as HTML from the CMS, and components that load later with a height nobody knows in advance.

## Check it: scan the page, then tap at phone size

To find the images, we wrote a script that reads the server-rendered HTML. It lists each image without a reserved size, says whether its URL holds one, and counts the unsized images above each in-page link target. On the fresh app, before the fix:

```text
lazy   unsized  from URL 1200x600       https://cms.example.com/media/teaser.jpg?w=1200&h=600
lazy   unsized  from URL 800x533        https://cms.example.com/media/team.jpg?w=800&h=533
lazy   unsized  no size in URL          https://cms.example.com/media/logo.svg
#contact  3 unsized above (2 from URL)
3 images, 3 unsized, 2 sizable from URL
```

After the fix, only the SVG logo is left. The scan reads HTML and no CSS, so it cannot see the wrapper with no width. The real check is a tap: load the page at phone size, tap the link once, and check that the target lands where a second tap puts it.

## Tradeoffs

The size in the URL is a safe ratio only when it is the size of the stored image, or when the image service crops to exactly that box. imgix and Contentful scale to fit inside the box by default, so the image can come back with another ratio. After the image loads, the browser uses the image's own ratio, [MDN notes](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/aspect-ratio), so a wrong ratio still shifts a little. Where the CMS gives you the stored size as data, use that over the URL.

A URL without both numbers, an SVG or an external image gets no attributes. The scroll retry, with its guessed timings, stays the safety net for those.

In our view the lesson is in the order of the changes. Adding `loading="lazy"` to an image without a size moves a layout shift from page load to the middle of a scroll, where it breaks a link. Next time we would add the size in the same change as the lazy loading, and scan the page in CI from that day.

## Your next step: scan one page

The skill and the script are [on GitHub](https://github.com/spike1292/codebakkers-web/tree/main/apps/codebakkers/public/skills/reserve-image-space). Put them in `.claude/skills/` so Claude Code, or another agent that reads `SKILL.md` files, picks them up. If you run the script yourself (Node 18 or newer), any folder works:

```bash
D=.claude/skills/reserve-image-space
U=https://raw.githubusercontent.com/spike1292/codebakkers-web/main/apps/codebakkers/public/skills/reserve-image-space
mkdir -p "$D"
curl -fsSL "$U/{SKILL.md,scan.mjs}" -o "$D/#1"
node "$D/scan.mjs" https://<your-site>/<page-with-the-link>
```

curl fills `#1` with each name from the braces. The script only reads. Change the URL to a page of yours with an in-page link, or point it at a prerendered `index.html` in your build output. If your image service names the size params differently, pass them with `--params`. Read [`scan.mjs`](https://github.com/spike1292/codebakkers-web/blob/main/apps/codebakkers/public/skills/reserve-image-space/scan.mjs) (about 250 lines) before you run it. This is [the skill file](https://github.com/spike1292/codebakkers-web/blob/main/apps/codebakkers/public/skills/reserve-image-space/SKILL.md), with the steps and the rules for an agent or for you:

```md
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
```

The code in this post is MIT licensed. Copy it.
