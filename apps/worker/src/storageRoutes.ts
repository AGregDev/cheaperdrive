/**
 * Storage settings, for the owner only (ADR 0005, 0009, 0021): read where
 * files are kept, test an S3-compatible bucket, and switch to it.
 *
 * Keys are write-only. Nothing here returns, logs or records them, and
 * errors from a bucket are turned into fixed sentences.
 */
import type {
  S3StorageInput,
  SaveStorageRequest,
  StorageSettings,
} from "@cheaperdrive/api";
import { StoragePreset } from "@cheaperdrive/api";
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { z as zod } from "zod";
import { KEY_VERSION, masterKey, sealCredentials } from "./credentials";
import { firstRow, type Db } from "./db";
import { ApiError } from "./errors";
import {
  commonErrors,
  errorContent,
  userSecurity,
  type AppEnv,
  type OpenS3,
  type RouteOptions,
} from "./routing";
import { S3Error } from "./s3";
import {
  SaveStorageRequestSchema,
  S3StorageInputSchema,
  StorageSettingsSchema,
  StorageTestResultSchema,
} from "./schemas";
import type { StorageAdapter } from "./storage";
import { KEEP_OLD_COPIES_MS } from "./storageMove";
import { R2_STORAGE_ID, storageIds, type StorageProvider } from "./storages";
import { uuidv7 } from "./uuid";

/** Where the connection test writes. Never a prefix that holds files (ADR 0006). */
export const PROBE_PREFIX = "cheaperdrive-test/";

const ActiveRow = zod.object({
  preset: StoragePreset,
  endpoint: zod.string(),
  bucket: zod.string(),
  region: zod.string(),
  access_key_hint: zod.string(),
  updated_at: zod.number(),
});

/** The current settings and the state of a move, without any key. */
export async function readStorageSettings(
  db: Db,
  env: unknown,
): Promise<StorageSettings> {
  const active = await firstRow(
    ActiveRow,
    db.prepare(
      `SELECT preset, endpoint, bucket, region, access_key_hint, updated_at
       FROM storage_settings WHERE is_active = 1 AND backend = 's3'`,
    ),
  );
  const { others } = await storageIds(db);
  const left = await firstRow(
    zod.object({
      files: zod.number(),
      bytes: zod.number(),
      failing: zod.number(),
    }),
    db
      .prepare(
        `SELECT count(*) AS files, ifnull(sum(v.size), 0) AS bytes,
           count(CASE WHEN c.attempts > 0 THEN 1 END) AS failing
         FROM versions v LEFT JOIN storage_copies c ON c.version_id = v.id
         WHERE v.storage_id IN (SELECT value FROM json_each(?1))`,
      )
      .bind(JSON.stringify(others)),
  );
  const old = await firstRow(
    zod.object({ files: zod.number(), last: zod.number().nullable() }),
    db.prepare(
      "SELECT count(*) AS files, max(queued_at) AS last FROM object_deletions WHERE moved = 1",
    ),
  );
  const moving = left !== undefined && left.files > 0;
  return {
    active:
      active === undefined
        ? { backend: "r2" }
        : {
            backend: "s3",
            preset: active.preset,
            endpoint: active.endpoint,
            bucket: active.bucket,
            region: active.region,
            accessKeyHint: active.access_key_hint,
            updatedAt: active.updated_at,
          },
    canStoreKeys: (await masterKey(env)) !== undefined,
    move: moving
      ? {
          filesLeft: left.files,
          bytesLeft: left.bytes,
          filesFailing: left.failing,
        }
      : null,
    oldCopies:
      old === undefined || old.files === 0 || old.last === null
        ? null
        : {
            files: old.files,
            deleteAfter: moving ? null : old.last + KEEP_OLD_COPIES_MS,
          },
  };
}

/** What a failed test tells the owner. The bucket's own text is never shown. */
function failureMessage(error: unknown): string {
  if (!(error instanceof S3Error)) {
    return "The bucket did not give back what was written to it.";
  }
  if (error.status === 0) {
    return "The endpoint did not answer. Check the endpoint address.";
  }
  if (error.code === "NoSuchBucket") {
    return "There is no bucket with this name at this endpoint.";
  }
  if (error.code === "SignatureDoesNotMatch") {
    return "The secret key does not belong to this key ID.";
  }
  if (error.code === "InvalidAccessKeyId" || error.status === 401) {
    return "The service does not know this key ID.";
  }
  if (error.code === "AuthorizationHeaderMalformed") {
    return "The region does not match this endpoint.";
  }
  if (error.status === 403) {
    return "The key may not read, write and delete files in this bucket.";
  }
  if (error.status >= 300 && error.status < 400) {
    return "The endpoint sent the request elsewhere. Check the endpoint and the region.";
  }
  if (error.status === 404) {
    return "There is no such bucket at this endpoint.";
  }
  return `The bucket refused a test request (HTTP ${String(error.status)}).`;
}

/**
 * Does with a small probe object everything the Worker later does with
 * files: write, read a range, start and cancel a large upload, delete.
 * `whileStored` runs while the probe exists. Throws `storage_test_failed`.
 */
async function testStorage(
  storage: StorageAdapter,
  whileStored: (key: string) => Promise<void> = () => Promise.resolve(),
): Promise<void> {
  const key = `${PROBE_PREFIX}${crypto.randomUUID()}`;
  const probe = crypto.getRandomValues(new Uint8Array(32));
  try {
    await storage.put(key, new Blob([probe]).stream(), probe.length);
    try {
      const stored = await storage.get(key, { offset: 8, length: 16 });
      const bytes =
        stored === null
          ? undefined
          : new Uint8Array(await new Response(stored.body).arrayBuffer());
      if (
        stored?.size !== probe.length ||
        bytes?.length !== 16 ||
        !bytes.every((byte, index) => byte === probe[index + 8])
      ) {
        throw new Error("storage: the probe came back different");
      }
      const uploadId = await storage.createMultipart(key);
      await storage.abortMultipart(key, uploadId);
      await whileStored(key);
    } finally {
      await storage.delete([key]);
    }
    if ((await storage.head(key)) !== null) {
      throw new Error("storage: the probe is still there after its delete");
    }
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    console.warn(
      `storage: connection test failed (${error instanceof S3Error ? error.message : "wrong content"})`,
    );
    throw new ApiError("storage_test_failed", failureMessage(error));
  }
}

/**
 * Throws `storage_in_use` when the probe shows up in another storage the
 * family uses. Two settings for one bucket (R2 also has an S3 address) would
 * make the move job copy files onto themselves and then delete them.
 */
async function refuseSameBucket(
  storages: StorageProvider,
  otherIds: readonly string[],
  key: string,
): Promise<void> {
  for (const id of otherIds) {
    let found: boolean;
    try {
      found = (await (await storages.byId(id)).head(key)) !== null;
    } catch (error) {
      console.warn(
        `storage: another bucket could not be compared (${error instanceof Error ? error.name : "unknown"})`,
      );
      throw new ApiError(
        "storage_unavailable",
        "The bucket that holds your files now cannot be reached. Save a working key for it first.",
      );
    }
    if (found) {
      throw new ApiError("storage_in_use");
    }
  }
}

function activityStatement(
  db: Db,
  userId: string,
  backend: SaveStorageRequest["backend"],
  now: number,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO activity_events (id, at, actor_user_id, action, target_kind, details)
       VALUES (?1, ?2, ?3, 'settings.storage', 'settings', json_object('backend', ?4))`,
    )
    .bind(uuidv7(now), now, userId, backend);
}

async function saveS3(
  c: Context<AppEnv>,
  storages: StorageProvider,
  openS3: OpenS3,
  input: S3StorageInput,
  now: number,
): Promise<void> {
  const db = c.env.DB;
  const key = await masterKey(c.env);
  if (key === undefined) {
    throw new ApiError("master_key_not_configured");
  }
  const existing = await firstRow(
    zod.object({ id: zod.string() }),
    db
      .prepare(
        `SELECT id FROM storage_settings
         WHERE backend = 's3' AND endpoint = ?1 AND bucket = ?2`,
      )
      .bind(input.endpoint, input.bucket),
  );
  const ids = await storageIds(db);
  const id = existing?.id ?? uuidv7(now);
  await testStorage(openS3(input), async (probe) => {
    // A new key for the bucket in use changes no storage, so there is
    // nothing to compare; the other buckets may even be unreachable.
    if (id !== ids.active) {
      await refuseSameBucket(
        storages,
        [ids.active, ...ids.others].filter((other) => other !== id),
        probe,
      );
    }
  });
  const sealed = await sealCredentials(
    key,
    { id, endpoint: input.endpoint, bucket: input.bucket },
    input,
  );
  const userId = c.get("user").id;
  // A bucket saved since `ids` was read was never compared with this one. It
  // could be the same bucket under another address, so then nothing is saved.
  const known = JSON.stringify([ids.active, ...ids.others, id]);
  const nothingNew = (list: string) =>
    `NOT EXISTS (SELECT 1 FROM storage_settings
       WHERE id NOT IN (SELECT value FROM json_each(${list})))`;
  const [, saved] = await db.batch([
    db
      .prepare(
        `UPDATE storage_settings SET is_active = 0, updated_at = ?2
         WHERE is_active = 1 AND id <> ?1 AND ${nothingNew("?3")}`,
      )
      .bind(id, now, known),
    db
      .prepare(
        `INSERT INTO storage_settings (id, backend, is_active, preset, endpoint, bucket, region,
           ciphertext, iv, key_version, access_key_hint, created_at, updated_at, updated_by)
         SELECT ?1, 's3', 1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10, ?11
         WHERE ${nothingNew("?12")}
         ON CONFLICT (id) DO UPDATE SET is_active = 1, preset = excluded.preset,
           region = excluded.region, ciphertext = excluded.ciphertext, iv = excluded.iv,
           key_version = excluded.key_version, access_key_hint = excluded.access_key_hint,
           updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      )
      .bind(
        id,
        input.preset,
        input.endpoint,
        input.bucket,
        input.region,
        sealed.ciphertext,
        sealed.iv,
        KEY_VERSION,
        input.accessKeyId.slice(-4),
        now,
        userId,
        known,
      ),
    // A working key may be what the failed files were waiting for.
    db.prepare("UPDATE storage_copies SET retry_at = 0"),
  ]);
  if (saved?.meta.changes !== 1) {
    throw new ApiError(
      "storage_in_use",
      "The storage settings were changed at the same time. Reload the page and try again.",
    );
  }
  await activityStatement(db, userId, "s3", now).run();
}

async function saveR2(
  c: Context<AppEnv>,
  storages: StorageProvider,
  now: number,
): Promise<void> {
  const db = c.env.DB;
  const ids = await storageIds(db);
  if (ids.active === R2_STORAGE_ID) {
    return;
  }
  await testStorage(await storages.byId(R2_STORAGE_ID));
  await db.batch([
    db
      .prepare(
        "UPDATE storage_settings SET is_active = 0, updated_at = ?1 WHERE is_active = 1",
      )
      .bind(now),
    activityStatement(db, c.get("user").id, "r2", now),
  ]);
}

const ownerErrors = (unsafe: boolean) => ({
  ...commonErrors(unsafe),
  403: errorContent(
    "`forbidden`: only the owner may use this route, and no service token; `csrf_rejected`: `Origin` is missing or another origin; `account_disabled`: the owner disabled this account.",
  ),
});

const getRoute = createRoute({
  method: "get",
  path: "/api/settings/storage",
  summary: "Read the storage settings",
  description:
    "Owner only. Where new files go, and how far a move between buckets has come. Keys are never returned.",
  security: userSecurity,
  responses: {
    200: {
      description: "The settings.",
      content: { "application/json": { schema: StorageSettingsSchema } },
    },
    ...ownerErrors(false),
  },
});

const testRoute = createRoute({
  method: "post",
  path: "/api/settings/storage/test",
  summary: "Test a bucket",
  description:
    "Owner only. Writes, reads and deletes a small test object. Saves nothing.",
  security: userSecurity,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: S3StorageInputSchema } },
    },
  },
  responses: {
    200: {
      description: "Every check passed.",
      content: { "application/json": { schema: StorageTestResultSchema } },
    },
    400: errorContent(
      "`storage_test_failed`: a check failed, `message` says which; `invalid_request`: a malformed body.",
    ),
    ...ownerErrors(true),
  },
});

const saveRoute = createRoute({
  method: "put",
  path: "/api/settings/storage",
  summary: "Choose where files are kept",
  description:
    "Owner only. Tests the bucket, then sends new files there. Existing files are copied in the background and stay usable; the old copies are deleted 7 days after the last file was copied. Saving the bucket in use again replaces its key.",
  security: userSecurity,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: SaveStorageRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "The new settings.",
      content: { "application/json": { schema: StorageSettingsSchema } },
    },
    400: errorContent(
      "`storage_test_failed`: a check failed, `message` says which; `invalid_request`: a malformed body.",
    ),
    409: errorContent(
      "`storage_in_use`: this is a bucket the family already uses, under another address.",
    ),
    ...ownerErrors(true),
    503: errorContent(
      "`master_key_not_configured`: MASTER_KEY is missing or malformed; `storage_unavailable`: the bucket in use now cannot be reached; `access_not_configured`: ACCESS_TEAM_DOMAIN or ACCESS_AUD is missing or invalid.",
    ),
  },
});

function requireOwner(c: Context<AppEnv>): void {
  if (c.get("user").role !== "owner") {
    throw new ApiError("forbidden", "Only the owner can change the storage.");
  }
}

/** Adds the storage settings routes to `app`. */
export function registerStorageRoutes(
  app: OpenAPIHono<AppEnv>,
  options: RouteOptions,
): void {
  app.openapi(getRoute, async (c) => {
    requireOwner(c);
    return c.json(await readStorageSettings(c.env.DB, c.env), 200);
  });

  app.openapi(testRoute, async (c) => {
    requireOwner(c);
    await testStorage(options.openS3(c.req.valid("json")));
    return c.json(StorageTestResultSchema.parse({ ok: true }), 200);
  });

  app.openapi(saveRoute, async (c) => {
    requireOwner(c);
    const input = c.req.valid("json");
    const storages = options.storage(c.env);
    const now = Date.now();
    await (input.backend === "s3"
      ? saveS3(c, storages, options.openS3, input, now)
      : saveR2(c, storages, now));
    return c.json(await readStorageSettings(c.env.DB, c.env), 200);
  });
}
