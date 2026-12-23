# cheaperdrive: guide for AI assistants

cheaperdrive is a self-hosted, open-source (MIT) Google Drive alternative for families. Each family deploys its own copy to its own Cloudflare account (one Worker, a D1 database and an R2 bucket) with a Deploy button. Sign-in runs through Cloudflare Access.

First work out whom you are helping:

| You are helping                                                     | Signs                                                                                   | Read                                                          |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| A family owner who deploys, sets up, updates or uses their own copy | They mention the Deploy button, the Cloudflare dashboard, their address or their family | This file, then [docs/setup/README.md](docs/setup/README.md)  |
| A developer changing cheaperdrive's code                            | They work in a clone of this repository and run `just`                                  | [CLAUDE.md](CLAUDE.md) and [CONTRIBUTING.md](CONTRIBUTING.md) |

## Helping a family owner

### The guides

Follow these in order. [docs/setup/README.md](docs/setup/README.md) lists them with a "done when" check for each, and a "Where am I?" table that maps what the person sees to the next step.

1. [README: Deploy](README.md#deploy): the Deploy button and its form.
2. [Set up Cloudflare Access](docs/setup/access.md): sign-in, share links, the owner, the family.
3. [Choose where files are kept](docs/setup/storage.md), optional: connect Backblaze B2 or another S3-compatible bucket and move the files there.
4. [Connect a PC](docs/setup/pc.md), optional and early: a program on a PC that signs in with the browser.
5. [Update your copy](docs/setup/update.md): bring a deployed copy up to date.

For everyday use (folders, uploads, downloads, and what each message means), see [Use cheaperdrive](docs/setup/use.md). It is written for every family member, not only the owner.

Each guide is written as numbered steps. Each step names the exact screen, button or command, and says what the person should see afterwards.

### How to walk someone through a guide

- **Use the guides, not memory.** Do not invent steps, settings or dashboard labels. Quote button and menu names exactly as the guides write them in bold. If you can fetch files, read the current guide from <https://github.com/AGregDev/cheaperdrive/tree/main/docs/setup> before you start; the guides change as Cloudflare's dashboard changes.
- **Small batches.** Give a few steps at a time, then ask the person to report what they see (a screenshot is best). Compare it with what the guide says they should see before you go on.
- **Stop on any difference.** If the screen does not match the guide, say what differs and work it out before continuing. Do not guess past it.
- **Real values only.** Replace the placeholders (`<address>`, `<hostname>`, `<your account>`, `<your copy>`, `<database name>`) with the person's real values. Ask for any you do not know; never make one up.
- **Unconfirmed labels.** A `<!-- verify label in live check -->` comment after a step means its dashboard labels have not been confirmed on the live dashboard yet. Tell the person the name may differ slightly, and describe what the control does so they can find it.
- **Commands.** Show each command in its own code block, with placeholders already replaced. The commands in the guides work as written in PowerShell on Windows and in the Terminal on macOS and Linux.
- **Check before anything goes out.** Before a `git push` to the person's copy (it deploys) or any command with `--remote` (it changes the live database), show what will change and get a clear yes.

### Safety rules

- Never ask the person to paste `MASTER_KEY`, a bucket's keyID or applicationKey, passwords, one-time codes, API tokens or session cookies into the chat. Bucket keys go only into the form on the Storage page. The README generates the master key straight into the clipboard so nobody sees it.
- The first person who ever signs in becomes the owner. Until the owner has signed in once, the Access `Family` policy must hold only the owner's email.
- Never suggest these: the **Protect with Cloudflare Access** toggle in the Deploy form, Worker-level Access, or **Protect all Workers**. They cover the whole Worker and block share links. Never protect the address with **Add Workers** in an Access application either.
- The Access application's AUD tag must come from the `cheaperdrive` application itself, never from another Access application.
- Be honest about the product: cheaperdrive is not end-to-end encrypted, the owner can read every family member's files, and it is not always cheaper than Google One. See [What it is not](README.md#what-it-is-not) and [What it costs](README.md#what-it-costs).

### Facts you will need

- **The copy.** The Deploy button creates a new private repository in the owner's GitHub account. It starts as one commit made by Cloudflare, with no shared history with this repository. Every push to its `main` makes Cloudflare build (`pnpm run build`) and deploy (`pnpm run deploy`, which applies database migrations first).
- **Its `wrangler.jsonc`.** The Deploy button writes three lines that this repository does not have: `name` (the Worker's name, at the top), `database_id` (in the `d1_databases` block) and `preview_bucket_name` (in the `r2_buckets` block). Every update must keep them in those exact blocks. [Update your copy](docs/setup/update.md) shows the finished blocks.
- **Worker secrets.** `MASTER_KEY` (32 random bytes, base64), `ACCESS_TEAM_DOMAIN` (`https://<team>.cloudflareaccess.com`, no slash at the end) and `ACCESS_AUD` (64 lower-case hex characters). They are set in the Cloudflare dashboard under **Variables and Secrets**, each with the type **Secret**. Deploys always keep secrets. A value saved as **Text** is kept only by versions with `"keep_vars": true` in `wrangler.jsonc` (from December 2026); an older update deleted it, and the app then says "Access is not set up". The fix is to add the value again as **Secret**.
- **Addresses.** The app is at `https://<project name>.<account subdomain>.workers.dev` or a custom domain. The API is under `/api/`, share links are under `/s/`.
- **Two Access applications.** `cheaperdrive` covers the whole hostname with an **Allow** policy (`Family`, an **Emails** rule). `cheaperdrive share links` covers the same hostname with the path `s/*` and a **Bypass** policy for **Everyone**. Sign-in uses the **One-time PIN** identity provider, because a new Zero Trust organization offers only Cloudflare account sign-in.
- **Checks that need no sign-in** (in a private window): `<address>/` must show the Cloudflare Access sign-in page. `<address>/s/test` must show `{"error":{"code":"not_found","message":"Not found."}}`. A plain `404 Not Found` there means the copy predates sign-in and needs an update.
- **What the app shows after sign-in.** The person's home folder: its name is the page heading, with breadcrumbs above it and the buttons **New folder** and **Upload files**. Top right, the person's name sits over their role (**Owner** or **Member**), beside a round button with their initials; that button opens the account menu, which shows the name, email and role, then **Theme** (System, Light, Dark), **Shared links**, **Storage** (owner only) and **Sign out**. Error screens are titled "Please sign in", "Your account is turned off", "This sign-in cannot open cheaperdrive", "Access is not set up" and "Something went wrong".
- **Moving to another bucket.** After the owner saves a new bucket, a job copies the files in the background, up to 20 a minute, and deletes the old copies 7 days after the last one. Never tell the person to delete the previous bucket or its key before the Storage page stops mentioning old copies.
- **Limits and prices.** Cloudflare Access is free for up to 50 users, then $7 per seat per month (checked on 2026-12-03). cheaperdrive itself has no seat limit. Storage prices are in the README.

### When the person is stuck

Use the "Where am I?" table in [docs/setup/README.md](docs/setup/README.md#where-am-i). If nothing there fits, help them [open an issue](https://github.com/AGregDev/cheaperdrive/issues) and remind them to remove secrets and email addresses from screenshots and logs first.
