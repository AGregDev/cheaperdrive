# cheaperdrive

A self-hosted Google Drive alternative for families. You deploy your own copy to your own Cloudflare account, and your files live in your own bucket: Cloudflare R2 or any S3-compatible service.

Your files, your bucket, no lock-in, no scanning.

cheaperdrive itself never scans your files. Your storage provider's own terms still apply to what you keep in its bucket.

> **Status:** early development. A deploy today gives you only the app shell and a health check, no file features yet.

## Deploy

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/AGregDev/cheaperdrive)

The button copies this repository to your GitHub account and deploys it to your Cloudflare account. It creates the D1 database and the R2 bucket for you.

## What it is not

- **Not end-to-end encrypted.** Files are stored as-is in your bucket, so your storage provider can read them.
- **Not a backup on its own.** Each file has one copy in one bucket. If you want a second copy, use a tool such as [rclone](https://rclone.org) or [restic](https://restic.net).
- **Not always cheaper than Google One.** The cost depends on how much you store and which bucket you use. See [What it costs](#what-it-costs).

## What it costs

You pay Cloudflare and your storage provider directly. Cloudflare's free Workers and D1 tiers are likely enough for a family; the paid Workers plan costs $5 a month.

Storage cost per month in USD, checked on 2026-12-02. It assumes you download 10% of what you store each month.

| You store | Google One (plan you'd need) | Cloudflare R2 | Backblaze B2 |
| --------- | ---------------------------- | ------------- | ------------ |
| 100 GB    | $1.99 (100 GB)               | $1.35         | $0.63        |
| 500 GB    | $9.99 (2 TB)                 | $7.35         | $3.41        |
| 1 TB      | $9.99 (2 TB)                 | $14.85        | $6.88        |
| 2 TB      | $9.99 (2 TB)                 | $29.85        | $13.83       |
| 5 TB      | $19.99 (5 TB)                | $74.85        | $34.68       |

- **Cloudflare R2** needs no setup: the Deploy button creates the bucket. It is cheaper than Google One up to about 650 GB.
- **Backblaze B2** is the cheapest reliable option we found and takes a few minutes to connect in the settings page. It is cheaper than Google One up to about 1.4 TB, and again from about 2 TB to 2.9 TB.
- **Google One** is cheaper from about 1.5 TB to 2 TB and from about 3 TB to 5 TB, because its plans come in big steps. Google also sells 200 GB and 400 GB plans in some places; their prices change often.

How we got these numbers: R2 charges $0.015 per GB-month after 10 GB free, with no download fees ([R2 pricing](https://developers.cloudflare.com/r2/pricing/)). B2 charges $6.95 per TB-month after 10 GB free, with free downloads up to 3 times what you store ([B2 pricing](https://www.backblaze.com/cloud-storage/pricing)). Google One prices are the US prices on [Google's plans page](https://one.google.com/about/plans).

## License

MIT. See [LICENSE](LICENSE).
