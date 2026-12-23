/**
 * The purge: it deletes what is due and nothing else. The last test compares
 * it with a plain model of the rules on random trees.
 */
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createApp } from "../src/app";
import type { Db } from "../src/db";
import { runHourlyJobs } from "../src/jobs";
import { r2Storage } from "../src/storage";
import { PURGE_BATCH, PURGE_CALLS, purgeTrash } from "../src/purge";
import {
  clearBucket,
  only,
  resetUsers,
  rows,
  signIn,
  type TestUser,
} from "./helpers";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
/** Trashed long enough ago, to the millisecond. */
const DUE = NOW - 30 * DAY;
let alex: TestUser;

beforeEach(async () => {
  await resetUsers();
  await clearBucket();
  alex = await signIn(createApp(), "alex@example.com");
});

function folder(
  id: string,
  parentId: string,
  trashedAt: number | null = null,
): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO folders (id, parent_id, owner_id, name, name_key, created_at, created_by, updated_at,
       trashed_at, trash_root_id)
     VALUES (?1, ?2, ?3, ?1, ?1, 1, ?3, 1, ?4, iif(?4 IS NULL, NULL, ?1))`,
  ).bind(id, parentId, alex.id, trashedAt);
}

/** A 10-byte file; the statements belong in one batch. */
function file(
  id: string,
  folderId: string,
  trashedAt: number | null = null,
): D1PreparedStatement[] {
  return [
    env.DB.prepare(
      `INSERT INTO files (id, folder_id, owner_id, name, name_key, mime_type, size, blake3,
         current_version_id, created_at, created_by, updated_at, trashed_at, trash_root_id)
       VALUES (?1, ?2, ?3, ?1, ?1, 'a/b', 10, ?4, 'v-' || ?1, 1, ?3, 1, ?5, iif(?5 IS NULL, NULL, ?1))`,
    ).bind(id, folderId, alex.id, "0".repeat(64), trashedAt),
    env.DB.prepare(
      `INSERT INTO versions (id, file_id, object_key, size, blake3, mime_type, created_at, created_by)
       VALUES ('v-' || ?1, ?1, 'files/' || ?1, 10, ?2, 'a/b', 1, ?3)`,
    ).bind(id, "0".repeat(64), alex.id),
    env.DB.prepare(
      "UPDATE users SET bytes_used = bytes_used + 10 WHERE id = ?1",
    ).bind(alex.id),
  ];
}

const Id = z.object({ id: z.string() });

async function ids(table: "files" | "folders"): Promise<string[]> {
  const found = await rows(
    Id,
    `SELECT id FROM ${table} WHERE id <> ?1 ORDER BY id`,
    alex.homeId,
  );
  return found.map((row) => row.id);
}

async function queued() {
  return rows(
    z.object({
      storage_id: z.string(),
      object_key: z.string(),
      moved: z.number(),
    }),
    "SELECT storage_id, object_key, moved FROM object_deletions ORDER BY storage_id, object_key",
  );
}

async function bytesUsed(): Promise<number | undefined> {
  const [row] = await rows(
    z.object({ bytes_used: z.number() }),
    "SELECT bytes_used FROM users WHERE id = ?1",
    alex.id,
  );
  return row?.bytes_used;
}

describe("purgeTrash", () => {
  it("deletes at 30 days and not a millisecond before", async () => {
    await env.DB.batch([
      ...file("due", alex.homeId, DUE),
      ...file("early", alex.homeId, DUE + 1),
      ...file("live", alex.homeId),
    ]);
    expect(await purgeTrash(env.DB, NOW)).toEqual({ files: 1, folders: 0 });
    expect(await ids("files")).toEqual(["early", "live"]);
    expect(await queued()).toEqual([
      { storage_id: "r2", object_key: "files/due", moved: 0 },
    ]);
    expect(await bytesUsed()).toBe(20);
  });

  it("follows the days in the settings", async () => {
    await env.DB.batch(file("a", alex.homeId, DUE));
    await env.DB.prepare("UPDATE retention_settings SET trash_days = 31").run();
    try {
      expect((await purgeTrash(env.DB, NOW)).files).toBe(0);
    } finally {
      await env.DB.prepare(
        "UPDATE retention_settings SET trash_days = 30",
      ).run();
    }
  });

  it("deletes a folder with everything in it, over passes and runs", async () => {
    const chain = ["f0", "f1", "f2", "f3", "f4"];
    await env.DB.batch([
      folder("f0", alex.homeId, DUE),
      ...chain.slice(1).map((id, n) => folder(id, `f${String(n)}`)),
      ...chain.flatMap((id) => file(`in-${id}`, id)),
    ]);
    expect(await purgeTrash(env.DB, NOW)).toEqual({ files: 5, folders: 3 });
    expect(await purgeTrash(env.DB, NOW)).toEqual({ files: 0, folders: 2 });
    expect(await ids("folders")).toEqual([]);
    expect(await bytesUsed()).toBe(0);
  });

  it("keeps an item trashed on its own until its own time, and the folders around it", async () => {
    await env.DB.batch([
      folder("gone", alex.homeId, 0),
      folder("inner", "gone"),
      ...file("own", "inner", DUE + 1),
      ...file("with", "inner"),
      folder("own-folder", "gone", DUE + 1),
      ...file("in-own-folder", "own-folder"),
    ]);
    await purgeTrash(env.DB, NOW);
    expect(await ids("files")).toEqual(["in-own-folder", "own"]);
    expect(await ids("folders")).toEqual(["gone", "inner", "own-folder"]);
    await purgeTrash(env.DB, NOW + 1);
    expect(await ids("files")).toEqual([]);
  });

  it("frees every version and the old copies of a bucket move", async () => {
    await env.DB.batch([
      ...file("a", alex.homeId, DUE),
      ...file("b", alex.homeId),
      env.DB.prepare(
        `INSERT INTO versions (id, file_id, object_key, size, blake3, mime_type, created_at, created_by, storage_id)
         VALUES ('v2', 'a', 'versions/a/v2', 5, ?1, 'a/b', 1, ?2, 'other')`,
      ).bind("0".repeat(64), alex.id),
      env.DB.prepare("UPDATE users SET bytes_used = bytes_used + 5"),
      env.DB.prepare(
        `INSERT INTO object_deletions (storage_id, object_key, queued_at, moved)
         VALUES ('old', 'files/a', 1, 1), ('old', 'files/b', 1, 1)`,
      ),
    ]);
    await purgeTrash(env.DB, NOW);
    expect(await queued()).toEqual([
      { storage_id: "old", object_key: "files/a", moved: 0 },
      { storage_id: "old", object_key: "files/b", moved: 1 },
      { storage_id: "other", object_key: "versions/a/v2", moved: 0 },
      { storage_id: "r2", object_key: "files/a", moved: 0 },
    ]);
    expect(await bytesUsed()).toBe(10);
  });

  it("keeps a file that is restored between its two steps", async () => {
    await env.DB.batch([
      folder("f", alex.homeId, DUE),
      ...file("a", "f"),
      ...file("b", alex.homeId, DUE),
    ]);
    const db: Pick<D1Database, "prepare" | "batch"> = {
      prepare: (sql) => env.DB.prepare(sql),
      batch: async (statements) => {
        await env.DB.prepare(
          "UPDATE folders SET trashed_at = NULL, trash_root_id = NULL",
        ).run();
        return env.DB.batch(statements);
      },
    };
    expect(await purgeTrash(db, NOW)).toEqual({ files: 1, folders: 0 });
    expect(await ids("files")).toEqual(["a"]);
    expect(await ids("folders")).toEqual(["f"]);
    expect(await queued()).toEqual([
      { storage_id: "r2", object_key: "files/b", moved: 0 },
    ]);
  });

  it("waits for an upload into the folder, and never takes a device's folder", async () => {
    await env.DB.batch([
      folder("uploading", alex.homeId, DUE),
      folder("backup", alex.homeId, DUE),
      env.DB.prepare(
        `INSERT INTO upload_sessions (id, user_id, quota_user_id, folder_id, file_id, is_new_file,
           version_id, name, mime_type, declared_size, part_size, part_count, object_key, status,
           created_at, updated_at, expires_at)
         VALUES ('s', ?1, ?1, 'uploading', 'x', 1, 'v', 'x', 'a/b', 1, 8388608, 1, 'files/x', 'active', 1, 1, ?2)`,
      ).bind(alex.id, NOW + 1),
      env.DB.prepare(
        `INSERT INTO devices (id, user_id, name, key_hash, target_folder_id, created_at, last_seen_at)
         VALUES ('d', ?1, 'PC', randomblob(32), 'backup', 1, 1)`,
      ).bind(alex.id),
    ]);
    try {
      expect((await purgeTrash(env.DB, NOW)).folders).toBe(0);
      await env.DB.prepare(
        "UPDATE upload_sessions SET status = 'expired'",
      ).run();
      expect((await purgeTrash(env.DB, NOW)).folders).toBe(1);
      expect(await ids("folders")).toEqual(["backup"]);
    } finally {
      await env.DB.prepare("DELETE FROM devices").run();
    }
  });

  it("works in batches within its call budget", async () => {
    await env.DB.batch([
      folder("f", alex.homeId, DUE),
      ...Array.from({ length: PURGE_BATCH + 1 }, (_, n) =>
        file(`a${String(n)}`, "f"),
      ).flat(),
    ]);
    let statements = 0;
    const db: Pick<D1Database, "prepare" | "batch"> = {
      prepare: (sql) => {
        statements += 1;
        return env.DB.prepare(sql);
      },
      batch: (list) => env.DB.batch(list),
    };
    expect((await purgeTrash(db, NOW)).files).toBe(PURGE_BATCH);
    expect(statements).toBeLessThanOrEqual(PURGE_CALLS);
    expect(await purgeTrash(db, NOW)).toEqual({ files: 1, folders: 1 });
  });

  it("reads rows for what it deletes, not for all there is", async () => {
    const others = 2_000;
    const numbers = `WITH RECURSIVE n (i) AS (
      SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${String(others)})`;
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO files (id, folder_id, owner_id, name, name_key, mime_type, size, blake3,
           current_version_id, created_at, created_by, updated_at)
         ${numbers} SELECT 'other-' || i, ?1, ?2, 'other-' || i, 'other-' || i, 'a/b', 10, ?3,
           'v-other-' || i, 1, ?2, 1 FROM n`,
      ).bind(alex.homeId, alex.id, "0".repeat(64)),
      env.DB.prepare(
        `INSERT INTO versions (id, file_id, object_key, size, blake3, mime_type, created_at, created_by)
         SELECT 'v-' || id, id, 'files/' || id, 10, blake3, 'a/b', 1, ?1 FROM files`,
      ).bind(alex.id),
      env.DB.prepare(
        `INSERT INTO upload_sessions (id, user_id, quota_user_id, folder_id, file_id, is_new_file,
           version_id, name, mime_type, declared_size, part_size, part_count, blake3, object_key,
           status, created_at, updated_at, expires_at)
         SELECT 's-' || id, ?1, ?1, folder_id, id, 1, current_version_id, name, 'a/b', 10, 5242880,
           1, blake3, 'files/' || id, 'completed', 1, 1, 1 FROM files`,
      ).bind(alex.id),
      env.DB.prepare(
        `INSERT INTO activity_events (id, at, actor_user_id, action)
         SELECT 'e-' || id, 1, ?1, 'file.upload' FROM files`,
      ).bind(alex.id),
    ]);
    const due = Array.from({ length: 20 }, (_, i) => `due-${String(i)}`);
    await env.DB.batch(
      due.flatMap((id) => [
        folder(`folder-${id}`, alex.homeId, DUE),
        ...file(id, `folder-${id}`),
        env.DB.prepare(
          `INSERT INTO share_links (id, token_hash, file_id, created_by, created_at)
           VALUES ('l-' || ?1, randomblob(32), ?1, ?2, 1)`,
        ).bind(id, alex.id),
      ]),
    );
    let read = 0;
    const counting: Db = {
      prepare: (sql) => env.DB.prepare(sql),
      batch: async <T>(statements: D1PreparedStatement[]) => {
        const results = await env.DB.batch<T>(statements);
        for (const { meta } of results) read += meta.rows_read;
        return results;
      },
    };
    expect(await purgeTrash(counting, NOW)).toEqual({ files: 20, folders: 20 });
    // One unindexed foreign key alone reads 20 times 2,000 rows.
    expect(read).toBeLessThan(5_000);
  });

  it("deletes the bytes in the same hourly run", async () => {
    await env.BUCKET.put("files/a", "bytes");
    await env.BUCKET.put("files/b", "bytes");
    await env.DB.batch([
      ...file("a", alex.homeId, DUE),
      ...file("b", alex.homeId),
    ]);
    await runHourlyJobs(env.DB, only(r2Storage(env.BUCKET)), NOW);
    const left = await env.BUCKET.list();
    expect(left.objects.map((object) => object.key)).toEqual(["files/b"]);
    expect(await queued()).toEqual([]);
  });

  it("agrees with a plain model on random trees", async () => {
    // A fixed seed: a failure must show again. (Mulberry32.)
    let seed = 20261223;
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
    };
    const mark = () => {
      const roll = random();
      if (roll < 0.6) return null;
      return roll < 0.7 ? 0 : roll < 0.85 ? DUE : DUE + 1;
    };
    interface Node {
      parent: string;
      mark: number | null;
    }
    for (let round = 0; round < 12; round += 1) {
      const folders = new Map<string, Node>();
      const files = new Map<string, Node>();
      const anyFolder = () =>
        [alex.homeId, ...folders.keys()][
          Math.floor(random() * (folders.size + 1))
        ] ?? alex.homeId;
      for (let n = 0; n < 12; n += 1) {
        folders.set(`d${String(round)}-${String(n)}`, {
          parent: anyFolder(),
          mark: mark(),
        });
      }
      for (let n = 0; n < 20; n += 1) {
        files.set(`f${String(round)}-${String(n)}`, {
          parent: anyFolder(),
          mark: mark(),
        });
      }
      await env.DB.batch([
        ...[...folders].map(([id, node]) => folder(id, node.parent, node.mark)),
        ...[...files].flatMap(([id, node]) => file(id, node.parent, node.mark)),
      ]);
      const isDue = (node: Node | undefined): boolean => {
        if (node === undefined) return false;
        return node.mark === null
          ? isDue(folders.get(node.parent))
          : node.mark <= DUE;
      };
      const keptFiles = [...files].filter(([, node]) => !isDue(node));
      const keptFolders = new Set(
        [...folders].filter(([, node]) => !isDue(node)).map(([id]) => id),
      );
      // Everything above something that stays has to stay as well.
      for (const node of [
        ...keptFiles.map(([, file]) => file),
        ...[...keptFolders].map((id) => folders.get(id)),
      ]) {
        let above = node?.parent;
        while (above !== undefined && folders.has(above)) {
          keptFolders.add(above);
          above = folders.get(above)?.parent;
        }
      }
      for (let run = 0; run < 6; run += 1) {
        await purgeTrash(env.DB, NOW);
      }
      expect(await ids("files")).toEqual(keptFiles.map(([id]) => id).sort());
      expect(await ids("folders")).toEqual([...keptFolders].sort());
      expect(await bytesUsed()).toBe(keptFiles.length * 10);
      await env.DB.batch([
        env.DB.prepare("DELETE FROM files"),
        env.DB.prepare("DELETE FROM folders WHERE id <> ?1").bind(alex.homeId),
        env.DB.prepare("UPDATE users SET bytes_used = 0"),
      ]);
    }
  });
});
