# cheaperdrive

A self-hosted Google Drive alternative for families. You deploy your own copy to your own Cloudflare account, and your files live in your own bucket: Cloudflare R2 or any S3-compatible service.

Your files, your bucket, no lock-in, no scanning.

> **Status:** early development. There is nothing to deploy yet.

## What it is not

- **Not end-to-end encrypted.** Files are stored as-is in your bucket, so your storage provider can read them.
- **Not a backup on its own.** Each file has one copy in one bucket. If you want a second copy, use a tool such as [rclone](https://rclone.org) or [restic](https://restic.net).
- **Not always cheaper than Google One.** The cost depends on how much you store and which bucket you use. An honest price comparison will be added here.

## License

MIT. See [LICENSE](LICENSE).
