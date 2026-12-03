# Security policy

## Supported versions

cheaperdrive is before 1.0. Only the latest commit on `main` gets security fixes. There are no release branches yet. If you deployed with the Deploy button, [update your copy](docs/setup/update.md) from `main` to get a fix.

## Report a vulnerability

Report it privately. **Do not open a public issue, discussion or pull request.**

1. Go to the repository's **Security** tab.
2. Click **Report a vulnerability**.
3. Fill in the form. Only the maintainers can see it.

## What to include

- What an attacker can do, and what they need first (for example: a family member's login, a share link, nothing at all).
- Steps to reproduce, or a proof of concept against a local copy (`just dev`).
- The commit you tested.
- Your suggested fix, if you have one.

Never test against someone else's deployment. Use your own copy or the local dev setup. Do not include real secrets, keys or other people's files in the report.

## What to expect

cheaperdrive is a small volunteer project, so responses are best effort.

- We aim to acknowledge your report within 7 days, but cannot guarantee it.
- We tell you whether we accept it, and keep you updated while we fix it.
- We credit you in the advisory unless you ask us not to.

## Scope

Read the threat model in [PRODUCT.md](PRODUCT.md#6-threat-model-in-plain-words) first. cheaperdrive is **not** end-to-end encrypted, and it says so. These are known limits, not vulnerabilities:

- The storage provider and Cloudflare can read the files. They are stored as-is.
- The family owner can read every family member's files. The owner controls the bucket and the database.
- The master key sits next to the data. It is a Worker secret in the same Cloudflare account. It only protects the stored S3 credentials if a D1 export leaks on its own.
- There is one copy of each file, in one bucket.

Out of scope:

- Attacks that need a compromised Cloudflare account, a compromised bucket, or the bucket's credentials.
- Attacks that need another person's device or session, beyond the limits the threat model sets (see the CLI token below).
- Deployments that ignore the setup guide, for example with Preview builds turned on.
- Denial of service through volume alone, and missing best-practice headers with no shown impact.

In scope, for example:

- Reaching the app or the API without passing Cloudflare Access.
- One family member reading or changing another member's private files through the app.
- Share links that work after they expire or are revoked, or that reach files they were not made for.
- Scripts from an uploaded file running in the app's origin (XSS).
- Stored S3 credentials leaking through the API, logs or error messages.
- A CLI service token reaching routes other than the backup routes.
- Problems in the backup CLI (`crates/cli`) or in this repository's CI and build.

## Disclosure

We fix the issue on `main`, then publish a GitHub security advisory that explains the problem and how to update. We ask you to wait for that advisory before you publish details, and to give us up to 90 days. If we cannot fix it in that time, we will agree on a date with you.
