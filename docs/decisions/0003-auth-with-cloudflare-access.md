# 0003. Authentication with Cloudflare Access only

- Status: Accepted
- Date: 2026-12-02
- Changed by: [0024](0024-connected-pcs.md), which replaces the service token of the CLI with the person's own sign-in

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

The team domain and AUD tag are Worker settings. The JWKS is cached. Access rotates its signing key every 6 weeks and keeps the old key valid for 7 days, so the cache refetches when it sees an unknown `kid`. Requests without a valid JWT get `401`. This covers the `workers.dev` URL and preview URLs if they are left enabled. `workers.dev` stays on and preview URLs are off; see the resolution below.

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

- Resolved by [0024](0024-connected-pcs.md): a PC does not use a service token. The question was: the owner pastes the service token's Client ID in settings (stricter), or the Worker creates a device on the first valid service-token request (simpler). To decide in slice 8; until then every service-token request gets `403`.

Resolved by the owner on 2026-12-03 (slice 1 plan):

- **JWT library: [`jose`](https://github.com/panva/jose).** Cloudflare's own Access example uses it, it has no dependencies, and it handles algorithm pinning, `kid` lookup, JWKS caching and clock skew. That is less security-critical code of our own than verifying with WebCrypto directly.
- **`workers.dev` stays on.** Many families have no custom domain, so the `workers.dev` address is the app's main address, and the JWT check protects it. This replaces the earlier plan to set `workers_dev = false` in the guide. `preview_urls` is set to `false` in `wrangler.jsonc`, because preview versions would run against the real D1 and R2. Cloudflare documents Access applications for `workers.dev` hostnames ([Workers Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)). The `/s/*` Bypass application on a `workers.dev` hostname was checked live on the owner's deploy on 2026-12-03: `/s/test` and `/s/a/b` reach the Worker without sign-in, while `/`, `/s`, `/sx` and `/api/health` still go to the Access sign-in page.
- **One-time PIN is a setup step.** The live check showed that a new Zero Trust organization offers only Cloudflare account sign-in. Family members have no Cloudflare account, so the guide adds the One-time PIN identity provider and turns it on for the application.
