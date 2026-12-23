/**
 * The move job: copying between storages, resuming, failures, the purge of
 * old copies and the lease, with in-memory S3 buckets and the real R2 binding.
 */
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createApp } from "../src/app";
import type { Db } from "../src/db";
import { r2Storage } from "../src/storage";
import {
  KEEP_OLD_COPIES_MS,
  MOVE_BATCH,
  runStorageMove,
  type MoveOptions,
} from "../src/storageMove";
import { S3Error } from "../src/s3";
import { StorageUnavailableError, type StorageProvider } from "../src/storages";
import {
  clearBucket,
  resetUsers,
  rows,
  signIn,
  type TestUser,
} from "./helpers";
import { memoryBucket, type MemoryBucket } from "./memoryStorage";

const MINUTE = 60_000;
/** Bytes in a part: the least the job uses. Real buckets need 5 MiB. */
const PART = 1024 * 1024;
let alex: TestUser;
let buckets: Record<string, MemoryBucket>;
let now: number;

function bucket(id: string): MemoryBucket {
  const found = buckets[id];
  if (found === undefined) {
    throw new Error(`no bucket ${id}`);
  }
  return found;
}

const storages: StorageProvider = {
  active: () => Promise.reject(new Error("not used by the move job")),
  byId: (id) =>
    id === "r2"
      ? Promise.resolve(r2Storage(env.BUCKET))
      : Promise.resolve(bucket(id).adapter),
};

function move(options: MoveOptions = {}, db: Db = env.DB) {
  return runStorageMove(db, storages, { clock: () => now, ...options });
}

/** Makes `id` the active storage; `r2` means no active row. */
async function activate(id: string): Promise<void> {
  await env.DB.prepare(
    "UPDATE storage_settings SET is_active = 0, updated_at = ?1",
  )
    .bind(now)
    .run();
  if (id === "r2") {
    return;
  }
  buckets[id] ??= memoryBucket();
  await env.DB.prepare(
    `INSERT INTO storage_settings (id, backend, is_active, preset, endpoint, bucket, region,
       ciphertext, iv, key_version, access_key_hint, created_at, updated_at, updated_by)
     VALUES (?1, 's3', 1, 'custom', 'https://s3.example.com', ?1, 'x', x'00',
       x'000000000000000000000000', 1, 'hint', ?2, ?2, ?3)
     ON CONFLICT (id) DO UPDATE SET is_active = 1, updated_at = ?2`,
  )
    .bind(id, now, alex.id)
    .run();
}

function bytesOf(size: number, seed: number): Uint8Array {
  // A plain loop: Uint8Array.from with a callback is slow for large files.
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) {
    bytes[i] = (i * 7 + seed) % 251;
  }
  return bytes;
}

/** Adds a file whose object is in R2. Returns its version id and key. */
async function addFile(
  n: number,
  size = 10 + n,
): Promise<{ id: string; key: string; bytes: Uint8Array }> {
  const id = `v${String(n).padStart(3, "0")}`;
  const key = `files/f${String(n)}`;
  const bytes = bytesOf(size, n);
  await env.BUCKET.put(key, bytes);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO files (id, folder_id, owner_id, name, name_key, mime_type, size, blake3,
         current_version_id, created_at, created_by, updated_at)
       VALUES (?1, ?2, ?3, ?1, ?1, 'a/b', ?4, ?5, ?6, 1, ?3, 1)`,
    ).bind(`f${String(n)}`, alex.homeId, alex.id, size, "0".repeat(64), id),
    env.DB.prepare(
      `INSERT INTO versions (id, file_id, object_key, size, blake3, mime_type, created_at, created_by)
       VALUES (?1, ?2, ?3, ?4, ?5, 'a/b', 1, ?6)`,
    ).bind(id, `f${String(n)}`, key, size, "0".repeat(64), alex.id),
  ]);
  return { id, key, bytes };
}

/** Adds files 1 to `total`, all at once: one by one is slow on a busy machine. */
async function addFiles(
  total: number,
  size?: (n: number) => number,
): Promise<void> {
  await Promise.all(
    Array.from({ length: total }, (_, i) => addFile(i + 1, size?.(i + 1))),
  );
}

async function locations(): Promise<Record<string, string>> {
  const found = await rows(
    z.object({ id: z.string(), storage_id: z.string() }),
    "SELECT id, storage_id FROM versions ORDER BY id",
  );
  return Object.fromEntries(found.map((row) => [row.id, row.storage_id]));
}

async function count(sql: string): Promise<number> {
  const [row] = await rows(z.object({ n: z.number() }), sql);
  return row?.n ?? -1;
}

beforeEach(async () => {
  await resetUsers();
  await clearBucket();
  buckets = {};
  now = 1_800_000_000_000;
  alex = await signIn(createApp(), "alex@example.com");
});

describe("moving files", () => {
  it("does one query and nothing else for a family that only uses R2", async () => {
    await addFile(1);
    let queries = 0;
    const db: Db = {
      prepare: (sql) => {
        queries += 1;
        return env.DB.prepare(sql);
      },
      batch: () => Promise.reject(new Error("no writes expected")),
    };
    expect(await move({}, db)).toEqual({
      moved: 0,
      parts: 0,
      failed: 0,
      purged: 0,
    });
    expect(queries).toBe(1);
  });

  it("copies files byte for byte, keeps the old copies, and purges them 7 days after the last one", async () => {
    const files = [await addFile(1), await addFile(2), await addFile(3, 0)];
    await activate("a");
    expect((await move()).moved).toBe(3);
    expect(await locations()).toEqual({ v001: "a", v002: "a", v003: "a" });
    for (const file of files) {
      expect(bucket("a").objects.get(file.key)).toEqual(file.bytes);
      expect(await env.BUCKET.head(file.key)).not.toBeNull();
    }

    // A file added to R2 later (an upload that began before the switch)
    // moves too, and starts the 7 days again.
    now += 5 * 24 * 60 * MINUTE;
    const late = await addFile(4);
    expect((await move()).moved).toBe(1);
    now += KEEP_OLD_COPIES_MS - 1;
    expect((await move()).purged).toBe(0);
    expect(await env.BUCKET.head(late.key)).not.toBeNull();

    now += 1;
    expect((await move()).purged).toBe(4);
    for (const file of [...files, late]) {
      expect(await env.BUCKET.head(file.key)).toBeNull();
      expect(bucket("a").objects.has(file.key)).toBe(true);
    }
    expect(await count("SELECT count(*) AS n FROM object_deletions")).toBe(0);
  });

  it("keeps every old copy while one file cannot be moved", async () => {
    const good = await addFile(1);
    const bad = await addFile(2);
    await env.BUCKET.delete(bad.key);
    await activate("a");
    expect(await move()).toMatchObject({ moved: 1, failed: 1 });
    now += 3 * KEEP_OLD_COPIES_MS;
    expect(await move()).toMatchObject({ failed: 1, purged: 0 });
    expect(await env.BUCKET.head(good.key)).not.toBeNull();
    expect(await locations()).toEqual({ v001: "a", v002: "r2" });
  });

  it("does not switch a file whose copy has the wrong size", async () => {
    const file = await addFile(1);
    await activate("a");
    bucket("a").before = (operation, key) => {
      if (operation === "head") {
        bucket("a").objects.set(key, new Uint8Array(3));
      }
    };
    expect(await move()).toMatchObject({ moved: 0, failed: 1 });
    expect(await locations()).toEqual({ v001: "r2" });
    expect(await env.BUCKET.head(file.key)).not.toBeNull();

    // The failed file waits before the next attempt, then succeeds.
    bucket("a").before = () => undefined;
    expect(await move()).toMatchObject({ moved: 0, failed: 0 });
    now += 2 * MINUTE;
    expect(await move()).toMatchObject({ moved: 1 });
    expect(bucket("a").objects.get(file.key)).toEqual(file.bytes);
    expect(await count("SELECT count(*) AS n FROM storage_copies")).toBe(0);
  });

  it("stops a run after three failures", async () => {
    await addFiles(5);
    await activate("a");
    bucket("a").before = () => {
      throw new Error("bucket is down");
    };
    expect(await move()).toMatchObject({ moved: 0, failed: 3 });
  });

  it("moves at most one batch per run and finishes over later runs", async () => {
    await addFiles(MOVE_BATCH + 2);
    await activate("a");
    expect((await move()).moved).toBe(MOVE_BATCH);
    now += MINUTE;
    expect((await move()).moved).toBe(2);
  });

  it("stays inside 50 fetches and 50 D1 queries between two S3 buckets", async () => {
    await addFiles(40);
    await activate("a");
    await move();
    await move();
    await activate("b");
    bucket("a").calls.length = 0;
    let queries = 0;
    let batched = 0;
    const db: Db = {
      prepare: (sql) => {
        queries += 1;
        return env.DB.prepare(sql);
      },
      batch: (statements) => {
        batched += statements.length - 1;
        return env.DB.batch(statements);
      },
    };
    expect((await move({}, db)).moved).toBeGreaterThan(10);
    expect(
      bucket("a").calls.length + bucket("b").calls.length,
    ).toBeLessThanOrEqual(50);
    expect(queries - batched).toBeLessThanOrEqual(50);
  });
});

describe("large files", () => {
  it("copies in parts and resumes after a failure without sending parts again", async () => {
    const file = await addFile(1, 2 * PART + 100);
    await activate("a");
    let parts = 0;
    bucket("a").before = (operation) => {
      if (operation === "part") {
        parts += 1;
        if (parts === 2) {
          throw new Error("connection lost");
        }
      }
    };
    expect(await move({ partSize: PART })).toMatchObject({
      parts: 1,
      failed: 1,
      moved: 0,
    });
    now += 2 * MINUTE;
    expect(await move({ partSize: PART })).toMatchObject({
      parts: 2,
      moved: 1,
    });
    expect(bucket("a").uploads.size).toBe(0);
    const copied = bucket("a").objects.get(file.key);
    expect(copied?.length).toBe(file.bytes.length);
    expect(
      await crypto.subtle.digest("SHA-256", copied ?? new Uint8Array()),
    ).toEqual(await crypto.subtle.digest("SHA-256", file.bytes));
  });

  it("starts over when the bucket dropped the upload", async () => {
    await addFile(1, PART + 1);
    await activate("a");
    bucket("a").before = (operation) => {
      if (operation === "complete") {
        bucket("a").uploads.clear();
      }
    };
    expect(await move({ partSize: PART })).toMatchObject({ failed: 1 });
    bucket("a").before = () => undefined;
    now += 2 * MINUTE;
    expect(await move({ partSize: PART })).toMatchObject({
      parts: 2,
      moved: 1,
    });
  });

  it("cancels a half-made copy when the owner picks another bucket", async () => {
    await addFile(1, 2 * PART);
    await activate("a");
    bucket("a").before = (operation) => {
      if (operation === "part") {
        throw new Error("down");
      }
    };
    await move({ partSize: PART });
    expect(bucket("a").uploads.size).toBe(1);
    now += MINUTE;
    await activate("b");
    expect(await move({ partSize: PART })).toMatchObject({ moved: 1 });
    expect(bucket("a").uploads.size).toBe(0);
    expect(await locations()).toEqual({ v001: "b" });
  });
});

describe("switching again", () => {
  it("switches back without copying while the old copies are still there", async () => {
    const file = await addFile(1);
    await activate("a");
    await move();
    now += MINUTE;
    await activate("r2");
    bucket("a").calls.length = 0;
    expect((await move()).moved).toBe(1);
    expect(bucket("a").calls).toEqual([]);
    expect(await locations()).toEqual({ v001: "r2" });

    // Now the copy in `a` is the old one, and the live R2 object survives.
    now += KEEP_OLD_COPIES_MS;
    expect((await move()).purged).toBe(1);
    expect(bucket("a").objects.size).toBe(0);
    expect(await env.BUCKET.head(file.key)).not.toBeNull();
  });

  it("never deletes an object a version still points at", async () => {
    const file = await addFile(1);
    await activate("a");
    await env.DB.batch([
      env.DB.prepare("UPDATE versions SET storage_id = 'a'"),
      env.DB.prepare(
        "INSERT INTO object_deletions (storage_id, object_key, queued_at, moved) VALUES ('a', ?1, 1, 1)",
      ).bind(file.key),
    ]);
    bucket("a").objects.set(file.key, file.bytes);
    expect((await move()).purged).toBe(0);
    expect(bucket("a").objects.has(file.key)).toBe(true);
  });

  it("queues the new copy when the file was deleted during the copy", async () => {
    const file = await addFile(1);
    await activate("a");
    bucket("a").before = async (operation) => {
      if (operation === "head") {
        await env.DB.prepare("DELETE FROM files").run();
      }
    };
    await move();
    expect(
      await rows(
        z.object({
          storage_id: z.string(),
          object_key: z.string(),
          moved: z.number(),
        }),
        "SELECT storage_id, object_key, moved FROM object_deletions",
      ),
    ).toEqual([{ storage_id: "a", object_key: file.key, moved: 0 }]);
  });

  it("forgets a storage's keys once nothing uses it", async () => {
    await addFile(1);
    await activate("a");
    await move();
    await activate("r2");
    await move();
    const settings = "SELECT count(*) AS n FROM storage_settings";
    expect(await count(settings)).toBe(1);
    now += KEEP_OLD_COPIES_MS;
    await move();
    expect(await count(settings)).toBe(0);
  });
});

describe("before old copies are deleted", () => {
  /** Moves one file to `a` and lets the 7 days pass. */
  async function moved(n = 1) {
    const file = await addFile(n);
    await activate("a");
    await move();
    now += KEEP_OLD_COPIES_MS;
    return file;
  }

  it.each([
    ["missing", undefined],
    ["cut short", new Uint8Array(2)],
  ])("goes back to the old copy when the new one is %s", async (_, left) => {
    const file = await moved();
    bucket("a").objects.clear();
    if (left !== undefined) {
      bucket("a").objects.set(file.key, left);
    }
    expect(await move()).toMatchObject({ purged: 0, failed: 1 });
    expect(await locations()).toEqual({ v001: "r2" });
    expect(await env.BUCKET.head(file.key)).not.toBeNull();

    expect(await move()).toMatchObject({ moved: 1 });
    expect(bucket("a").objects.get(file.key)).toEqual(file.bytes);
    now += KEEP_OLD_COPIES_MS - 1;
    expect((await move()).purged).toBe(0);
    now += 1;
    expect((await move()).purged).toBe(1);
  });

  it("deletes nothing while the new bucket does not answer", async () => {
    const file = await moved();
    bucket("a").before = () => {
      throw new S3Error("HeadObject", 0, "Unknown");
    };
    expect((await move()).purged).toBe(0);
    expect(await env.BUCKET.head(file.key)).not.toBeNull();
    expect(await locations()).toEqual({ v001: "a" });
  });

  it("deletes nothing and stays put when both copies are damaged", async () => {
    const file = await moved();
    bucket("a").objects.clear();
    await env.BUCKET.put(file.key, "x");
    expect(await move()).toMatchObject({ purged: 0, failed: 1 });
    expect(await env.BUCKET.head(file.key)).not.toBeNull();
    expect(await locations()).toEqual({ v001: "a" });
  });

  it("is done when the owner has already deleted the old bucket", async () => {
    await moved();
    await activate("b");
    await move();
    now += KEEP_OLD_COPIES_MS;
    bucket("a").before = (operation) => {
      if (operation === "delete") {
        throw new S3Error("DeleteObjects", 404, "NoSuchBucket");
      }
    };
    await move();
    await move();
    expect(await count("SELECT count(*) AS n FROM object_deletions")).toBe(0);
  });
});

describe("a storage that cannot be opened", () => {
  it("counts as a failure, frees the lease and does not hold up the others", async () => {
    await addFile(1);
    await activate("a");
    await move();
    await addFile(2);
    await activate("b");
    const broken: StorageProvider = {
      ...storages,
      byId: (id) =>
        id === "r2"
          ? Promise.reject(new StorageUnavailableError("test"))
          : storages.byId(id),
    };
    expect(
      await runStorageMove(env.DB, broken, { clock: () => now }),
    ).toMatchObject({ moved: 1, failed: 1 });
    expect(await locations()).toEqual({ v001: "b", v002: "r2" });
    expect(
      await count(
        "SELECT count(*) AS n FROM storage_copies WHERE attempts = 1",
      ),
    ).toBe(1);
    expect(await count("SELECT count(*) AS n FROM job_leases")).toBe(0);
  });
});

describe("copies left from another target", () => {
  it("are cancelled before their files move, however many there are", async () => {
    await addFiles(7, (n) => PART + n);
    await activate("a");
    bucket("a").before = (operation) => {
      if (operation === "part") {
        throw new Error("down");
      }
    };
    for (let run = 0; run < 3; run += 1) {
      await move({ partSize: PART });
    }
    expect(bucket("a").uploads.size).toBe(7);
    await activate("b");
    for (let run = 0; run < 3; run += 1) {
      expect(await move({ partSize: PART })).toMatchObject({ failed: 0 });
    }
    expect(bucket("a").uploads.size).toBe(0);
    expect(new Set(Object.values(await locations()))).toEqual(new Set(["b"]));
  });

  it("are forgotten when the file has already arrived", async () => {
    await addFile(1);
    await activate("a");
    await move();
    await env.DB.prepare(
      "INSERT INTO storage_copies (version_id, target_id, object_key, attempts) VALUES ('v001', 'a', 'files/f1', 1)",
    ).run();
    await move();
    expect(await count("SELECT count(*) AS n FROM storage_copies")).toBe(0);
  });
});

describe("the lease", () => {
  it("lets one run work at a time and frees an expired lease", async () => {
    await addFile(1);
    await activate("a");
    await env.DB.prepare(
      "INSERT INTO job_leases (name, holder, expires_at) VALUES ('storage_move', 'other', ?1)",
    )
      .bind(now + MINUTE)
      .run();
    expect((await move()).moved).toBe(0);
    now += MINUTE;
    expect((await move()).moved).toBe(1);
    expect(await count("SELECT count(*) AS n FROM job_leases")).toBe(0);
  });

  it("writes nothing after another run took over", async () => {
    await addFile(1);
    await activate("a");
    bucket("a").before = async (operation) => {
      if (operation === "head") {
        await env.DB.prepare("UPDATE job_leases SET holder = 'other'").run();
      }
    };
    expect((await move()).moved).toBe(0);
    expect(await locations()).toEqual({ v001: "r2" });
    expect(await count("SELECT count(*) AS n FROM object_deletions")).toBe(0);
    expect(
      await count(
        "SELECT count(*) AS n FROM job_leases WHERE holder = 'other'",
      ),
    ).toBe(1);
  });
});
