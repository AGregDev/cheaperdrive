import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const blake3 = "0".repeat(64);

describe("D1 schema (migration 0001)", () => {
  it("allows only one owner", async () => {
    const insert = env.DB.prepare(
      "INSERT INTO users (id, email, role, created_at) VALUES (?1, ?2, 'owner', 0)",
    );
    await insert.bind("owner-1", "first@example.com").run();
    await expect(
      insert.bind("owner-2", "second@example.com").run(),
    ).rejects.toThrow(/UNIQUE constraint failed/);
  });

  it("finds a file by FTS5 prefix search", async () => {
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO users (id, email, role, created_at) VALUES ('m1', 'm1@example.com', 'member', 0)",
      ),
      env.DB.prepare(
        `INSERT INTO folders (id, owner_id, name, name_key, is_home, created_at, created_by, updated_at)
         VALUES ('home-m1', 'm1', 'Home', 'home', 1, 0, 'm1', 0)`,
      ),
      // The file points at its version before the version exists: the
      // DEFERRABLE INITIALLY DEFERRED foreign key is checked at commit.
      env.DB.prepare(
        `INSERT INTO files (id, folder_id, owner_id, name, name_key, mime_type, size, blake3,
           current_version_id, created_at, created_by, updated_at)
         VALUES ('file-1', 'home-m1', 'm1', 'IMG_2034.jpg', 'img_2034.jpg', 'image/jpeg', 3, ?1,
           'version-1', 0, 'm1', 0)`,
      ).bind(blake3),
      env.DB.prepare(
        `INSERT INTO versions (id, file_id, object_key, size, blake3, mime_type, created_at, created_by)
         VALUES ('version-1', 'file-1', 'files/file-1', 3, ?1, 'image/jpeg', 0, 'm1')`,
      ).bind(blake3),
    ]);

    const { results } = await env.DB.prepare(
      `SELECT f.id FROM files_fts JOIN files f ON f.rid = files_fts.rowid
       WHERE files_fts MATCH ?1 AND f.trashed_at IS NULL`,
    )
      .bind('"img"*')
      .all();
    const rows = z.array(z.object({ id: z.string() })).parse(results);
    expect(rows.map((row) => row.id)).toEqual(["file-1"]);
  });
});
