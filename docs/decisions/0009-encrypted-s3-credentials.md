# 0009. S3 credentials encrypted in D1 with a Worker-secret master key

- Status: Accepted
- Date: 2026-12-02

## Context

An S3-compatible backend ([0005](0005-storage-backends.md)) needs an access key and secret. The owner should paste them into a settings page, not into the Cloudflare dashboard. The key gives full access to the family's files, so it must not leak through the API, logs or a D1 export.

## Options considered

**A. Store the credentials as Worker secrets, set in the Cloudflare dashboard or with Wrangler.**

- Pro: never in D1, so a D1 leak exposes nothing.
- Con: no "paste a key into settings" flow. Non-technical owners must use the dashboard, and every change means a secret update.
- Con: the "test connection" check cannot run before the secret is saved.

**B. Store the credentials in D1 in plain text.**

- Pro: simplest.
- Con: any D1 export, backup or query console shows a working key to the whole bucket.

**C. Store the credentials in D1, encrypted with a master key held as a Worker secret.**

- Pro: the owner pastes the key into settings; the app can test it first.
- Pro: a leaked D1 export alone does not reveal the key.
- Con: the master key lives in the same Cloudflare account as the data.

## Decision

Option C.

- The owner sets a random master key as a [Worker secret](https://developers.cloudflare.com/workers/configuration/secrets/) during deploy (brief, Deploy step 3).
- The Worker encrypts each credential with AES-GCM through WebCrypto, which Workers support ([Web Crypto](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/)).
- Each record gets a fresh random 96-bit IV. The record stores the IV, the ciphertext and a key version.
- To rotate, the owner adds a new master key under a new version. The Worker re-encrypts records with it, and the old key is removed after that.
- Credentials are write-only. The API accepts them, tests them and stores them. It never returns them. The settings page shows only that a credential is set and when it was last changed.
- Credentials never appear in logs, errors or activity events.

## Consequences

Good:

- Setup stays inside the app.
- A leaked D1 export, or a D1 query console seen over someone's shoulder, does not expose the bucket key.

Bad, costs and risks:

- **This protects only against a D1 leak on its own.** The master key is a Worker secret in the same account. Anyone who controls the Cloudflare account, or can deploy code to the Worker, can read the master key and decrypt the credentials. We say this plainly in the docs.
- If the master key is lost or replaced without rotation, the stored credentials cannot be decrypted. The owner must paste the S3 key again. Files in the bucket are not affected.
- If the master key secret is missing, saving credentials must fail with a clear error, never fall back to plain text.
- AES-GCM with random 96-bit IVs is safe for a very large number of messages under one key; a family stores a handful. Reuse of an IV must still be impossible by design (always fresh `crypto.getRandomValues`).
- Rotation adds a small amount of code and a documented procedure.

## Open points

- Rotation is not built. Until it is, an owner who replaces the master key enters the bucket key again (ADR [0021](0021-storage-locations-and-move-job.md)).
