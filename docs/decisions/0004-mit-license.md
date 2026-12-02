# 0004. MIT license

- Status: Accepted
- Date: 2026-12-02

## Context

cheaperdrive is open source. Families deploy their own copy through the Deploy button, which clones the repo into their own GitHub or GitLab account. Contributors and self-hosters need clear terms for copying, changing and running the code. The `LICENSE` file already exists with copyright holder `AGregDev` (see the decision log).

## Options considered

**A. MIT.**

- Pro: short and widely understood. Families can fork, change and run their copy with no obligations beyond keeping the notice.
- Pro: compatible with almost every dependency license in the npm and crates.io ecosystems.
- Con: anyone may build a closed-source paid service from the code.
- Con: no explicit patent grant.

**B. Apache-2.0.**

- Pro: permissive like MIT, plus an explicit patent grant and patent-retaliation clause.
- Con: longer text, and a `NOTICE` file convention that adds work to every fork.
- Con: little practical gain for a small family tool.

**C. AGPL-3.0.**

- Pro: anyone running a modified copy as a network service must publish their changes. This discourages closed hosted forks.
- Con: many companies and some contributors avoid AGPL code.
- Con: it adds a source-offer duty to every family that modifies its own copy. That is a burden for non-technical owners.

**D. Dual MIT / Apache-2.0 (the Rust convention).**

- Pro: matches most Rust crates.
- Con: two license texts for a project whose main code is TypeScript. Little gain over MIT alone.

## Decision

Option A. The whole repository (Worker, frontend, Rust CLI and hashing crate) is licensed under MIT. The copyright holder in `LICENSE` is `AGregDev`.

## Consequences

Good:

- No friction for families who fork through the Deploy button. Their copy is theirs.
- Easy reuse of the BLAKE3 WebAssembly build and the CLI by other projects.
- Contributions are accepted under the same license (inbound = outbound). No contributor license agreement is needed.

Bad, costs and risks:

- A third party can sell a hosted, closed version. We accept this. The product's value is "your bucket, your account", which a hosted service cannot copy without changing the model.
- No explicit patent grant from contributors.
- Dependencies must have licenses compatible with MIT distribution. Each new dependency already needs the owner's OK; its license is checked at that time. Copyleft licenses (GPL, AGPL) in shipped code are not allowed without a new decision.
- Bundled third-party code (for example the WebAssembly build of `blake3` or PDF.js if approved) keeps its own license notices in the build output.

## Open points

None.
