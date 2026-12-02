# Decision log

Small decisions, one line each. Major decisions get an ADR in this folder (`NNNN-title.md`).

| Date | Decision | Reason |
|---|---|---|
| 2026-12-02 | Project name `cheaperdrive` | Owner's choice. The name is free on GitHub, npm and crates.io. Because the name implies a price claim, the README carries an honest price comparison. |
| 2026-12-02 | Commits in this repo use the GitHub noreply address (repo-local `user.email`) | Keeps the owner's personal email out of the public history. |
| 2026-12-02 | MIT `LICENSE` copyright holder is `AGregDev` | Owner's choice. |
| 2026-12-02 | `.gitignore` ignores `.env*` and `.dev.vars*` but keeps `*.example` files | Secrets stay local, while committed example files document the required variables. |
| 2026-12-02 | `.gitattributes` with LF line endings is deferred to Phase 4 | Phase 1 is limited to LICENSE, README and .gitignore. The global `core.autocrlf` setting already stores LF in the repository. |
| 2026-12-02 | Recommend Backblaze B2 (through the S3 adapter) to families storing more than about 200 GB. R2 stays the zero-setup default behind the Deploy button. | Owner's criteria: cheaper, very reliable, easy to set up from the web app. B2 costs $6.95/TB-month with free egress up to 3x stored data, is replicated object storage, and needs only a key pasted into settings. R2 costs $15/TB-month. |
| 2026-12-02 | Hetzner Storage Box is not a v1 backend; it is an open question for after v1 | It is the cheapest option at most sizes, but it is a WebDAV file server without multipart upload, in the EU only. That fails the reliability bar while v1 keeps a single cloud copy, and it would change the `files/<id>` key layout. |
| 2026-12-02 | IDrive e2 and Wasabi are not recommended | Both bill at least 1 TB. IDrive's own pages list conflicting prices, and Wasabi rose to $7.99/TB-month in July 2026. |
| 2026-12-02 | Settings page offers storage-provider presets (B2 first) and a "test connection" check | Owner asked that cheaper storage be easy to set up from the web app. |
| 2026-12-02 | Phase 2 verification is a Prettier check on Markdown only | No code toolchain exists until Phase 4, so lint, type-check, tests and build do not apply yet. |
