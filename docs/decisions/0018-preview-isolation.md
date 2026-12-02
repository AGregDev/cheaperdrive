# 0018. Preview isolation: same origin with safe renderers

- Status: Accepted
- Date: 2026-12-02

## Context

Users upload any file, including HTML, SVG and PDFs from unknown sources. If the app's origin ever renders such a file as a document, its scripts run with the user's session (XSS). The brief requires that user-uploaded content never runs in the app's origin. PRODUCT.md open question 6 asked which mechanism to use.

## Options considered

**A. Same origin, strict headers on raw files, previews only through safe elements.**

- Pro: works on one hostname, including `workers.dev`.
- Con: every preview type needs a reviewed renderer. Some types (HTML) get no preview.

**B. A separate preview origin with a strict CSP.**

- Pro: even a renderer bug cannot reach the app's cookies or API.
- Con: needs a custom domain or a second Worker, plus its own Access setup. Rejected.

**C. No previews; every file downloads.**

- Pro: simplest and safest.
- Con: fails the v1 scope (images, video, PDF, text previews).

## Decision

Option A.

**Raw file responses** always send:

- `Content-Disposition: attachment`, so a navigation to the URL downloads the file instead of rendering it.
- `Content-Security-Policy: sandbox; default-src 'none'`. Without `allow-scripts` and `allow-same-origin`, a sandboxed resource cannot run scripts and gets an opaque origin ([MDN sandbox](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/sandbox)).
- `X-Content-Type-Options: nosniff`, so the browser uses the declared type and never sniffs `text/plain` as HTML ([MDN nosniff](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/X-Content-Type-Options)).

**In-app previews** use only:

- `<img>` for images, including SVG. In an image context, SVG scripts are disabled and external resources are not loaded ([MDN SVG as an image](https://developer.mozilla.org/en-US/docs/Web/SVG/Guides/SVG_as_an_image)).
- `<video>` for video.
- Escaped text for text files, inserted as text nodes, never as HTML.
- PDF.js for PDFs, if the owner approves the dependency in slice 5.

HTML is never rendered. `<iframe>`, `<object>` and `<embed>` are never used for user files, because the SVG image restrictions do not apply there.

**Range requests** keep working. The Worker honours `Range` and returns `206` with `Content-Range`. R2's `get` takes a range ([R2 Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)); S3 backends receive the `Range` header.

## Consequences

Good:

- One hostname, no second Worker, no custom domain required.
- Opening a raw URL directly never renders it, even for HTML or SVG.

Bad, costs and risks:

- The renderers run in the app's origin, so a renderer bug is an XSS. PDF.js is the main risk: CVE-2024-4367 let a malicious PDF run JavaScript in the hosting page when `isEvalSupported` was on (the default), fixed in `pdfjs-dist` 4.2.67 ([advisory](https://github.com/advisories/GHSA-wgrm-67xf-hhpq)). If adopted, PDF.js must be kept current and run with `isEvalSupported: false`.
- The `sandbox` directive is not supported in a `<meta>` tag or in `Content-Security-Policy-Report-Only` (MDN), so it must be a real response header.
- That `<video>` playback and seeking work in Safari, Chrome and Firefox with `Content-Disposition: attachment` and the sandbox CSP on the media response is to verify in slice 5.
- HTML files have no preview. Users download them.
- The app's own CSP for its pages is a separate decision and still needed.

## Open points

- **PDF.js is a new runtime dependency** and needs the owner's OK in slice 5. Without it, PDFs download instead of previewing.
