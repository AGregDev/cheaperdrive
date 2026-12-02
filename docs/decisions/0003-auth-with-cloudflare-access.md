# 0003. Authentication with Cloudflare Access only

- Status: Accepted
- Date: 2026-12-02

## Context

Every request must come from an allowed family member, the backup CLI, or a share-link visitor. We do not want to write passwords, sessions, password resets or two-factor flows. Cloudflare Access already does sign-in in front of a hostname and passes a signed JWT to the origin.

## Options considered

**A. Cloudflare Access in front of the Worker; the Worker validates the Access JWT on every request.**

- Pro: no auth code of our own beyond JWT validation.
- Pro: per-path Access applications allow share links ([0017](0017-share-links-on-a-path.md)).
- Con: manual setup steps in the Zero Trust dashboard.

**B. Our own auth (passwords, passkeys or OAuth).**

- Pro: one-click setup, no Zero Trust steps.
- Con: a lot of security-critical code to write and maintain.

**C. Worker-level Access with `ctx.access`.** Since August 2026 a policy can be attached to the Worker itself, and `ctx.access.getIdentity()` returns the identity without JWT parsing ([Workers Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)).

- Pro: covers every route, custom domain and `workers.dev` URL of the Worker.
- Con: it covers the whole Worker. The docs describe no path-level bypass, so `/s/*` share links would be blocked.

**D. Trust the email header that Access adds.**

- Con: a request that skips Access can forge it. Rejected.

## Decision

Option A. On every request outside `/s/*`, the Worker [validates](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) the `Cf-Access-Jwt-Assertion` header:

- signature against the team JWKS at `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs`;
- `aud` contains the application's AUD tag;
- `iss` equals `https://<team>.cloudflareaccess.com`;
- `exp` is in the future and `nbf` is not.

The team domain and AUD tag are Worker settings. The JWKS is cached. Access rotates its signing key every 6 weeks and keeps the old key valid for 7 days, so the cache refetches when it sees an unknown `kid`. Requests without a valid JWT get `401`. This covers the `workers.dev` URL and preview URLs if they are left enabled. The setup guide still sets `workers_dev = false` in the Wrangler config, because a dashboard-only change is reverted on the next deploy ([workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)).

The CLI sends `CF-Access-Client-Id` and `CF-Access-Client-Secret`. The Access application needs a policy with the Service Auth action ([service tokens](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/)). A service-token JWT has no `email`. It carries `common_name` set to the token's Client ID, and `sub` is empty ([application token](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/)). The Worker maps identities like this:

- JWT with `email`: a user ([0007](0007-family-accounts.md)).
- JWT with `common_name` and no `email`: the device whose stored Client ID matches. It may call backup routes only.
- Anything else, or an unknown Client ID: `403`.

## Consequences

Good:

- No password storage, no reset emails, no session code. Access handles sign-in and two-factor.
- A stolen CLI token is revoked in Access, and it never reaches non-backup routes.

Bad, costs and risks:

- Dashboard setup mistakes are the main support risk.
- Validation costs CPU per request. JWKS caching keeps it small; the cost under the 10 ms Free limit is to verify in slice 1.
- Worker-level Access (option C) and account-wide "Protect all Workers" must stay off for cheaperdrive, or share links break.
- CSRF protection on state-changing routes is still needed, because the Access cookie is sent automatically.

## Open points

- `jose` library or WebCrypto directly for JWT verification. Workers WebCrypto supports RSASSA-PKCS1-v1_5 `verify` ([Web Crypto](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/)); JWK import for RSA keys is to verify in slice 1. [`jose`](https://github.com/panva/jose) would be a new runtime dependency and needs the owner's OK.
- Device registration: the owner pastes the service token's Client ID in settings (stricter), or the Worker creates a device on the first valid service-token request (simpler).
