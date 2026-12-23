# Architecture Decision Records

Major decisions for cheaperdrive, one file each. Small decisions are one line each in [log.md](log.md).

| Number | Title                                                                              | Status                                  | Date       | Link                                                                             |
| ------ | ---------------------------------------------------------------------------------- | --------------------------------------- | ---------- | -------------------------------------------------------------------------------- |
| 0001   | Hosting on a Cloudflare Worker with D1 and R2                                      | Accepted                                | 2026-12-02 | [0001-hosting-on-a-cloudflare-worker.md](0001-hosting-on-a-cloudflare-worker.md) |
| 0002   | No end-to-end encryption                                                           | Accepted                                | 2026-12-02 | [0002-no-end-to-end-encryption.md](0002-no-end-to-end-encryption.md)             |
| 0003   | Authentication with Cloudflare Access only                                         | Accepted                                | 2026-12-02 | [0003-auth-with-cloudflare-access.md](0003-auth-with-cloudflare-access.md)       |
| 0004   | MIT license                                                                        | Accepted                                | 2026-12-02 | [0004-mit-license.md](0004-mit-license.md)                                       |
| 0005   | Storage backends: R2 binding and S3-compatible services                            | Accepted                                | 2026-12-02 | [0005-storage-backends.md](0005-storage-backends.md)                             |
| 0006   | Object keys by ID, folder tree in D1, manifest in the bucket                       | Accepted                                | 2026-12-02 | [0006-object-keys-and-manifest.md](0006-object-keys-and-manifest.md)             |
| 0007   | Family accounts with home folders, shared folders and quotas                       | Accepted                                | 2026-12-02 | [0007-family-accounts.md](0007-family-accounts.md)                               |
| 0008   | Version history and trash with time-based purge                                    | Accepted                                | 2026-12-02 | [0008-versions-and-trash.md](0008-versions-and-trash.md)                         |
| 0009   | S3 credentials encrypted in D1 with a Worker-secret master key                     | Accepted                                | 2026-12-02 | [0009-encrypted-s3-credentials.md](0009-encrypted-s3-credentials.md)             |
| 0010   | Backup through a one-way Rust CLI                                                  | Accepted                                | 2026-12-02 | [0010-rust-backup-cli.md](0010-rust-backup-cli.md)                               |
| 0011   | No WebDAV and no two-way sync in v1                                                | Accepted                                | 2026-12-02 | [0011-no-webdav-no-two-way-sync.md](0011-no-webdav-no-two-way-sync.md)           |
| 0012   | Mobile: an installable PWA with share-sheet and camera upload                      | Accepted                                | 2026-12-02 | [0012-mobile-pwa.md](0012-mobile-pwa.md)                                         |
| 0013   | Frontend: React, Vite, TanStack Router and Query, accessible primitives            | Accepted                                | 2026-12-02 | [0013-frontend-stack.md](0013-frontend-stack.md)                                 |
| 0014   | TypeScript tooling: ESLint, Prettier, Vitest, Playwright with axe, Zod and OpenAPI | Accepted                                | 2026-12-02 | [0014-typescript-tooling.md](0014-typescript-tooling.md)                         |
| 0015   | Development environment: native Windows 11, mise, just, Docker for services only   | Accepted                                | 2026-12-02 | [0015-dev-environment.md](0015-dev-environment.md)                               |
| 0016   | The owner is the first valid login                                                 | Accepted                                | 2026-12-02 | [0016-owner-is-the-first-valid-login.md](0016-owner-is-the-first-valid-login.md) |
| 0017   | Share links on `/s/*` of the same hostname                                         | Accepted                                | 2026-12-02 | [0017-share-links-on-a-path.md](0017-share-links-on-a-path.md)                   |
| 0018   | Preview isolation: same origin with safe renderers                                 | Accepted                                | 2026-12-02 | [0018-preview-isolation.md](0018-preview-isolation.md)                           |
| 0019   | D1 schema                                                                          | Accepted, trash marking changed by 0023 | 2026-12-02 | [0019-d1-schema.md](0019-d1-schema.md)                                           |
| 0020   | Design system: React Aria Components with our own tokens                           | Accepted                                | 2026-12-08 | [0020-design-system-base.md](0020-design-system-base.md)                         |
| 0021   | Every version names its storage, and a job moves files between buckets             | Accepted                                | 2026-12-23 | [0021-storage-locations-and-move-job.md](0021-storage-locations-and-move-job.md) |
| 0022   | Share link pages are rendered by the Worker, with one cookie per link              | Accepted                                | 2026-12-23 | [0022-share-link-pages.md](0022-share-link-pages.md)                             |
| 0023   | Rename, move and trash: one mark per item, and a purge that asks again             | Accepted                                | 2026-12-23 | [0023-rename-move-and-trash.md](0023-rename-move-and-trash.md)                   |
| 0024   | A PC signs in with the person's own browser sign-in                                | Accepted                                | 2026-12-23 | [0024-connected-pcs.md](0024-connected-pcs.md)                                   |

## Template

Each ADR has a title `# NNNN. Title`, a status and a date, then **Context**, **Options considered**, **Decision**, **Consequences** and, if needed, **Open points**. A decision that changes is superseded by a new ADR; the old one stays for history.
