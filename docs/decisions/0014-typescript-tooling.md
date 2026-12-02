# 0014. TypeScript tooling: ESLint, Prettier, Vitest, Playwright with axe, Zod and OpenAPI

- Status: Accepted
- Date: 2026-12-02

## Context

The Worker and the frontend are TypeScript. The CLI talks to the Worker over HTTP, so the API contract must be explicit and tested. Accessibility is a release criterion (0 axe violations on every page). The project also bans type assertions (`as` casts): data from outside is parsed with schemas instead.

## Options considered

**A. ESLint (with `jsx-a11y`) + Prettier, Vitest, Playwright with axe, Zod at the API edge, OpenAPI generated from Hono route schemas, contract tests.**

- Pro: each tool is the common choice in its area, with good docs.
- Pro: `jsx-a11y` catches many accessibility mistakes in JSX at lint time.
- Pro: one Zod schema gives runtime validation, TypeScript types and the OpenAPI document.
- Con: several tools and config files to maintain.

**B. Biome for linting and formatting.**

- Pro: one fast tool instead of two.
- Con: it cannot run ESLint plugins. It ports many rules itself, including accessibility rules, but whether it covers the `jsx-a11y` and type-aware `typescript-eslint` rules we want is unclear (to verify in Phase 4 if Biome is ever reconsidered).

**C. Hand-written OpenAPI or no OpenAPI.**

- Pro: no generator.
- Con: the document drifts from the code, and the Rust CLI has no reliable contract to test against.

## Decision

Option A.

- **Lint and format:** ESLint with `typescript-eslint` (type-aware), `eslint-plugin-jsx-a11y`, and a rule that forbids type assertions (`@typescript-eslint/consistent-type-assertions` with `assertionStyle: "never"`). Prettier formats all TypeScript, JSON and Markdown.
- **Unit and integration tests:** Vitest. Whether Worker tests run inside the Workers runtime (for example with Cloudflare's Vitest integration) is to verify in Phase 4.
- **End-to-end tests:** Playwright, with `@axe-core/playwright` scanning every page ([Playwright accessibility testing](https://playwright.dev/docs/accessibility-testing)).
- **API edge:** every request body, query and header the Worker reads is parsed with Zod. Responses are typed from Zod schemas.
- **OpenAPI:** generated from Hono route schemas with `@hono/zod-openapi`, which builds the document from route definitions with `app.doc()` ([Hono Zod OpenAPI](https://hono.dev/examples/zod-openapi)). The generated file is committed and checked in CI.
- **Contract tests:** tests call the API and validate responses against the OpenAPI document. The Rust CLI tests use the same document.

## Consequences

Good:

- Invalid input is rejected at the edge with a clear error, before any D1 or bucket call.
- No `as` casts: unknown data becomes typed only through a schema.
- The CLI and the web app share one source of truth for the API.

Bad, costs and risks:

- axe finds only part of WCAG problems. Playwright's own guide says automated testing cannot detect all WCAG violations. Manual keyboard and screen-reader checks are still needed.
- Zod parsing costs CPU on every request. Schemas should stay simple to fit the 10 ms CPU limit on Workers Free ([limits](https://developers.cloudflare.com/workers/platform/limits/)).
- The example in the Hono docs sets OpenAPI `3.0.0`. Whether 3.1 is supported is to verify in Phase 4.
- More dev dependencies. Each needs the owner's OK and a license check.

## Open points

None.
