# 0013. Frontend: React, Vite, TanStack Router and Query, accessible primitives

- Status: Accepted
- Date: 2026-12-02

## Context

The web app is the main client. It handles resumable uploads in parts, drag-and-drop of folders, previews and settings. It must meet [WCAG 2.2](https://www.w3.org/TR/WCAG22/) level AA and work fully with a keyboard and a screen reader. It is served as static assets from the Worker ([0001](0001-hosting-on-a-cloudflare-worker.md)), so it must build to plain files with no server runtime.

## Options considered

**A. React + Vite, TanStack Router and TanStack Query, React Aria (or an equivalent accessible primitive library), TypeScript strict.**

- Pro: large ecosystem and hiring pool; most contributors know React.
- Pro: TanStack Router gives type-safe routes and search params. TanStack Query handles caching, retries and invalidation after uploads and moves.
- Pro: [React Aria](https://react-spectrum.adobe.com/react-aria/) provides tested keyboard and screen-reader behaviour for menus, dialogs, grids and drag-and-drop.
- Con: larger bundle than lighter frameworks.

**B. Svelte or SvelteKit with static output.**

- Pro: smaller bundles, less boilerplate.
- Con: fewer mature accessible primitive libraries; a smaller contributor pool.

**C. Next.js.**

- Pro: popular, many features.
- Con: its server features need a Node-style runtime or an adapter on Workers. We only need a static SPA, so most of Next.js would be unused weight.

**D. Server-rendered HTML with small scripts (for example htmx).**

- Pro: tiny client, simple pages.
- Con: resumable multipart uploads, folder drag-and-drop and rich previews need a lot of client code anyway.

## Decision

Option A. React with Vite. TanStack Router for routing and TanStack Query for server state. Accessible primitives from React Aria or an equivalent library. TypeScript in strict mode. The target is WCAG 2.2 AA with full keyboard navigation.

## Consequences

Good:

- Accessible widgets come from a tested library instead of hand-written ARIA.
- Type-safe routes and API types (from the OpenAPI document, [0014](0014-typescript-tooling.md)) catch mistakes at build time.
- The build is static. The Worker serves it with `not_found_handling = "single-page-application"` ([static assets](https://developers.cloudflare.com/workers/static-assets/)).

Bad, costs and risks:

- The app bundle sits behind Access. Anonymous share-link visitors cannot load it, so the share page needs its own small bundle under `/s/` ([0017](0017-share-links-on-a-path.md)).
- Bundle size matters on phones. Routes should be code-split, and heavy viewers (for example PDF.js, [0018](0018-preview-isolation.md)) loaded only when needed.
- WCAG 2.2 AA is a continuous cost: every new component needs keyboard, focus and screen-reader checks, and automated tests catch only part of the problems.
- Several new runtime dependencies (React, TanStack, the primitive library). Each needs the owner's OK and license check ([0004](0004-mit-license.md)).

## Open points

- **Which accessible primitive library.** React Aria or an equivalent (for example Radix). To choose in the first UI slice; it is a new runtime dependency and needs the owner's OK. Resolved by [0020](0020-design-system-base.md): React Aria Components.
