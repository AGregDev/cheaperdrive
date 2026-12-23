# cheaperdrive

A self-hosted Google Drive alternative for families. You deploy your own copy to your own Cloudflare account, and your files live in your own bucket: Cloudflare R2 or any S3-compatible service.

Your files, your bucket, no lock-in, no scanning.

cheaperdrive itself never scans your files. Your storage provider's own terms still apply to what you keep in its bucket.

Everyone in the family gets their own account, and cheaperdrive sets no limit on how many people that is. A Google One plan can be shared with at most 5 other people. Sign-in runs through Cloudflare Access, which is free for up to 50 users.

> **Status:** early development. A deploy today gives you sign-in through Cloudflare Access, a private home folder for each family member, folders, uploads of files up to about 928 GiB, downloads, renaming, moving, a trash that keeps things for 30 days, and share links for people without an account. Versions, previews, search and shared folders come in later versions. [Use cheaperdrive](docs/setup/use.md) shows what works today.

## Deploy

Setting up takes three guides: this Deploy section, [Set up Cloudflare Access](docs/setup/access.md) and, later, [Update your copy](docs/setup/update.md). [docs/setup](docs/setup/README.md) lists them in order, with a check for each and a table of what to do when something looks wrong.

Using an AI assistant to help? Point it at this repository and ask it to read [AGENTS.md](AGENTS.md) first. That file tells it how to walk you through the guides safely.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/AGregDev/cheaperdrive)

The button copies this repository to your GitHub account and deploys it to your Cloudflare account. It creates the D1 database and the R2 bucket for you.

**Before you click:**

- Turn on R2 in your Cloudflare dashboard (**R2 Object Storage**). Cloudflare asks for a payment method even on the free tier; without it, creating the bucket fails.
- Generate the master key you will paste into the form. Keep it in your password manager: it encrypts the storage credentials you save later, and if you lose it you have to enter those credentials again.
  - Windows (PowerShell), copied to the clipboard without showing it: `[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)) | Set-Clipboard`
  - macOS or Linux: `openssl rand -base64 32`

**In the form:**

| Field                              | What to set                                                                                                                                                                                                 |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Git account                        | Connect GitHub and tick **Create private Git repository**.                                                                                                                                                  |
| Project name                       | Any name. If your GitHub account already has a repository called `cheaperdrive` (a fork, for example), pick another name such as `cheaperdrive-family`; otherwise the form imports that repository instead. |
| D1 database, R2 bucket             | Keep **Create new** and the suggested names. Location hints are optional: pick the region nearest your family.                                                                                              |
| `MASTER_KEY`                       | Paste the key you generated.                                                                                                                                                                                |
| `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` | Leave the placeholders. You set them when you set up Cloudflare Access.                                                                                                                                     |
| Build and deploy commands          | Keep `pnpm run build` and `pnpm run deploy`. The deploy command also applies the database migrations.                                                                                                       |
| Enable Preview builds              | Turn it **off**. Preview builds run other branches against your real database and bucket.                                                                                                                   |
| Protect with Cloudflare Access     | Leave it **off**. That toggle locks the whole address, which would block share links; cheaperdrive's own Access setup keeps `/s/*` open for them.                                                           |

If Cloudflare says _"You must reinstall the Cloudflare GitHub App to use templates"_, uninstall **Cloudflare Workers and Pages** at <https://github.com/settings/installations>, connect GitHub again from the form, and give the app access to **All repositories**: the form has to create a new repository. After the deploy you can narrow the app's access to that repository.

When the build finishes, open `https://<project name>.<your subdomain>.workers.dev/api/health`. It shows `{"status":"ok"}`.

> Until you set up Cloudflare Access, that address is public. Today it serves only the app shell and the health check.

Next, follow [Set up Cloudflare Access](docs/setup/access.md): it limits sign-in to your family's email addresses and makes you the owner.

To keep files in Backblaze B2 or another S3-compatible bucket instead of R2, follow [Choose where files are kept](docs/setup/storage.md), now or later.

Your copy does not update itself. To get new features and security fixes, follow [Update your copy](docs/setup/update.md).

## What it is not

- **Not end-to-end encrypted.** Files are stored as-is in your bucket, so your storage provider can read them.
- **Not a backup on its own.** Each file has one copy in one bucket. If you want a second copy, use a tool such as [rclone](https://rclone.org) or [restic](https://restic.net).
- **Not always cheaper than Google One.** The cost depends on how much you store and which bucket you use. See [What it costs](#what-it-costs).

## What it costs

You pay Cloudflare and your storage provider directly. Cloudflare's free Workers and D1 tiers are likely enough for a family; the paid Workers plan costs $5 a month.

There is no per-person price: every account shares the one bucket bill. Cloudflare Access, which handles sign-in, is free for up to 50 users; a bigger group needs a paid Zero Trust plan, $7 per seat per month (checked on 2026-12-03).

Storage cost per month in USD, checked on 2026-12-02. It assumes you download 10% of what you store each month.

| You store | Google One (plan you'd need) | Cloudflare R2 | Backblaze B2 |
| --------- | ---------------------------- | ------------- | ------------ |
| 100 GB    | $1.99 (100 GB)               | $1.35         | $0.63        |
| 500 GB    | $9.99 (2 TB)                 | $7.35         | $3.41        |
| 1 TB      | $9.99 (2 TB)                 | $14.85        | $6.88        |
| 2 TB      | $9.99 (2 TB)                 | $29.85        | $13.83       |
| 5 TB      | $19.99 (5 TB)                | $74.85        | $34.68       |

- **Cloudflare R2** needs no setup: the Deploy button creates the bucket. It is cheaper than Google One up to about 650 GB.
- **Backblaze B2** is the cheapest reliable option we found and takes about 10 minutes to connect: see [Choose where files are kept](docs/setup/storage.md). It is cheaper than Google One up to about 1.4 TB, and again from about 2 TB to 2.9 TB.
- **Google One** is cheaper from about 1.5 TB to 2 TB and from about 3 TB to 5 TB, because its plans come in big steps. Google also sells 200 GB and 400 GB plans in some places; their prices change often.

How we got these numbers: R2 charges $0.015 per GB-month after 10 GB free, with no download fees ([R2 pricing](https://developers.cloudflare.com/r2/pricing/)). B2 charges $6.95 per TB-month after 10 GB free, with free downloads up to 3 times what you store ([B2 pricing](https://www.backblaze.com/cloud-storage/pricing)). Google One prices are the US prices on [Google's plans page](https://one.google.com/about/plans).

## License

MIT. See [LICENSE](LICENSE).
