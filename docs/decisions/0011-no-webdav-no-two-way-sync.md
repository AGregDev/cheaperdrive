# 0011. No WebDAV and no two-way sync in v1

- Status: Accepted
- Date: 2026-12-02

## Context

Users of Google Drive are used to a desktop app that mirrors a folder both ways, and some self-hosters expect a WebDAV endpoint they can mount. Both are large features. The brief puts "no data-loss bugs ship" above features, and the Worker has tight CPU and request limits ([limits](https://developers.cloudflare.com/workers/platform/limits/)).

## Options considered

**A. Serve WebDAV from the Worker.**

- Pro: Windows Explorer, macOS Finder and many apps can mount it without a custom client.
- Con: native WebDAV clients cannot complete a Cloudflare Access browser sign-in. Each device would need a service token sent as custom headers, which most clients cannot send.
- Con: WebDAV uploads a file with one `PUT`. A file larger than the 100 MB request body limit (Free and Pro zones) cannot be uploaded that way without client-specific chunking.
- Con: clients differ in locking, `PROPFIND` depth and other details. Each client would need testing.
- Con: a large compatibility surface to test.

**B. A two-way sync client.**

- Pro: the familiar "Drive folder" experience.
- Con: conflict handling, rename detection and delete propagation are hard. A sync bug can delete files on every device and in the bucket at once. With one cloud copy in v1, that is the worst possible failure.
- Con: needs a background agent on each OS.

**C. The web app plus the one-way backup CLI only.**

- Pro: small, testable surface. Deletes in the cloud happen only through explicit actions in the app, with trash as a safety net ([0008](0008-versions-and-trash.md)).
- Con: no mounted drive and no automatic sync of edits back to laptops.

## Decision

Option C. v1 has two clients: the web app (including the PWA, [0012](0012-mobile-pwa.md)) and the Rust backup CLI ([0010](0010-rust-backup-cli.md)). There is no WebDAV server, no WebDAV mounting of other storage, and no two-way sync.

## Consequences

Good:

- No code path can mirror a local delete into the cloud.
- All writes go through one API with Zod validation and permission checks, so behaviour is the same for every client.
- Less to build, test and document before v1.

Bad, costs and risks:

- Users cannot open a cloud file in a desktop app and save it back in place. They download, edit and upload a new version.
- Some families will miss the "Drive folder" experience and may not switch.
- Tools that expect WebDAV (some photo apps, office suites) cannot connect.
- Power users may point rclone at the bucket directly. Writes made that way bypass D1 and do not appear in the app. The docs must warn against writing to the bucket outside cheaperdrive.

## Open points

None. Revisit WebDAV (read-only first) and sync after v1, with this ADR superseded if adopted.
