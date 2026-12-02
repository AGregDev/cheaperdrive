# 0012. Mobile: an installable PWA with share-sheet and camera upload

- Status: Accepted
- Date: 2026-12-02

## Context

Family members mostly use phones. They want to browse, preview and share files, and to upload a photo they just took or one from another app. Native apps are a non-goal for v1: they need app-store accounts, reviews and two more codebases.

## Options considered

**A. Responsive website only.**

- Pro: nothing extra to build.
- Con: no home-screen icon, and no way to appear in the phone's share sheet.

**B. Installable PWA with Web Share Target and camera capture.**

- Pro: home-screen install, and on supporting browsers it appears in the share sheet.
- Con: support differs by browser, and iOS is the weakest.

**C. Native iOS and Android apps.**

- Pro: full share-sheet support and background camera-roll backup.
- Con: two extra codebases, store fees and review. A non-goal for v1.

## Decision

Option B. The web app is responsive and installable. It declares a `share_target` in its manifest with `POST`, `multipart/form-data` and a `files` entry ([MDN share_target](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/share_target)). The upload form uses `<input type="file" accept="image/*,video/*" capture>` for the camera ([MDN capture](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/capture)). Automatic camera-roll backup is a non-goal.

## Consequences

Good:

- One codebase for phones and laptops.
- Android users can share photos and files from other apps straight into cheaperdrive.

Bad, costs and risks:

- **iOS and iPadOS do not support Web Share Target.** MDN's browser-compat data (version 8.1.11) lists `share_target` as unsupported in Safari on iOS and macOS and in the iOS WebView ([WebKit bug 194593](https://webkit.org/b/194593)), and Firefox does not support it either. It is supported in Chrome on Android from version 76 and in Samsung Internet. iPhone users upload from inside the app, using the file picker or the camera. The docs must say this.
- The share target works only after the PWA is installed (MDN).
- The `capture` attribute is supported in Safari on iOS and Chrome on Android, but desktop browsers ignore it and show a normal file picker ([MDN capture](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/capture)).
- A shared file arrives as a `POST` to the share-target URL. If the Access session has expired, the request is redirected to sign-in and the file can be lost. A service worker should receive the `POST`, keep the file locally, and upload it after sign-in. This flow is to verify in the PWA slice.
- The browser must be able to fetch the manifest and icons while they are behind Access. Whether the Access cookie is sent with the manifest request, or `crossorigin="use-credentials"` is needed on the manifest link, is to verify in the PWA slice.
- No background camera-roll backup. The web platform offers no API for a page to read the photo library in the background. Families who want that use their phone's own backup or a native app.

## Open points

None.
