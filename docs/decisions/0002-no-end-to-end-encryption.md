# 0002. No end-to-end encryption

- Status: Accepted
- Date: 2026-12-02

## Context

Families move to cheaperdrive to escape lock-in and the content policies of consumer clouds. Some will ask whether their files are hidden from the storage provider. The brief's second principle is to be honest about cost and privacy. The answer must be clear before anyone uploads a photo.

## Options considered

**A. No end-to-end encryption. Files are stored as-is in the family's own bucket.**

- Pro: the bucket stays readable with ordinary tools (rclone, the provider's console, the CLI export). This is what "no lock-in" means.
- Pro: the Worker can stream ranges for video, and the browser can preview images, PDFs and text without a key.
- Pro: no key to lose. Non-technical family members cannot lock themselves out of their own photos.
- Con: the storage provider, Cloudflare and anyone controlling the Cloudflare account can read the files.

**B. Client-side end-to-end encryption in the browser and the CLI.**

- Pro: the provider and Cloudflare see only ciphertext.
- Con: key management for families. A lost key means lost files, forever.
- Con: share links need the key in the link (for example in the URL fragment). Range reads, previews and filename search get much harder.
- Con: the bucket is no longer restorable with plain tools, which breaks the first principle.

**C. Server-side encryption in the Worker with a key held as a Worker secret.**

- Pro: hides file contents from someone who sees only the bucket.
- Con: the key sits in the same Cloudflare account as the Worker, so it does not protect against Cloudflare or the account holder.
- Con: encrypting every byte costs Worker CPU. Workers Free allows 10 ms CPU per request ([limits](https://developers.cloudflare.com/workers/platform/limits/)), and a part can be close to 100 MB.
- Con: it looks like privacy without giving much. That conflicts with the honesty principle.

## Decision

Option A, now and later. cheaperdrive does not offer end-to-end encryption and does not plan to. Files are stored as-is in the family's own bucket. The pitch is: "your files, your bucket, no lock-in, no scanning".

## Consequences

Good:

- The bucket alone, plus `manifest.json`, is enough to rebuild the folder tree ([0006](0006-object-keys-and-manifest.md)).
- Previews, video seeking and share links work without key handling.
- The threat model stays simple to explain.

Bad, costs and risks:

- The storage provider and Cloudflare can read the files. Any encryption at rest is the provider's own and does not hide files from the provider.
- The owner can read every family member's files through the bucket or D1, even though home folders are private in the app ([0007](0007-family-accounts.md)).
- Some families will choose another product because of this. That is acceptable.
- The README, the setup guide and the app must say all of this plainly. No page may claim end-to-end encryption or privacy from the storage provider or Cloudflare.

## Open points

- "No scanning" in the pitch can be read as a promise about the storage provider. cheaperdrive itself does no content scanning, but each provider's own terms still apply. The owner should confirm the wording, for example "cheaperdrive does not scan your files; your storage provider's terms still apply".
