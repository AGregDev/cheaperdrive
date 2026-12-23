# 0024. A PC signs in with the person's own browser sign-in

- Status: Accepted
- Date: 2026-12-23

## Context

The PC app needs to call the Worker as a family member: to offer files that stay on the PC, and later to back up folders. Cloudflare Access sits in front of every request ([0003](0003-auth-with-cloudflare-access.md)), and it normally answers a program with a redirect to a sign-in page that a program cannot use. A person also has to see which PCs are connected and take one off.

## Options considered

**A. An Access service token per PC**, as ADR 0003 and [0010](0010-rust-backup-cli.md) planned.

- Pro: documented for years, and the Worker can limit it to some routes.
- Con: the owner has to create a token and a policy in the Cloudflare dashboard for each PC, and carry a secret to it by hand.

**B. Access Managed OAuth.** Access acts as an OAuth server for the application. The program opens the browser, the person signs in as usual, and the program gets an access token and a refresh token ([Managed OAuth](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/)).

- Pro: one switch for the owner, then each person connects their own PC. No secret is copied by hand.
- Pro: Access checks its policies again at each refresh.
- Con: Cloudflare marks it as beta.
- Con: the PC has all the rights of the person, not only some routes.

**C. Our own device codes on a path that Access lets through.**

- Con: our own sign-in code, open to the internet. That is what ADR 0003 avoids.

## Decision

Option B, chosen by the owner after a live test on a `workers.dev` address.

**Signing in.** `cheaperdrive connect <address>` asks the address without a token, reads from the `401` where to sign in, registers itself, and opens the browser. It uses PKCE, a random `state` and a callback on `127.0.0.1` with a free port. The sign-in server must be an `https` address under `cloudflareaccess.com`, and all its endpoints must be on that same address, so a wrong address cannot send a sign-in elsewhere. The program also names the address it wants to use, and Access refuses one that is not an application of the team (`invalid_target` in the live test).

**Being on the list.** After signing in, the program calls `POST /api/devices` and gets a random 32-byte key, once. The Worker stores only its SHA-256 hash. The program sends the key in the `Cheaperdrive-Device` header with every request. A request with the key of a disconnected PC, of another person or an unknown one gets `403 device_disconnected`.

**What the PC stores.** The address, the refresh token and the key, in the operating system's store for secrets (Credential Manager on Windows). Access tokens are only kept in memory.

**What disconnecting does.** It makes the Worker refuse the key at once, and the program forgets its sign-in when it hears so. It does **not** end the sign-in at Cloudflare: the Worker has no access to the Cloudflare account. Someone who copied the refresh token off a stolen PC could leave the header out and act as the person. So the key is for order between people who play fair, not a barrier against a thief. The page says so where a person disconnects a PC, and links to [the steps in Cloudflare](../setup/pc.md#a-pc-is-lost-or-stolen).

**Limits.** 20 PCs per person. "Last seen" is written at most every 15 minutes per PC, because D1 on the free plan allows 100,000 written rows a day.

## Consequences

Good:

- The Worker needs no second kind of identity. A PC's request carries a JWT with the person's email, like the browser's.
- Turning the feature off in Access stops all PCs, and nothing else.

Bad, costs and risks:

- A stolen, unlocked PC gives the person's full access until the owner ends the sign-in in Cloudflare. A browser that is still signed in has the same problem.
- A revoked access token kept working right after revoking in the live test. It can last up to its 15 minutes.
- The person signs in again when the grant ends (the guide sets two weeks).
- Managed OAuth is in beta. If it goes away, option A still works with the same `devices` table.

## Open points

- **Ending the sign-in of a stolen PC.** In a live test on 2026-12-23, revoking the user under Team & Resources > Users did not end it: for at least 80 seconds after the revoke was reported, the access token and the refresh both still worked. It was not confirmed that the revoke ended the browser's session. The guide therefore says to remove the person from the policy, which Cloudflare documents as checked at each refresh. That step, and **Revoke existing tokens** on the application, are not tested.
- **Two programs at once.** Both would use the same refresh token, and one may be told that the sign-in has ended. The Windows app runs in the background, so it needs a lock before it ships.

## What this changes in older ADRs

- **0003 and 0010:** the program does not use service tokens. The Worker keeps answering them with `403`.
- **0019:** migration `0004_devices.sql` replaces the empty `devices` table: `key_hash` instead of `access_client_id`, and `target_folder_id` may be empty until backup exists.
