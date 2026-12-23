/** Rename, move, trash, restore and delete through the API (ADR 0023). */
import {
  CreatedFolder,
  ErrorBody,
  FileEntry,
  FolderListing,
  ItemResults,
  MAX_ITEMS,
  TrashList,
  type ItemRef,
} from "@cheaperdrive/api";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createApp } from "../src/app";
import { moveItems, restoreItems, trashItems } from "../src/items";
import { listTrash } from "../src/trash";
import { MAX_TREE_DEPTH } from "../src/tree";
import { findUser, type CurrentUser } from "../src/users";
import {
  api,
  clearBucket,
  racing,
  resetUsers,
  rows,
  signIn,
  uploadText,
  type TestUser,
} from "./helpers";

const app = createApp();
const DAY = 24 * 60 * 60 * 1000;
let alex: TestUser;
let sam: TestUser;

beforeEach(async () => {
  await resetUsers();
  await clearBucket();
  alex = await signIn(app, "alex@example.com");
  sam = await signIn(app, "sam@example.com");
});

async function folder(
  name: string,
  parentId = alex.homeId,
  user = alex,
): Promise<ItemRef> {
  const response = await api(app, user, "POST", "/api/folders", {
    json: { name, parentId },
  });
  return { kind: "folder", id: CreatedFolder.parse(await response.json()).id };
}

async function file(
  name: string,
  folderId = alex.homeId,
  user = alex,
): Promise<ItemRef> {
  const bytes = new TextEncoder().encode(name);
  const made = await uploadText(app, user, name, bytes, "text/plain", folderId);
  return { kind: "file", id: made.id };
}

async function act(
  action: "move" | "trash" | "restore" | "delete",
  items: ItemRef[],
  extra: Record<string, unknown> = {},
  user = alex,
) {
  const response = await api(app, user, "POST", `/api/items/${action}`, {
    json: { items, ...extra },
  });
  expect(response.status).toBe(200);
  return ItemResults.parse(await response.json()).results;
}

const outcomes = (results: { outcome: string }[]) =>
  results.map((result) => result.outcome);

/** Names of the folders and files in a folder, or the status when it is not 200. */
async function names(folderId = alex.homeId, user = alex) {
  const response = await api(app, user, "GET", `/api/folders/${folderId}`);
  if (response.status !== 200) {
    return response.status;
  }
  const page = FolderListing.parse(await response.json());
  return [...page.folders, ...page.files].map((entry) => entry.name);
}

async function trash(user = alex) {
  const response = await api(app, user, "GET", "/api/trash");
  return TrashList.parse(await response.json());
}

async function code(response: Response) {
  return ErrorBody.parse(await response.json()).error.code;
}

async function current(user: TestUser): Promise<CurrentUser> {
  const found = await findUser(env.DB, user.email);
  if (found === undefined) throw new Error("no such user");
  return found;
}

describe("PATCH /api/files/{id} and /api/folders/{id}", () => {
  it("renames, in NFC, and keeps the id and the modified time", async () => {
    const { id } = await file("a.txt");
    const before = FileEntry.parse(
      await (await api(app, alex, "GET", `/api/files/${id}`)).json(),
    );
    const response = await api(app, alex, "PATCH", `/api/files/${id}`, {
      json: { name: "Cafe\u0301.txt" },
    });
    expect(FileEntry.parse(await response.json())).toEqual({
      ...before,
      name: "Caf\u00e9.txt",
    });
    const photos = await folder("Photos");
    const renamed = await api(app, alex, "PATCH", `/api/folders/${photos.id}`, {
      json: { name: "photos" },
    });
    expect(CreatedFolder.parse(await renamed.json()).name).toBe("photos");
    expect(await names()).toEqual(["photos", "Caf\u00e9.txt"]);
    expect(
      await rows(
        z.object({ action: z.string(), old: z.string() }),
        "SELECT action, details ->> 'oldName' AS old FROM activity_events WHERE action LIKE '%.rename' ORDER BY rowid",
      ),
    ).toEqual([
      { action: "file.rename", old: "a.txt" },
      { action: "folder.rename", old: "Photos" },
    ]);
  });

  it("refuses a taken name, also between files and folders", async () => {
    const { id } = await file("a.txt");
    await file("b.txt");
    await folder("Photos");
    for (const name of ["B.TXT", "photos"]) {
      const response = await api(app, alex, "PATCH", `/api/files/${id}`, {
        json: { name },
      });
      expect(response.status).toBe(409);
      expect(await code(response)).toBe("name_conflict");
    }
  });

  it("refuses bad names, home folders, other people's items and trashed ones", async () => {
    const mine = await file("a.txt");
    const theirs = await file("b.txt", sam.homeId, sam);
    const patch = (path: string, name: string) =>
      api(app, alex, "PATCH", path, { json: { name } });
    expect(await code(await patch(`/api/files/${mine.id}`, "a/b"))).toBe(
      "invalid_name",
    );
    expect(await code(await patch(`/api/folders/${alex.homeId}`, "x"))).toBe(
      "invalid_request",
    );
    expect((await patch(`/api/files/${theirs.id}`, "x")).status).toBe(404);
    expect((await patch(`/api/folders/${sam.homeId}`, "x")).status).toBe(404);
    await act("trash", [mine]);
    expect((await patch(`/api/files/${mine.id}`, "x")).status).toBe(404);
  });
});

describe("POST /api/items/move", () => {
  it("moves files and folders with everything in them", async () => {
    const photos = await folder("Photos");
    const beach = await folder("Beach");
    await file("sea.jpg", beach.id);
    const note = await file("note.txt");
    const results = await act("move", [beach, note], { folderId: photos.id });
    expect(results).toEqual([
      { ...beach, outcome: "done", name: "Beach", folderId: photos.id },
      { ...note, outcome: "done", name: "note.txt", folderId: photos.id },
    ]);
    expect(await names()).toEqual(["Photos"]);
    expect(await names(photos.id)).toEqual(["Beach", "note.txt"]);
    expect(await names(beach.id)).toEqual(["sea.jpg"]);
  });

  it("leaves items whose name is taken, or numbers them", async () => {
    const photos = await folder("Photos");
    await file("a.txt", photos.id);
    const a = await file("A.txt");
    const b = await file("b.txt");
    expect(
      outcomes(await act("move", [a, b], { folderId: photos.id })),
    ).toEqual(["name_conflict", "done"]);
    expect(await names()).toEqual(["Photos", "A.txt"]);
    const [kept] = await act("move", [a], {
      folderId: photos.id,
      onConflict: "rename",
    });
    expect(kept).toMatchObject({ outcome: "done", name: "A (2).txt" });
  });

  it("gives items with one name from two folders different names", async () => {
    const [one, two, target] = [
      await folder("One"),
      await folder("Two"),
      await folder("Target"),
    ];
    const items = [
      await file("a.txt", one.id),
      await file("a.txt", two.id),
      await folder("a.txt", target.id),
    ].slice(0, 2);
    const results = await act("move", items, {
      folderId: target.id,
      onConflict: "rename",
    });
    expect(results.map((result) => result.name)).toEqual([
      "a (2).txt",
      "a (3).txt",
    ]);
  });

  it("does not move a folder into itself or below, or a home folder", async () => {
    const outer = await folder("Outer");
    const inner = await folder("Inner", outer.id);
    const home: ItemRef = { kind: "folder", id: alex.homeId };
    expect(
      outcomes(await act("move", [outer, home], { folderId: inner.id })),
    ).toEqual(["not_allowed", "not_allowed"]);
    expect(
      outcomes(await act("move", [outer], { folderId: outer.id })),
    ).toEqual(["not_allowed"]);
    expect(await names()).toEqual(["Outer"]);
  });

  it("says done for an item that is there already", async () => {
    const a = await file("a.txt");
    expect(
      outcomes(await act("move", [a, a], { folderId: alex.homeId })),
    ).toEqual(["done"]);
    expect(await names()).toEqual(["a.txt"]);
  });

  it("does not nest folders deeper than they can be opened", async () => {
    let deep = await folder("0");
    for (let level = 2; level < MAX_TREE_DEPTH; level += 1) {
      deep = await folder("x", deep.id);
    }
    const flat = await folder("Flat");
    const tall = await folder("Tall");
    const child = await folder("Child", tall.id);
    expect(
      outcomes(await act("move", [tall, flat], { folderId: deep.id })),
    ).toEqual(["not_allowed", "done"]);
    // A trashed sub-folder counts too: it can be restored there.
    await act("trash", [child]);
    expect(outcomes(await act("move", [tall], { folderId: deep.id }))).toEqual([
      "not_allowed",
    ]);
    expect(await names(flat.id)).toEqual([]);
  });

  it("keeps families apart: neither items nor targets of someone else", async () => {
    const theirs = await file("b.txt", sam.homeId, sam);
    const mine = await file("a.txt");
    expect(
      outcomes(await act("move", [theirs, mine], { folderId: alex.homeId })),
    ).toEqual(["not_found", "done"]);
    const response = await api(app, alex, "POST", "/api/items/move", {
      json: { items: [mine], folderId: sam.homeId },
    });
    expect(response.status).toBe(404);
    expect(await names(sam.homeId, sam)).toEqual(["b.txt"]);
  });

  it("never makes a loop when two folders move into each other at once", async () => {
    const [a, b] = [await folder("A"), await folder("B")];
    const user = await current(alex);
    const race = await Promise.all([
      moveItems(env.DB, user, { items: [a], folderId: b.id }),
      moveItems(env.DB, user, { items: [b], folderId: a.id }),
    ]);
    expect(race.flat().filter((r) => r.outcome === "done")).toHaveLength(1);
    expect(await names()).toHaveLength(1);
  });

  it("tries again when another request takes a name first", async () => {
    const target = await folder("Target");
    const a = await file("a.txt");
    const db = racing(() => file("a.txt", target.id));
    const [moved] = await moveItems(db, await current(alex), {
      items: [a],
      folderId: target.id,
      onConflict: "rename",
    });
    expect(moved).toMatchObject({ outcome: "done", name: "a (2).txt" });
    expect(await names()).toEqual(["Target"]);
  });

  it("puts nothing into a folder that is trashed or deleted meanwhile", async () => {
    const user = await current(alex);
    for (const gone of [["trash"], ["trash", "delete"]] as const) {
      const outer = await folder("Outer");
      const target = await folder("Target", outer.id);
      const items = [await file("a.txt"), await folder("A")];
      const db = racing(async () => {
        for (const action of gone) await act(action, [outer]);
      });
      const moved = await moveItems(db, user, { items, folderId: target.id });
      expect(outcomes(moved)).toEqual(["not_found", "not_found"]);
      expect(await names()).toEqual(["A", "a.txt"]);
      await act("trash", items);
    }
  });

  it("does not undo a rename that happens meanwhile", async () => {
    const target = await folder("Target");
    const a = await file("a.txt");
    const db = racing(() =>
      api(app, alex, "PATCH", `/api/files/${a.id}`, {
        json: { name: "b.txt" },
      }),
    );
    const moved = await moveItems(db, await current(alex), {
      items: [a],
      folderId: target.id,
    });
    expect(outcomes(moved)).toEqual(["not_found"]);
    expect(await names()).toEqual(["Target", "b.txt"]);
  });

  it(`takes ${String(MAX_ITEMS)} items in few queries, and no more`, async () => {
    const target = await folder("Target");
    const items: ItemRef[] = [];
    const statements = [];
    for (let n = 0; n < MAX_ITEMS; n += 1) {
      const id = crypto.randomUUID();
      items.push({ kind: "folder", id });
      statements.push(
        env.DB.prepare(
          `INSERT INTO folders (id, parent_id, owner_id, name, name_key, created_at, created_by, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?4, 1, ?3, 1)`,
        ).bind(id, alex.homeId, alex.id, `f${String(n)}`),
      );
    }
    await env.DB.batch(statements);
    let calls = 0;
    const db: Pick<D1Database, "prepare" | "batch"> = {
      prepare: (sql) => {
        calls += 1;
        return env.DB.prepare(sql);
      },
      batch: (list) => env.DB.batch(list),
    };
    const user = await current(alex);
    const moved = await moveItems(db, user, { items, folderId: target.id });
    expect(outcomes(moved)).toEqual(items.map(() => "done"));
    await trashItems(db, user, items);
    expect(outcomes(await restoreItems(db, user, items))).toEqual(
      items.map(() => "done"),
    );
    expect(calls).toBeLessThan(25);
    const response = await api(app, alex, "POST", "/api/items/trash", {
      json: { items: [...items, target] },
    });
    expect(await code(response)).toBe("invalid_request");
  });
});

describe("the trash", () => {
  it("hides a folder and all in it, and restores exactly that", async () => {
    const photos = await folder("Photos");
    const beach = await folder("Beach", photos.id);
    const sea = await file("sea.jpg", beach.id);
    const old = await file("old.jpg", photos.id);
    await act("trash", [old]);
    expect(outcomes(await act("trash", [photos]))).toEqual(["done"]);

    expect(await names()).toEqual([]);
    expect(await names(beach.id)).toBe(404);
    for (const path of [`/api/files/${sea.id}`, `/api/files/${sea.id}/raw`]) {
      expect((await api(app, alex, "GET", path)).status).toBe(404);
    }
    const upload = await api(app, alex, "POST", "/api/uploads", {
      json: { folderId: beach.id, name: "x", size: 1 },
    });
    expect(upload.status).toBe(404);

    const { items } = await trash();
    expect(items.map((item) => item.name)).toEqual(["Photos", "old.jpg"]);
    expect(items[1]?.restoreTo.id).toBe(alex.homeId);
    expect(items[0]).toMatchObject({ kind: "folder", size: null });

    expect(outcomes(await act("restore", [photos]))).toEqual(["done"]);
    expect(await names(photos.id)).toEqual(["Beach"]);
    expect(await names(beach.id)).toEqual(["sea.jpg"]);
    expect((await trash()).items.map((item) => item.name)).toEqual(["old.jpg"]);
  });

  it("writes one row for a folder, however much is in it", async () => {
    const photos = await folder("Photos");
    await file("a.jpg", photos.id);
    await act("trash", [photos]);
    expect(
      await rows(
        z.object({ n: z.number() }),
        `SELECT (SELECT count(*) FROM files WHERE trashed_at IS NOT NULL)
           + (SELECT count(*) FROM folders WHERE trashed_at IS NOT NULL) AS n`,
      ),
    ).toEqual([{ n: 1 }]);
  });

  it("restores to the home folder when the old folder is trashed, and numbers a taken name", async () => {
    const photos = await folder("Photos");
    const a = await file("a.txt", photos.id);
    await act("trash", [a]);
    await act("trash", [photos]);
    await file("a.txt");
    expect(await act("restore", [a])).toEqual([
      { ...a, outcome: "done", name: "a (2).txt", folderId: alex.homeId },
    ]);
  });

  it("does not restore into a folder that is trashed meanwhile", async () => {
    const photos = await folder("Photos");
    const a = await file("a.txt", photos.id);
    await act("trash", [a]);
    const db = racing(() => act("trash", [photos]));
    expect(outcomes(await restoreItems(db, await current(alex), [a]))).toEqual([
      "not_found",
    ]);
    expect(outcomes(await act("restore", [a]))).toEqual(["done"]);
    expect(await names()).toEqual(["a.txt"]);
  });

  it("finds a name also when the first 111 are taken", async () => {
    const a = await file("a.txt");
    await act("trash", [a]);
    const taken = ["a.txt"];
    for (let n = 2; n <= 111; n += 1) taken.push(`a (${String(n)}).txt`);
    await env.DB.prepare(
      `INSERT INTO folders (id, parent_id, owner_id, name, name_key, created_at, created_by, updated_at)
       SELECT 'taken-' || key, ?2, ?3, value, value, 0, ?3, 0 FROM json_each(?1)`,
    )
      .bind(JSON.stringify(taken), alex.homeId, alex.id)
      .run();
    const [back] = await act("restore", [a]);
    expect(back?.outcome).toBe("done");
    expect(back?.name).toMatch(/^a \(\d{4,7}\)\.txt$/);
  });

  it("frees the name, and lets two trashed items share one", async () => {
    const first = await file("a.txt");
    await act("trash", [first]);
    const second = await file("a.txt");
    await act("trash", [second]);
    expect(
      (await act("restore", [first, second])).map((result) => result.name),
    ).toEqual(["a.txt", "a (2).txt"]);
  });

  it("refuses home folders, and items of others or in the wrong state", async () => {
    const theirs = await file("b.txt", sam.homeId, sam);
    const mine = await file("a.txt");
    const home: ItemRef = { kind: "folder", id: alex.homeId };
    expect(outcomes(await act("trash", [home, theirs]))).toEqual([
      "not_allowed",
      "not_found",
    ]);
    // Not in the trash: neither restore nor delete touches it.
    expect(outcomes(await act("restore", [mine]))).toEqual(["not_found"]);
    expect(outcomes(await act("delete", [mine]))).toEqual(["not_found"]);
    await act("trash", [theirs], {}, sam);
    expect(outcomes(await act("restore", [theirs]))).toEqual(["not_found"]);
    expect(outcomes(await act("delete", [theirs]))).toEqual(["not_found"]);
    expect((await trash()).items).toEqual([]);
    expect((await trash(sam)).items).toHaveLength(1);
    expect(await names()).toEqual(["a.txt"]);
  });

  it("stops a share link, and starts it again after a restore", async () => {
    const photos = await folder("Photos");
    const a = await file("a.txt", photos.id);
    const made = await api(app, alex, "POST", "/api/shares", {
      json: { target: a, expiresInDays: 7 },
    });
    const { path } = z.object({ path: z.string() }).parse(await made.json());
    const visit = async () => (await api(app, sam, "GET", path)).status;
    expect(await visit()).toBe(200);
    await act("trash", [photos]);
    expect(await visit()).toBe(404);
    await act("restore", [photos]);
    expect(await visit()).toBe(200);
  });

  it("says when an item goes, and turns pages", async () => {
    const now = Date.now();
    const user = await current(alex);
    const items = [await file("a"), await file("b"), await folder("c")];
    for (const [n, item] of items.entries()) {
      await trashItems(env.DB, user, [item], now + (n === 2 ? 1 : 0));
    }
    const first = await listTrash(env.DB, user, undefined, 2);
    expect(first.items[0]).toMatchObject({
      name: "c",
      trashedAt: now + 1,
      deleteAfter: now + 1 + 30 * DAY,
    });
    const [at, id] = (first.nextCursor ?? "").split(".");
    const second = await listTrash(
      env.DB,
      user,
      { at: Number(at), id: id ?? "" },
      2,
    );
    expect(second.nextCursor).toBeNull();
    expect(
      [...first.items, ...second.items].map((item) => item.name).sort(),
    ).toEqual(["a", "b", "c"]);
    const bad = await api(app, alex, "GET", "/api/trash?cursor=x");
    expect(await code(bad)).toBe("invalid_request");
  });

  it("no longer shows or restores an item whose time is over", async () => {
    const user = await current(alex);
    const a = await file("a.txt");
    await trashItems(env.DB, user, [a], Date.now() - 31 * DAY);
    expect((await trash()).items).toEqual([]);
    expect(outcomes(await act("restore", [a]))).toEqual(["not_found"]);
  });
});

describe("deleting for good", () => {
  it("removes an item at once, with its bytes queued", async () => {
    const [a, b] = [await file("a.txt"), await file("b.txt")];
    await act("trash", [a, b]);
    expect(outcomes(await act("delete", [a]))).toEqual(["done"]);
    expect((await trash()).items.map((item) => item.name)).toEqual(["b.txt"]);
    expect(
      await rows(
        z.object({ object_key: z.string() }),
        "SELECT object_key FROM object_deletions",
      ),
    ).toEqual([{ object_key: `files/${a.id}` }]);
    expect(
      await rows(z.object({ id: z.string() }), "SELECT id FROM files"),
    ).toEqual([{ id: b.id }]);
  });

  it("empties only what the person has seen, and only their own", async () => {
    const user = await current(alex);
    const now = Date.now();
    const [seen, later, kept] = [
      await file("seen"),
      await file("later"),
      await file("kept"),
    ];
    const theirs = await file("theirs", sam.homeId, sam);
    await trashItems(env.DB, user, [seen], now - 10);
    await trashItems(env.DB, user, [later], now);
    await trashItems(env.DB, await current(sam), [theirs], now - 10);
    const response = await api(app, alex, "POST", "/api/trash/empty", {
      json: { trashedUpTo: now - 10 },
    });
    expect(response.status).toBe(204);
    expect(
      (
        await rows(
          z.object({ id: z.string() }),
          "SELECT id FROM files ORDER BY id",
        )
      ).map((row) => row.id),
    ).toEqual([later.id, kept.id, theirs.id].sort());
  });
});
