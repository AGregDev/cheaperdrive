/**
 * Which bucket holds what (ADR 0021). New objects go to the active storage;
 * every version, upload session and queued delete names the storage it lives
 * in, so files stay readable while the move job copies them.
 */
import { z } from "zod";
import { masterKey, openCredentials } from "./credentials";
import { allRows, firstRow, type Db } from "./db";
import { s3Storage } from "./s3";
import { r2Storage, type StorageAdapter } from "./storage";

/** The storage id of the R2 binding, which has no `storage_settings` row. */
export const R2_STORAGE_ID = "r2";

/** A storage and the id that rows record for it. */
export interface ActiveStorage {
  id: string;
  adapter: StorageAdapter;
}

/** Opens storages by id. One provider serves one request or job run. */
export interface StorageProvider {
  /** Where new objects go. */
  active(): Promise<ActiveStorage>;
  /** The storage a row names. Throws {@link StorageUnavailableError}. */
  byId(id: string): Promise<StorageAdapter>;
}

/** A storage that cannot be opened: no such settings, or its key does not decrypt. */
export class StorageUnavailableError extends Error {
  constructor(reason: string) {
    super(`storage: unavailable (${reason})`);
    this.name = "StorageUnavailableError";
  }
}

const Bytes = z.union([
  z.instanceof(ArrayBuffer).transform((buffer) => new Uint8Array(buffer)),
  // D1 returns BLOBs as arrays of numbers.
  z.array(z.int().min(0).max(255)).transform((list) => Uint8Array.from(list)),
]);

const S3Row = z.object({
  id: z.string(),
  endpoint: z.string(),
  bucket: z.string(),
  region: z.string(),
  ciphertext: Bytes,
  iv: Bytes,
});

const S3_COLUMNS = "id, endpoint, bucket, region, ciphertext, iv";

/** The production {@link StorageProvider}: the R2 binding and `storage_settings`. */
export function storagesFor(env: Env): StorageProvider {
  const opened = new Map<string, StorageAdapter>([
    [R2_STORAGE_ID, r2Storage(env.BUCKET)],
  ]);

  async function open(row: z.infer<typeof S3Row>): Promise<StorageAdapter> {
    const key = await masterKey(env);
    if (key === undefined) {
      throw new StorageUnavailableError("MASTER_KEY is missing or malformed");
    }
    const credentials = await openCredentials(key, row, row);
    if (credentials === undefined) {
      throw new StorageUnavailableError("the stored key does not decrypt");
    }
    const adapter = s3Storage({
      endpoint: row.endpoint,
      bucket: row.bucket,
      region: row.region,
      ...credentials,
    });
    opened.set(row.id, adapter);
    return adapter;
  }

  async function byId(id: string): Promise<StorageAdapter> {
    const known = opened.get(id);
    if (known !== undefined) {
      return known;
    }
    const row = await firstRow(
      S3Row,
      env.DB.prepare(
        `SELECT ${S3_COLUMNS} FROM storage_settings WHERE id = ?1 AND backend = 's3'`,
      ).bind(id),
    );
    if (row === undefined) {
      throw new StorageUnavailableError("no such storage settings");
    }
    return open(row);
  }

  return {
    byId,
    async active() {
      const row = await firstRow(
        S3Row,
        env.DB.prepare(
          `SELECT ${S3_COLUMNS} FROM storage_settings
           WHERE is_active = 1 AND backend = 's3'`,
        ),
      );
      return row === undefined
        ? { id: R2_STORAGE_ID, adapter: r2Storage(env.BUCKET) }
        : { id: row.id, adapter: await open(row) };
    },
  };
}

/** The ids of every known storage: the active one, and the rest. */
export interface StorageIds {
  active: string;
  others: string[];
}

/** Reads which storages exist. The R2 binding always does. */
export async function storageIds(db: Db): Promise<StorageIds> {
  const found = await allRows(
    z.object({ id: z.string(), is_active: z.number() }),
    db.prepare(
      "SELECT id, is_active FROM storage_settings WHERE backend = 's3' ORDER BY created_at, id",
    ),
  );
  const active = found.find((row) => row.is_active === 1)?.id ?? R2_STORAGE_ID;
  return {
    active,
    others: [R2_STORAGE_ID, ...found.map((row) => row.id)].filter(
      (id) => id !== active,
    ),
  };
}
