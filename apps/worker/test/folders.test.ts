/**
 * Folder listing (pages, cursor, breadcrumbs, access) and folder creation
 * (names, conflicts, CSRF), through the app with real local D1.
 */
import {
  CreatedFolder,
  ErrorBody,
  FolderListing,
  type ErrorCode,
} from "@cheaperdrive/api";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createApp } from "../src/app";
import { encodeCursor, FILE_PAGE_SQL, FOLDER_PAGE_SQL } from "../src/folders";
import { MAX_TREE_DEPTH } from "../src/tree";
import { uuidv7 } from "../src/uuid";
import { api, resetUsers, rows, signIn, type TestUser } from "./helpers";

const app = createApp();

async function expectError(
  response: Response,
  status: number,
  code: ErrorCode,
): Promise<ErrorBody> {
  expect(response.status).toBe(status);
  const body = ErrorBody.parse(await response.json());
  expect(body.error.code).toBe(code);
  return body;
}

async function mkdir(
  user: TestUser,
  parentId: string,
  name: string,
): Promise<CreatedFolder> {
  const response = await api(app, user, "POST", "/api/folders", {
    json: { parentId, name },
  });
  expect(response.status).toBe(201);
  return CreatedFolder.parse(await response.json());
}

/** Inserts a file row and its version directly, as a finished upload would. */
async function insertFile(
  user: TestUser,
  folderId: string,
  name: string,
): Promise<string> {
  const fileId = uuidv7();
  const versionId = uuidv7();
  const now = Date.now();
  const blake3 = "0".repeat(64);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO files (id, folder_id, owner_id, name, name_key, mime_type, size, blake3,
         current_version_id, created_at, created_by, updated_at)
       VALUES (?1, ?2, ?3, ?4, lower(?4), 'text/plain', 1, ?5, ?6, ?7, ?3, ?7)`,
    ).bind(fileId, folderId, user.id, name, blake3, versionId, now),
    env.DB.prepare(
      `INSERT INTO versions (id, file_id, object_key, size, blake3, mime_type, created_at, created_by)
       VALUES (?1, ?2, ?3, 1, ?4, 'text/plain', ?5, ?6)`,
    ).bind(versionId, fileId, `files/${fileId}`, blake3, now, user.id),
  ]);
  return fileId;
}

async function list(
  user: TestUser,
  folderId: string,
  cursor?: string,
  pageApp = app,
): Promise<FolderListing> {
  const query =
    cursor === undefined ? "" : `?cursor=${encodeURIComponent(cursor)}`;
  const response = await api(
    pageApp,
    user,
    "GET",
    `/api/folders/${folderId}${query}`,
  );
  expect(response.status).toBe(200);
  return FolderListing.parse(await response.json());
}

let alex: TestUser;

beforeEach(async () => {
  await resetUsers();
  alex = await signIn(app, "alex@example.com");
});

describe("GET /api/folders/{id}", () => {
  it("lists an empty home folder", async () => {
    const listing = await list(alex, alex.homeId);
    expect(listing.folder).toEqual({
      id: alex.homeId,
      name: "alex",
      parentId: null,
    });
    expect(listing.breadcrumbs).toEqual([{ id: alex.homeId, name: "alex" }]);
    expect(listing.folders).toEqual([]);
    expect(listing.files).toEqual([]);
    expect(listing.nextCursor).toBeNull();
  });

  it("lists folders first, then files, by name key, with breadcrumbs root first", async () => {
    const photos = await mkdir(alex, alex.homeId, "Photos");
    const trip = await mkdir(alex, photos.id, "Trip");
    await mkdir(alex, trip.id, "b");
    await mkdir(alex, trip.id, "A");
    await insertFile(alex, trip.id, "c.txt");
    await insertFile(alex, trip.id, "B.txt");

    const listing = await list(alex, trip.id);
    expect(listing.folder).toEqual({
      id: trip.id,
      name: "Trip",
      parentId: photos.id,
    });
    expect(listing.breadcrumbs).toEqual([
      { id: alex.homeId, name: "alex" },
      { id: photos.id, name: "Photos" },
      { id: trip.id, name: "Trip" },
    ]);
    expect(listing.folders.map((folder) => folder.name)).toEqual(["A", "b"]);
    expect(listing.files.map((file) => file.name)).toEqual(["B.txt", "c.txt"]);
    expect(listing.files[0]).toMatchObject({
      folderId: trip.id,
      size: 1,
      mimeType: "text/plain",
    });
  });

  it("hides trashed items", async () => {
    const gone = await mkdir(alex, alex.homeId, "Gone");
    await env.DB.prepare(
      "UPDATE folders SET trashed_at = 1, trash_root_id = id WHERE id = ?1",
    )
      .bind(gone.id)
      .run();
    expect((await list(alex, alex.homeId)).folders).toEqual([]);
    const response = await api(app, alex, "GET", `/api/folders/${gone.id}`);
    await expectError(response, 404, "not_found");
  });

  it("pages across the boundary between folders and files", async () => {
    const small = createApp({ listingPageSize: 2 });
    for (const name of ["f1", "f2", "f3"]) {
      await mkdir(alex, alex.homeId, name);
    }
    for (const name of ["a.txt", "b.txt", "c.txt"]) {
      await insertFile(alex, alex.homeId, name);
    }

    const pages: FolderListing[] = [];
    let cursor: string | undefined;
    do {
      const page = await list(alex, alex.homeId, cursor, small);
      pages.push(page);
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);

    expect(
      pages.map((page) => [
        page.folders.map((folder) => folder.name),
        page.files.map((file) => file.name),
      ]),
    ).toEqual([
      [["f1", "f2"], []],
      [["f3"], ["a.txt"]],
      [[], ["b.txt", "c.txt"]],
    ]);
  });

  it("gives a cursor when folders exactly fill a page and files follow", async () => {
    const small = createApp({ listingPageSize: 2 });
    await mkdir(alex, alex.homeId, "f1");
    await mkdir(alex, alex.homeId, "f2");
    await insertFile(alex, alex.homeId, "a.txt");
    const first = await list(alex, alex.homeId, undefined, small);
    expect(first.folders.map((folder) => folder.name)).toEqual(["f1", "f2"]);
    expect(first.files).toEqual([]);
    expect(first.nextCursor).not.toBeNull();
    const second = await list(
      alex,
      alex.homeId,
      first.nextCursor ?? undefined,
      small,
    );
    expect(second.folders).toEqual([]);
    expect(second.files.map((file) => file.name)).toEqual(["a.txt"]);
    expect(second.nextCursor).toBeNull();
  });

  it("answers 400 for a bad cursor", async () => {
    for (const cursor of [
      "garbage!",
      "bm90LWpzb24",
      encodeCursor({ kind: "folder", key: "a", id: uuidv7() }).slice(0, 10),
      btoa(JSON.stringify({ kind: "other", key: "a", id: uuidv7() })),
    ]) {
      const response = await api(
        app,
        alex,
        "GET",
        `/api/folders/${alex.homeId}?cursor=${encodeURIComponent(cursor)}`,
      );
      await expectError(response, 400, "invalid_request");
    }
  });

  it("answers 404 for another user's folder and an unknown id, 400 for a malformed id", async () => {
    const sam = await signIn(app, "sam@example.com");
    await expectError(
      await api(app, sam, "GET", `/api/folders/${alex.homeId}`),
      404,
      "not_found",
    );
    await expectError(
      await api(app, alex, "GET", `/api/folders/${uuidv7()}`),
      404,
      "not_found",
    );
    await expectError(
      await api(app, alex, "GET", "/api/folders/not-a-uuid"),
      400,
      "invalid_request",
    );
  });
});

describe("POST /api/folders", () => {
  it("creates a folder with an event, stored in NFC", async () => {
    const folder = await mkdir(alex, alex.homeId, "Café");
    expect(folder.name).toBe("Café");
    expect(folder.parentId).toBe(alex.homeId);

    const [row] = await rows(
      z.object({
        name: z.string(),
        name_key: z.string(),
        owner_id: z.string(),
        created_by: z.string(),
      }),
      "SELECT name, name_key, owner_id, created_by FROM folders WHERE id = ?1",
      folder.id,
    );
    expect(row).toEqual({
      name: "Café",
      name_key: "café",
      owner_id: alex.id,
      created_by: alex.id,
    });
    const events = await rows(
      z.object({ actor_user_id: z.string(), details: z.string() }),
      `SELECT actor_user_id, details FROM activity_events
       WHERE action = 'folder.create' AND target_kind = 'folder' AND target_id = ?1`,
      folder.id,
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.actor_user_id).toBe(alex.id);
    expect(JSON.parse(events[0]?.details ?? "{}")).toEqual({
      name: "Café",
      parentId: alex.homeId,
    });
  });

  it("rejects names that differ only by case or normalisation", async () => {
    await mkdir(alex, alex.homeId, "Café");
    for (const name of ["Café", "CAFÉ", "café. "]) {
      await expectError(
        await api(app, alex, "POST", "/api/folders", {
          json: { parentId: alex.homeId, name },
        }),
        409,
        "name_conflict",
      );
    }
  });

  it("rejects a name that a file in the folder has", async () => {
    await insertFile(alex, alex.homeId, "notes");
    await expectError(
      await api(app, alex, "POST", "/api/folders", {
        json: { parentId: alex.homeId, name: "Notes" },
      }),
      409,
      "name_conflict",
    );
  });

  it("answers 400 invalid_name with the rule's message", async () => {
    const body = await expectError(
      await api(app, alex, "POST", "/api/folders", {
        json: { parentId: alex.homeId, name: "a/b" },
      }),
      400,
      "invalid_name",
    );
    expect(body.error.message).toBe("A name cannot contain /.");
    await expectError(
      await api(app, alex, "POST", "/api/folders", {
        json: { parentId: alex.homeId, name: ".." },
      }),
      400,
      "invalid_name",
    );
  });

  it("answers 400 invalid_request for other bad bodies", async () => {
    await expectError(
      await api(app, alex, "POST", "/api/folders", {
        json: { parentId: "nope", name: "ok" },
      }),
      400,
      "invalid_request",
    );
    await expectError(
      await api(app, alex, "POST", "/api/folders", {
        body: "{not json",
        headers: { "Content-Type": "application/json" },
      }),
      400,
      "invalid_request",
    );
    await expectError(
      await api(app, alex, "POST", "/api/folders", {
        body: "name=x",
        headers: { "Content-Type": "text/plain" },
      }),
      400,
      "invalid_request",
    );
  });

  it("answers 404 for another user's parent", async () => {
    const sam = await signIn(app, "sam@example.com");
    await expectError(
      await api(app, sam, "POST", "/api/folders", {
        json: { parentId: alex.homeId, name: "x" },
      }),
      404,
      "not_found",
    );
  });

  it("opens folders down to MAX_TREE_DEPTH and creates none below it", async () => {
    // chain[d] is the folder at depth d below the home folder (depth 0).
    const chain = [alex.homeId];
    const now = Date.now();
    const inserts = [];
    for (let depth = 1; depth <= MAX_TREE_DEPTH + 1; depth += 1) {
      const id = uuidv7();
      inserts.push(
        env.DB.prepare(
          `INSERT INTO folders (id, parent_id, owner_id, name, name_key, created_at, created_by, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?4, ?5, ?3, ?5)`,
        ).bind(id, chain.at(-1), alex.id, `d${String(depth)}`, now),
      );
      chain.push(id);
    }
    await env.DB.batch(inserts);
    const at = (depth: number): string => chain[depth] ?? "";

    const deepest = await list(alex, at(MAX_TREE_DEPTH));
    expect(deepest.breadcrumbs).toHaveLength(MAX_TREE_DEPTH + 1);
    await expectError(
      await api(app, alex, "GET", `/api/folders/${at(MAX_TREE_DEPTH + 1)}`),
      404,
      "not_found",
    );

    // A parent one level above the limit still takes a child...
    const child = await mkdir(alex, at(MAX_TREE_DEPTH - 1), "last");
    expect((await list(alex, child.id)).breadcrumbs).toHaveLength(
      MAX_TREE_DEPTH + 1,
    );
    // ...but a parent at the limit does not.
    const body = await expectError(
      await api(app, alex, "POST", "/api/folders", {
        json: { parentId: at(MAX_TREE_DEPTH), name: "too deep" },
      }),
      400,
      "invalid_request",
    );
    expect(body.error.message).toBe("Folders cannot be nested this deep.");
  });

  it("answers 403 csrf_rejected without Origin", async () => {
    await expectError(
      await api(app, alex, "POST", "/api/folders", {
        json: { parentId: alex.homeId, name: "x" },
        noOrigin: true,
      }),
      403,
      "csrf_rejected",
    );
  });
});

describe("the listing queries", () => {
  // Visitors with a share link can ask for any page, and D1 counts every row
  // a query reads, so a page must cost its own rows and not the folder's.
  it.each([
    [FOLDER_PAGE_SQL, "folders_live_name (<expr>=? AND name_key>?)"],
    [FILE_PAGE_SQL, "files_live_name (folder_id=? AND name_key>?)"],
  ])("start at the cursor in an index, without sorting", async (sql, index) => {
    const plan = await rows(
      z.object({ detail: z.string() }),
      `EXPLAIN QUERY PLAN ${sql}`,
      "folder",
      "m",
      "id",
      2,
    );
    expect(plan).toHaveLength(1);
    expect(plan[0]?.detail).toContain(index);
  });
});
