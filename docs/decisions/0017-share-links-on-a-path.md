# 0017. Share links on `/s/*` of the same hostname

- Status: Accepted; the redirect, the single cookie and the rate limit are changed by [0022](0022-share-link-pages.md)
- Date: 2026-12-02

## Context

Anonymous recipients must open one shared file or folder from a link. Everything else sits behind Cloudflare Access ([0003](0003-auth-with-cloudflare-access.md)). PRODUCT.md open question 5 asked whether share links live on a path or a separate hostname.

## Options considered

**A. A path, `/s/*`, on the same hostname, with Access bypassed for that path.**

- Pro: works with one Worker and one hostname.
- Con: share pages share an origin with the app, so the code must keep them apart.

**B. A separate hostname for shares.**

- Pro: separate origin and cookies.
- Con: needs a custom domain or a second Worker. Many families have neither. Rejected.

## Decision

Option A.

**Access configuration.** A second self-hosted Access application covers `<host>/s/*` with a Bypass policy for everyone. The more specific path takes precedence and inherits nothing from the parent application. A wildcard path does not cover its parent, so `/s/*` does not match `/s` itself ([application paths](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/)). Bypass turns off Access enforcement, and bypassed requests are not logged ([Access policies](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/)). Worker-level Access and "Protect all Workers" cover the whole Worker, and their docs describe no path bypass ([Workers Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)), so they must stay off. Whether a path-scoped application can target a `workers.dev` hostname is not documented on these pages; it is to verify in slice 6.

**Tokens.**

- At least 128 bits from `crypto.getRandomValues`, encoded base64url.
- D1 stores only a SHA-256 hash of the token. Lookup is by hash.
- Each link expires after 30 days by default. "Never expires" is allowed only when the person sharing chooses it. Every link can be revoked at any time.
- Share routes are rate-limited. The [Rate Limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) allows periods of 10 or 60 seconds, with counts that are per location and eventually consistent. Its plan availability and keying are to verify in slice 6.

**Share session cookie.** `__Host-` prefix, `Secure`, `HttpOnly`, `SameSite`. The `__Host-` prefix requires `Path=/` and no `Domain` ([MDN Set-Cookie](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)), so the browser sends it on every path. The Worker reads it only on `/s/*` routes.

**Isolation rules.**

- Anonymous visitors cannot load anything behind Access. The share page and its scripts and styles are served under `/s/` (for example `/s/assets/`), or rendered by the Worker.
- `/s/*` routes expose only share functions: view, list and download what the link grants. They never mount the main API.
- `/s/*` requests are always treated as anonymous. The Worker ignores any Access JWT there.
- Downloads use the same safe headers as [0018](0018-preview-isolation.md).

## Consequences

Good:

- Sharing works on the default `workers.dev` setup or a single custom domain, if slice 6 confirms the Access configuration.
- A leaked database export does not reveal working links.

Bad, costs and risks:

- A routing bug under `/s/*` would expose data to the internet with no Access layer. Tests must assert that no non-share route answers under `/s/`.
- Bypassed requests leave no Access log, so the Worker logs share access as activity events.
- The share page is a second small frontend bundle.
- Per-location rate limits are approximate. They slow guessing; the 128-bit token is the real defence.

## Open points

- **If Access cannot bypass a path on a `workers.dev` hostname,** share links would require a custom domain. The owner must then decide: require a custom domain for sharing, or document sharing as unavailable on `workers.dev`.
- **`SameSite=Strict` or `Lax`** for the share cookie, to choose in slice 6 based on the link-opening flow.
