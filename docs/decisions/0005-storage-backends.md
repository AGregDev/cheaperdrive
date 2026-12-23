# 0005. Storage backends: R2 binding and S3-compatible services

- Status: Accepted
- Date: 2026-12-02

## Context

The family's bucket is the source of truth. R2 is created by the Deploy button, so it needs no setup. But R2 costs $0.015 per GB-month with 10 GB free and no egress fees ([R2 pricing](https://developers.cloudflare.com/r2/pricing/)). Backblaze B2 costs $6.95 per TB-month, with the first 10 GB free, free egress up to 3x average monthly storage and free Class A, B and C calls ([B2 pricing](https://www.backblaze.com/cloud-storage/pricing)). Larger families save money on B2.

## Options considered

**A. R2 binding only.** Pro: simplest. Con: the most expensive option above about 200 GB, and the family cannot move to a cheaper bucket.

**B. S3 API only, R2 included.** Pro: one code path. Con: R2 would need an API token at setup, which breaks zero-setup deploys.

**C. R2 binding plus a generic S3 adapter behind one `StorageAdapter` interface.** Pro: zero setup by default, a cheaper choice in settings. Con: two implementations to test.

**D. Hetzner Storage Box.** Pro: cheapest at most sizes. Con: it is a file server (FTP, SFTP, SMB, WebDAV; [Storage Box](https://docs.hetzner.com/storage/storage-box/general/)) without multipart upload, in the EU only, and it would change the key layout. Rejected for v1.

## Decision

Option C. The `StorageAdapter` interface has: streaming `get` with an optional byte range; `head`; `delete`; `list` (for restore); and multipart `create`, `uploadPart`, `complete` and `abort`.

- **R2** uses the binding. `get` takes a range; `resumeMultipartUpload(key, uploadId)` continues an upload; `uploadPart` needs a stream of known length ([R2 Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)). The binding has no list-parts call, so D1 stores each part's number and ETag.
- **S3-compatible** services (Backblaze B2, Hetzner Object Storage, Wasabi and others) use signed `fetch` calls with `aws4fetch`. When signing for service `s3` without query signing, `aws4fetch` sets `X-Amz-Content-Sha256: UNSIGNED-PAYLOAD` ([source](https://github.com/mhart/aws4fetch/blob/master/src/main.js)), so part bodies are not hashed in the Worker. Whether B2 accepts `UNSIGNED-PAYLOAD` is to verify in slice 3, and so is passing `service` and `region` explicitly for non-AWS hosts.
- **No presigned URLs in v1.** All bytes pass through the Worker. R2 therefore needs no API token.
- **Part sizes** satisfy every backend. R2 needs at least 5 MiB except the last part, equal sizes, at most 10,000 parts ([R2 multipart](https://developers.cloudflare.com/r2/objects/upload-objects/)). B2 needs at least 5 MB and at most 5 GB per part ([B2 large files](https://www.backblaze.com/docs/cloud-storage-large-files)). Hetzner allows 10,000 parts of up to 5 GB ([Hetzner](https://docs.hetzner.com/storage/object-storage/overview/)). Parts also stay below the 100 MB request body limit.
- **R2 is the default.** B2 is recommended above about 200 GB. Settings offer provider presets with B2 first, a paste-in key form and a "test connection" check.

## Consequences

Good:

- Zero-setup start, cheaper storage a few minutes away, and no lock-in to one provider.
- One interface keeps upload, download and restore code provider-neutral.

Bad, costs and risks:

- Every byte crosses the Worker: one request per part, counted against 100,000 requests per day on Workers Free ([limits](https://developers.cloudflare.com/workers/platform/limits/)).
- R2 aborts incomplete multipart uploads after 7 days by default. Other providers may not; a cron job must abort stale sessions (to verify in slice 3).
- Each S3 call is a subrequest. Workers Free allows 50 per invocation, which limits batch jobs.
- B2's reliability claims and whether Worker-to-B2 traffic counts as free egress (PRODUCT.md open question 3) are to verify in slice 3.
- S3 "compatibility" varies. Each preset needs an integration test.

## Open points

- PRODUCT.md open question 1 (moving data between backends) is resolved in ADR [0021](0021-storage-locations-and-move-job.md).
