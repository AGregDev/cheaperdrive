# 0022. Share link pages are rendered by the Worker, with one cookie per link

- Status: Accepted
- Date: 2026-12-23
- **Related:** changes parts of ADR [0017](0017-share-links-on-a-path.md) (share links on `/s/*`): the redirect, the single cookie and the rate limit. The rest of 0017 stands. Downloads follow ADR [0018](0018-preview-isolation.md).

## Context

ADR 0017 fixed where share links live and how tokens are made, and left the page itself open. It planned a redirect from `/s/<token>` to `/s/`, one share cookie, and rate limits. Building it raised four questions:

- People copy a link from the address bar and bookmark it. After a redirect that address no longer opens anything for the next person.
- Somebody can have two links open in two tabs. One cookie for both means the second link breaks the first.
- The Rate Limiting binding is generally available, but we found no official statement that Workers Free includes it. A family copy must deploy on the free plan.
- A visitor cannot load the web app's files, because Access protects them.

## Options considered

**A. Token in every address (`/s/<token>/folders/<id>`), no cookie.** Pro: simplest. Con: browsers store a download's source address with the file, so a forwarded file could carry the secret to the whole folder.

**B. Redirect and one cookie, as in ADR 0017.** Pro: the secret leaves the address bar. Con: copied addresses and bookmarks do not work, and two links clash.

**C. The page at the link's own address, and one cookie per link for everything under it.** Pro: copying and bookmarks work, two links work side by side, and the addresses of folders and downloads hold no secret. Con: the secret stays in the visitor's address bar and history, where they already had it.

For the page: a second small React app, or HTML from the Worker.

## Decision

Option C, with HTML from the Worker.

- **Addresses.** `/s/<token>` shows the shared file or folder and sets the cookie `__Host-share_<link id>`, which holds the token (`HttpOnly`, `Secure`, `SameSite=Lax`, until the browser closes). Folders inside are at `/s/v/<link id>/folders/<id>` and downloads at `/s/v/<link id>/files/<id>`. Without the cookie these answer that the link does not work.
- **What a visitor can open.** What the person who made the link can open, and only the shared file or what is inside the shared folder. Every request reads the link from D1 again: it must not be turned off or expired, its maker must not be disabled, and the target must not be in the trash. The path shown starts at the shared folder, and neither the names above it nor the maker's name is shown.
- **One answer for every dead link.** Unknown, expired and turned-off links get the same page with status 404. So does a link that was cut short. Short paths under `/s/` that cannot be a link keep the JSON `not_found` answer, which the setup guides use as a check.
- **Pages.** No script. The policy is `default-src 'none'` with styles and fonts from the same origin. Pages are `no-store`, `no-referrer` and `noindex`. The stylesheet (the app's tokens plus `visitor.css`) and the font are bundled into the Worker and served from `/s/assets/`.
- **Home folders cannot be shared.** One link would open everything the person has and will ever add.
- **Never expires** is possible only when chosen. The choices are 7, 30 (the default) and 90 days.
- **Record of use.** The first use in an hour writes `last_used_at` and one `share.open` activity event. No address or browser of the visitor is stored.
- **No rate limit.** A token has 256 random bits, so guessing is not a threat that a limit would change. Workers Free allows 100,000 requests a day for the whole copy, and a limit inside the Worker runs only after a request has been counted, so it would not protect them.

## Consequences

Good:

- The page works without JavaScript and is small.
- Nothing under `/s/` depends on the web app's build.

Bad, costs and risks:

- Workers Logs would record the address of every request, and with it the secret of each link that is opened. So `wrangler.jsonc` turns those lines off (`invocation_logs`), for `/api/*` as well. Lines the Worker writes itself stay.
- `/s/*` is the only part of the Worker that answers without sign-in, so it is the only way for a stranger to spend its free requests. A link shared in a public place can use up the copy's daily free requests. The owner can turn it off, but requests to a dead link still count.
- A whole folder cannot be downloaded at once: building a ZIP needs more CPU than Workers Free gives.
- Dates on the page are in UTC, because without script the page does not know the visitor's time zone.
