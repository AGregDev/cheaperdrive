# 0020. Design system: React Aria Components with our own tokens

- Status: Accepted
- Date: 2026-12-08

## Context

ADR [0013](0013-frontend-stack.md) chose React with accessible primitives from "React Aria or an equivalent library" and left the library open. Slice 2 used `react-aria-components` for the same-name dialog and its checkbox. Phase 7 builds the design system: tokens, light and dark themes, core components and every screen restyled, to WCAG 2.2 AA with full keyboard use and layouts down to 320 px. The maintainer's UI workflow names Hallmark for the theme, Astryx for components, 21st Dev for blocks, Hairline for line figures and a final `/unslop` audit.

The app must stay static files behind a strict Content-Security-Policy (`default-src 'self'`, no inline styles except two hashed React Aria `<style>` elements), and slice 4 needs drag-and-drop to move files.

## Options considered

**A. React Aria Components, styled with our own CSS tokens.**

- Pro: Adobe's library, Apache-2.0, mature, already in the app. Tested keyboard, focus and screen-reader behaviour, including `DropZone`, `FileTrigger`, menus, dialogs, tables and drag-and-drop.
- Pro: unstyled, so the chosen theme applies fully; no new build step; the CSP stays as it is.
- Con: every visual component is ours to style and test.

**B. Astryx (`@astryxdesign/core`).**

- Pro: Meta's design system, MIT, with its own accessible components, page templates and a CLI for component lookup.
- Con: version 0.7.18, before 1.0, with frequent releases (our pnpm `minimumReleaseAge` would often hold new versions back).
- Con: styled with StyleX, which adds its compiler and `@astryxdesign/build` to the Vite build, and a look of its own to theme over.
- Con: its `init` writes a guide into `AGENTS.md`, which in this repository is for family owners' AI assistants.

**C. Both.** Two primitive libraries, two styling systems and a larger bundle; rejected.

## Decision

Option A, chosen by the maintainer on 2026-12-08. Components are built on `react-aria-components` and styled with CSS custom properties (tokens) from the theme chosen with Hallmark. Astryx is not used. 21st Dev blocks (heroes, pricing) do not fit an app behind sign-in and are not used. One Hairline figure (MIT engine, vendored) appears in the empty folder state, static under `prefers-reduced-motion`. Icons come from `lucide-react` (ISC); text uses one self-hosted variable font under the SIL Open Font License.

## Consequences

Good:

- One accessible primitive library for every interactive component, including drag-and-drop in slice 4.
- Tokens are plain CSS: they work in the share page bundle (slice 6) without React.
- No external font or icon requests; the CSP stays `'self'`.

Bad, costs and risks:

- We own the styling and the visual tests of every component.
- Two new runtime dependencies (`lucide-react`, the font files), each listed in the generated third-party notices.
- An upgrade of React Aria can change the two hashed `<style>` elements; `apps/web/src/headers.test.ts` catches it.
