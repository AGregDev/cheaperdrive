# 0007. Family accounts with home folders, shared folders and quotas

- Status: Accepted
- Date: 2026-12-02

## Context

cheaperdrive replaces a family's shared Google One plan. Several people use it. Each needs private space, some folders are shared, and the person paying the bill may want to cap one heavy user. Identity comes from Cloudflare Access ([0003](0003-auth-with-cloudflare-access.md)). Multi-tenant hosting is a non-goal.

## Options considered

**A. Single user (owner only).**

- Pro: no permission model at all.
- Con: does not match the product. Family members would share one login or one view.

**B. Family accounts: one account per Access-allowed email, a private home folder, shared folders, optional quotas.**

- Pro: matches how families use Google Drive today.
- Con: every request needs a server-side permission check.

**C. Groups, roles and per-file ACLs like a business drive.**

- Pro: flexible.
- Con: too complex for families to understand and for us to test well.

## Decision

Option B.

- On the first request with a valid Access JWT carrying an `email` claim, the Worker creates a user and a private home folder. Emails are compared in lowercase. Service-token JWTs never create users.
- Roles are `owner` and `member`. How the owner is chosen is [0016](0016-owner-is-the-first-valid-login.md).
- Home folders are private in the app. Shared folders have a member list. Every request checks folder permissions on the server.
- Quotas are optional per user. The Worker enforces them twice: when an upload session starts (against the declared size) and when it completes (against the actual size of the stored object). A completion that would exceed the quota fails, and the multipart upload is aborted.
- The dashboard shows storage per user.

## Consequences

Good:

- Each family member signs in with their own identity and sees their own space.
- The two-step quota check stops both honest mistakes and a client that lies about the declared size.

Bad, costs and risks:

- **The owner can read every family member's files.** The owner controls the bucket and D1. The app hides home folders, but it cannot hide them from the account holder. The setup guide and the app must say this before family members move in.
- Two uploads that start at the same time can both pass the start check. The completion check catches this, but the user has already sent the bytes and loses that work.
- Removing an email from the Access allow-list blocks sign-in, but the account and its files remain.
- A changed email address looks like a new person and gets a new, empty account.
- Permission checks add D1 queries to each request, within the 50-queries-per-invocation limit on Workers Free ([D1 limits](https://developers.cloudflare.com/d1/platform/limits/)).

## Open points

- **What happens to a removed member's files?** Keep them, move them to the owner, or delete them after a grace period. This needs the owner's decision.
- **Do versions and trash count toward a user's quota?** Counting them is honest about the bill; not counting them is friendlier. This needs the owner's decision.
- **Should a session reserve its declared bytes** at start, so concurrent uploads cannot overshoot? This trades simplicity for fewer failed completions.
- **Email change.** Should the owner be able to merge an old account into a new email?
