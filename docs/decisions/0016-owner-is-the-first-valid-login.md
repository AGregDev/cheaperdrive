# 0016. The owner is the first valid login

- Status: Accepted
- Date: 2026-12-02

## Context

One user is the owner: they configure storage, retention, quotas and devices. PRODUCT.md open question 8 asked how the owner is chosen. Setup must stay short for a non-technical parent, but the owner role must not go to the wrong person.

## Options considered

**A. The first user with a valid Access JWT becomes the owner.**

- Pro: no extra setup variable. Deploy, sign in, done.
- Pro: no typo risk in a deploy-time setting.
- Con: if a family member is already on the Access allow-list and signs in first, they become the owner.

**B. An `OWNER_EMAIL` variable set at deploy.**

- Pro: the owner is fixed before anyone signs in. No race.
- Con: one more setup step. A typo or a different email casing locks the real owner out of admin until the variable is fixed and the Worker redeployed.
- Con: changing the owner later means changing a deploy variable.

**C. A one-time claim code shown at deploy or stored as a secret.**

- Pro: only the person with the code can become owner.
- Con: another secret to create, copy and enter. More setup than option B.

## Decision

Option A. The owner chose it for simpler setup and accepts that any allowed family member who signs in first could become the owner. These mitigations are required:

- **Atomic, exactly once.** The first-login path creates the user and assigns `owner` in one D1 `batch()`, which runs as a single transaction and rolls back as a whole on failure ([D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/)). D1 enforces at most one owner, for example with a [partial unique index](https://www.sqlite.org/partialindex.html) on the role column `WHERE role = 'owner'`, or a single-row setting that holds the owner's user ID. Two simultaneous first logins cannot both become owner; the loser becomes a member.
- **Only users can become owner.** A service-token JWT has no `email` ([0003](0003-auth-with-cloudflare-access.md)) and never takes the role.
- **Setup guide order.** Put only your own email in the Access allow-list. Sign in once. Check the dashboard says you are the owner. Only then add family emails.
- **Transfer.** The owner can transfer the role to another user in settings. The demotion and promotion run in one batch, demotion first, so the one-owner rule always holds.
- **Visible.** The dashboard shows who the owner is to every user.

## Consequences

Good:

- The shortest possible setup: no owner variable, no claim code.
- The role can move later without redeploying.

Bad, costs and risks:

- If the setup guide is not followed, the wrong person can become the owner and see settings, quotas and device tokens.
- Recovery from a wrong owner needs the Cloudflare account holder to change the row in D1 (for example with `wrangler d1 execute`). The setup guide must document this.
- The Cloudflare account holder is the real root in any case. They control the Worker, D1 and secrets, whatever the app says.
- The one-owner constraint is part of the D1 schema ([0019](0019-d1-schema.md)) and must be covered by tests, including concurrent first logins.

## Open points

None.
