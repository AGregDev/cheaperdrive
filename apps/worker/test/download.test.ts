/**
 * File metadata and the raw download: headers (ADR 0018), ranges,
 * conditional requests, HEAD and access.
 */
import { ErrorBody, FileEntry, UploadSession } from "@cheaperdrive/api";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import {
  contentDisposition,
  etagMatches,
  parseRange,
  RAW_CSP,
} from "../src/files";
import { uuidv7 } from "../src/uuid";
import { api, clearBucket, resetUsers, signIn, type TestUser } from "./helpers";

const app = createApp();
const CONTENT = new TextEncoder().encode("hello, world");

let alex: TestUser;
let file: FileEntry;

async function uploadText(
  user: TestUser,
  name: string,
  bytes: Uint8Array,
  mimeType = "text/html",
): Promise<FileEntry> {
  const start = await api(app, user, "POST", "/api/uploads", {
    json: { folderId: user.homeId, name, size: bytes.length, mimeType },
  });
  const session = UploadSession.parse(await start.json());
  if (bytes.length > 0) {
    const part = await api(
      app,
      user,
      "PUT",
      `/api/uploads/${session.id}/parts/1`,
      {
        body: bytes,
        headers: { "Content-Length": String(bytes.length) },
      },
    );
    expect(part.status).toBe(200);
  }
  const done = await api(
    app,
    user,
    "POST",
    `/api/uploads/${session.id}/complete`,
    {
      json: { blake3: "cd".repeat(32) },
    },
  );
  expect(done.status).toBe(201);
  return FileEntry.parse(await done.json());
}

function raw(
  user: TestUser,
  id: string,
  headers: Record<string, string> = {},
  method = "GET",
): Promise<Response> {
  return api(app, user, method, `/api/files/${id}/raw`, { headers });
}

const VersionId = /^"([0-9a-f-]{36})"$/u;

beforeEach(async () => {
  await resetUsers();
  await clearBucket();
  alex = await signIn(app, "alex@example.com");
  file = await uploadText(alex, "page.html", CONTENT);
});

describe("GET /api/files/{id}", () => {
  it("returns the file entry", async () => {
    const response = await api(app, alex, "GET", `/api/files/${file.id}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(FileEntry.parse(await response.json())).toEqual(file);
  });

  it("answers 404 to another user, for an unknown id and for a trashed file; 400 for a malformed id", async () => {
    const sam = await signIn(app, "sam@example.com");
    for (const response of [
      await api(app, sam, "GET", `/api/files/${file.id}`),
      await api(app, alex, "GET", `/api/files/${uuidv7()}`),
    ]) {
      expect(response.status).toBe(404);
      expect(ErrorBody.parse(await response.json()).error.code).toBe(
        "not_found",
      );
    }
    await env.DB.prepare(
      "UPDATE files SET trashed_at = 1, trash_root_id = id WHERE id = ?1",
    )
      .bind(file.id)
      .run();
    for (const path of [`/api/files/${file.id}`, `/api/files/${file.id}/raw`]) {
      const trashed = await api(app, alex, "GET", path);
      expect(trashed.status).toBe(404);
    }
    const malformed = await api(app, alex, "GET", "/api/files/123");
    expect(malformed.status).toBe(400);
  });
});

describe("GET /api/files/{id}/raw", () => {
  it("streams the whole file with every safety header", async () => {
    const response = await raw(alex, file.id);
    expect(response.status).toBe(200);
    const headers = Object.fromEntries(response.headers);
    expect(headers).toMatchObject({
      "content-type": "text/html",
      "content-length": "12",
      "accept-ranges": "bytes",
      "cache-control": "private, no-cache",
      "content-disposition":
        "attachment; filename=\"page.html\"; filename*=UTF-8''page.html",
      "content-security-policy": RAW_CSP,
      "x-content-type-options": "nosniff",
    });
    expect(headers.etag).toMatch(VersionId);
    expect(await response.text()).toBe("hello, world");
  });

  it("serves ranges a-b, a- and -n with 206", async () => {
    for (const [range, body, contentRange] of [
      ["bytes=0-4", "hello", "bytes 0-4/12"],
      ["bytes=7-", "world", "bytes 7-11/12"],
      ["bytes=-5", "world", "bytes 7-11/12"],
      ["bytes=7-100", "world", "bytes 7-11/12"],
      ["bytes=-100", "hello, world", "bytes 0-11/12"],
    ]) {
      const response = await raw(alex, file.id, { Range: range ?? "" });
      expect(response.status, range).toBe(206);
      expect(response.headers.get("content-range")).toBe(contentRange);
      expect(response.headers.get("content-length")).toBe(String(body?.length));
      expect(await response.text()).toBe(body);
    }
  });

  it("answers 416 with the size for a range outside the file", async () => {
    for (const range of ["bytes=12-", "bytes=20-30", "bytes=-0"]) {
      const response = await raw(alex, file.id, { Range: range });
      expect(response.status, range).toBe(416);
      expect(response.headers.get("content-range")).toBe("bytes */12");
      expect(ErrorBody.parse(await response.json()).error.code).toBe(
        "range_not_satisfiable",
      );
    }
  });

  it("sends the whole file for several ranges or a malformed header", async () => {
    for (const range of [
      "bytes=0-1,4-5",
      "bytes=5-2",
      "items=0-1",
      "bytes=x-",
    ]) {
      const response = await raw(alex, file.id, { Range: range });
      expect(response.status, range).toBe(200);
      expect(await response.text()).toBe("hello, world");
    }
  });

  it("answers 304 when If-None-Match matches", async () => {
    const etag = (await raw(alex, file.id)).headers.get("etag") ?? "";
    const response = await raw(alex, file.id, { "If-None-Match": etag });
    expect(response.status).toBe(304);
    expect(response.headers.get("etag")).toBe(etag);
    expect(response.headers.get("cache-control")).toBe("private, no-cache");
    expect(await response.text()).toBe("");
    const weak = await raw(alex, file.id, {
      "If-None-Match": `"x", W/${etag}`,
    });
    expect(weak.status).toBe(304);
    const other = await raw(alex, file.id, { "If-None-Match": '"other"' });
    expect(other.status).toBe(200);
    await other.body?.cancel();
  });

  it("answers HEAD with the same headers and no body", async () => {
    const response = await raw(alex, file.id, { Range: "bytes=0-4" }, "HEAD");
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 0-4/12");
    expect(response.headers.get("content-security-policy")).toBe(RAW_CSP);
    expect(response.headers.get("content-disposition")).toMatch(
      /^attachment;/u,
    );
    expect(await response.text()).toBe("");
    const full = await raw(alex, file.id, {}, "HEAD");
    expect(full.status).toBe(200);
    expect(full.headers.get("etag")).toMatch(VersionId);
    expect(full.headers.get("content-length")).toBe("12");
    expect(full.headers.get("cache-control")).toBe("private, no-cache");
    expect(await full.text()).toBe("");
  });

  it("downloads an empty file, and any range of it is unsatisfiable", async () => {
    const empty = await uploadText(
      alex,
      "empty.txt",
      new Uint8Array(0),
      "text/plain",
    );
    const response = await raw(alex, empty.id);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-length")).toBe("0");
    expect(await response.text()).toBe("");
    const ranged = await raw(alex, empty.id, { Range: "bytes=-1" });
    expect(ranged.status).toBe(416);
    expect(ranged.headers.get("content-range")).toBe("bytes */0");
  });

  it("answers 404 to another user", async () => {
    const sam = await signIn(app, "sam@example.com");
    const response = await raw(sam, file.id);
    expect(response.status).toBe(404);
    expect(ErrorBody.parse(await response.json()).error.code).toBe("not_found");
  });

  it("encodes non-ASCII names and quotes in Content-Disposition", async () => {
    const odd = await uploadText(alex, 'résumé "final" 50%\\.txt', CONTENT);
    const response = await raw(alex, odd.id);
    expect(response.headers.get("content-disposition")).toBe(
      "attachment; filename=\"r_sum_ _final_ 50__.txt\"; filename*=UTF-8''r%C3%A9sum%C3%A9%20%22final%22%2050%25%5C.txt",
    );
    await response.body?.cancel();
  });
});

describe("raw download helpers", () => {
  it("parses ranges against the size", () => {
    expect(parseRange(undefined, 10)).toEqual({ kind: "full" });
    expect(parseRange("bytes=-", 10)).toEqual({ kind: "full" });
    expect(parseRange("bytes=0-0", 10)).toEqual({
      kind: "partial",
      start: 0,
      end: 0,
    });
    expect(parseRange("bytes=9-", 10)).toEqual({
      kind: "partial",
      start: 9,
      end: 9,
    });
    expect(parseRange("bytes=10-", 10)).toEqual({ kind: "unsatisfiable" });
    expect(parseRange("bytes=-0", 10)).toEqual({ kind: "unsatisfiable" });
  });

  it("handles 20+ digit values and values beyond Number.MAX_SAFE_INTEGER", () => {
    const twenty = "9".repeat(20);
    const unsafe = String(Number.MAX_SAFE_INTEGER + 2); // 9007199254740993
    const huge = "9".repeat(400); // Number() gives Infinity
    for (const big of [twenty, unsafe, huge]) {
      expect(parseRange(`bytes=${big}-`, 10)).toEqual({
        kind: "unsatisfiable",
      });
      expect(parseRange(`bytes=${big}-${big}`, 10)).toEqual({
        kind: "unsatisfiable",
      });
      expect(parseRange(`bytes=0-${big}`, 10)).toEqual({
        kind: "partial",
        start: 0,
        end: 9,
      });
      expect(parseRange(`bytes=3-${big}`, 10)).toEqual({
        kind: "partial",
        start: 3,
        end: 9,
      });
      expect(parseRange(`bytes=-${big}`, 10)).toEqual({
        kind: "partial",
        start: 0,
        end: 9,
      });
      expect(parseRange(`bytes=${big}-0`, 10)).toEqual({ kind: "full" });
    }
    // Leading zeros do not change the value.
    expect(parseRange(`bytes=${"0".repeat(30)}5-`, 10)).toEqual({
      kind: "partial",
      start: 5,
      end: 9,
    });
  });

  it("matches ETags weakly and with *", () => {
    expect(etagMatches('"a"', '"a"')).toBe(true);
    expect(etagMatches('W/"a"', '"a"')).toBe(true);
    expect(etagMatches("*", '"a"')).toBe(true);
    expect(etagMatches('"b"', '"a"')).toBe(false);
    expect(etagMatches(undefined, '"a"')).toBe(false);
  });

  it("escapes control characters and emoji in Content-Disposition", () => {
    expect(contentDisposition("a\u0001\u{1f600}(1)*'.txt")).toBe(
      "attachment; filename=\"a__(1)*'.txt\"; filename*=UTF-8''a%01%F0%9F%98%80%281%29%2A%27.txt",
    );
  });
});
