import type { FolderListing } from "@cheaperdrive/api";
import { describe, expect, it } from "vitest";
import {
  ApiError,
  createApiClient,
  type FetchLike,
  hasErrorCode,
  rawFileUrl,
} from "./client";
import type { NamedItem } from "../folders/items";

const FOLDER = "01938a6e-7a00-7000-8000-000000000002";

const listing: FolderListing = {
  folder: { id: FOLDER, name: "alice", parentId: null },
  breadcrumbs: [{ id: FOLDER, name: "alice" }],
  folders: [],
  files: [],
  nextCursor: null,
};

/** A fake fetch that records calls and answers with `status` and `body`. */
function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn: FetchLike = (url, init) => {
    calls.push({ url, init });
    return Promise.resolve(
      new Response(
        status === 204
          ? null
          : typeof body === "string"
            ? body
            : JSON.stringify(body),
        { status, headers: { "Content-Type": "application/json" } },
      ),
    );
  };
  return { calls, api: createApiClient(fetchFn) };
}

describe("ApiClient", () => {
  it("GETs a folder page and parses it", async () => {
    const { calls, api } = fakeFetch(200, listing);
    await expect(api.getFolder(FOLDER, null)).resolves.toEqual(listing);
    expect(calls[0]?.url).toBe(`/api/folders/${FOLDER}`);
    expect(calls[0]?.init.method).toBe("GET");
    expect(calls[0]?.init.credentials).toBe("same-origin");
  });

  it("sends the cursor of the next page, encoded", async () => {
    const { calls, api } = fakeFetch(200, listing);
    await api.getFolder(FOLDER, "a+b/c");
    expect(calls[0]?.url).toBe(`/api/folders/${FOLDER}?cursor=a%2Bb%2Fc`);
  });

  it("POSTs JSON to create a folder", async () => {
    const created = {
      id: "01938a6e-7a00-7000-8000-000000000003",
      parentId: FOLDER,
      name: "Photos",
      createdAt: 1,
      updatedAt: 1,
    };
    const { calls, api } = fakeFetch(201, created);
    await expect(
      api.createFolder({ parentId: FOLDER, name: "Photos" }),
    ).resolves.toEqual(created);
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.body).toBe(
      JSON.stringify({ parentId: FOLDER, name: "Photos" }),
    );
    expect(new Headers(calls[0]?.init.headers).get("Content-Type")).toBe(
      "application/json",
    );
  });

  it("accepts the empty 204 of a cancel", async () => {
    const { calls, api } = fakeFetch(204, null);
    await expect(api.cancelUpload("u1")).resolves.toBeUndefined();
    expect(calls[0]?.url).toBe("/api/uploads/u1");
    expect(calls[0]?.init.method).toBe("DELETE");
  });

  it("turns an error body into an ApiError with its code and message", async () => {
    const { api } = fakeFetch(409, {
      error: { code: "name_conflict", message: "That name is taken." },
    });
    const error: unknown = await api
      .createFolder({ parentId: FOLDER, name: "x" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 409,
      code: "name_conflict",
      serverMessage: "That name is taken.",
    });
    expect(hasErrorCode(error, "name_conflict")).toBe(true);
    expect(hasErrorCode(error, "invalid_name")).toBe(false);
  });

  it("renames files and folders on their own routes", async () => {
    const { api, calls } = fakeFetch(200, {
      id: FOLDER,
      name: "Beach",
      parentId: FOLDER,
      createdAt: 1,
      updatedAt: 1,
    });
    await api.renameItem({ kind: "folder", id: FOLDER }, "Beach");
    expect(calls[0]?.url).toBe(`/api/folders/${FOLDER}`);
    expect(calls[0]?.init).toMatchObject({
      method: "PATCH",
      body: '{"name":"Beach"}',
    });
    // The fake answers with a folder, which is not a file.
    await expect(
      api.renameItem({ kind: "file", id: FOLDER }, "a.txt"),
    ).rejects.toMatchObject({ failure: "invalid-response" });
    expect(calls[1]?.url).toBe(`/api/files/${FOLDER}`);
  });

  it("sends only the kind and id of items", async () => {
    const { api, calls } = fakeFetch(200, { results: [] });
    const item: NamedItem = { kind: "file", id: FOLDER, name: "a.txt" };
    await api.trashItems([item]);
    await api.restoreItems([item]);
    await api.deleteItems([item]);
    expect(calls.map(({ url }) => url)).toEqual([
      "/api/items/trash",
      "/api/items/restore",
      "/api/items/delete",
    ]);
    for (const { init } of calls) {
      expect(init).toMatchObject({
        method: "POST",
        body: JSON.stringify({ items: [{ kind: "file", id: FOLDER }] }),
      });
    }
  });

  it("marks an error without a valid body as an invalid response", async () => {
    const { api } = fakeFetch(500, "Internal Server Error");
    await expect(api.getFolder(FOLDER, null)).rejects.toMatchObject({
      status: 500,
      code: undefined,
      failure: "invalid-response",
    });
  });

  it("rejects a 200 body that does not match the schema", async () => {
    const { api } = fakeFetch(200, { folder: { id: "nope" } });
    await expect(api.getFolder(FOLDER, null)).rejects.toMatchObject({
      status: 200,
      failure: "invalid-response",
    });
  });

  it("reports a fetch that throws as a network failure", async () => {
    const api = createApiClient(() =>
      Promise.reject(new TypeError("Failed to fetch")),
    );
    await expect(api.getUpload("u1")).rejects.toMatchObject({
      status: 0,
      failure: "network",
    });
  });

  it("passes an abort through unchanged", async () => {
    const controller = new AbortController();
    controller.abort();
    const abort = new DOMException("Aborted", "AbortError");
    const api = createApiClient(() => Promise.reject(abort));
    await expect(api.getFolder(FOLDER, null, controller.signal)).rejects.toBe(
      abort,
    );
  });
});

describe("rawFileUrl", () => {
  it("points at the raw route", () => {
    expect(rawFileUrl("abc")).toBe("/api/files/abc/raw");
  });
});
