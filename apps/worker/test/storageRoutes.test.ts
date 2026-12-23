/** The storage settings routes, the stored keys, and the storage provider. */
import { StorageSettings } from "@cheaperdrive/api";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createApp } from "../src/app";
import type { S3Config } from "../src/s3";
import { S3Error } from "../src/s3";
import { storagesFor } from "../src/storages";
import {
  accessHeaders,
  callApp,
  clearBucket,
  PROD_ORIGIN,
  resetUsers,
  rows,
  signIn,
  type TestUser,
} from "./helpers";
import { memoryBucket, type MemoryBucket } from "./memoryStorage";

const MASTER_KEY = btoa("k".repeat(32));
const PATH = "/api/settings/storage";
const SECRET = "test-only-secret-value";
const input = {
  backend: "s3",
  preset: "b2",
  endpoint: "https://s3.us-west-004.backblazeb2.com",
  bucket: "family-files",
  region: "us-west-004",
  accessKeyId: "test-only-key-1234",
  secretAccessKey: SECRET,
};

let remote: MemoryBucket;
let opened: S3Config[];
let app: ReturnType<typeof createApp>;
let owner: TestUser;
let member: TestUser;

async function call(
  user: TestUser,
  method: string,
  path = PATH,
  json?: unknown,
  masterKey: string | undefined = MASTER_KEY,
): Promise<Response> {
  return callApp(
    app,
    `${PROD_ORIGIN}${path}`,
    {
      method,
      headers: {
        ...accessHeaders(user.token),
        Origin: PROD_ORIGIN,
        ...(json === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: json === undefined ? null : JSON.stringify(json),
    },
    { set: { MASTER_KEY: masterKey } },
  );
}

const ErrorShape = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});
async function failure(response: Response) {
  const { error } = ErrorShape.parse(await response.json());
  return { status: response.status, ...error };
}

beforeEach(async () => {
  await resetUsers();
  await clearBucket();
  remote = memoryBucket();
  opened = [];
  app = createApp({
    openS3: (config) => {
      opened.push(config);
      return remote.adapter;
    },
  });
  owner = await signIn(app, "owner@example.com");
  member = await signIn(app, "member@example.com");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("who may use the settings", () => {
  it("answers 403 to a member on every route", async () => {
    for (const [method, path, body] of [
      ["GET", PATH, undefined],
      ["POST", `${PATH}/test`, input],
      ["PUT", PATH, input],
      ["PUT", PATH, { backend: "r2" }],
    ] as const) {
      expect((await call(member, method, path, body)).status).toBe(403);
    }
    expect(opened).toEqual([]);
  });
});

describe("saving a bucket", () => {
  it("starts on R2 and switches to a tested bucket", async () => {
    const before = StorageSettings.parse(
      await (await call(owner, "GET")).json(),
    );
    expect(before).toEqual({
      active: { backend: "r2" },
      canStoreKeys: true,
      move: null,
      oldCopies: null,
    });
    const response = await call(owner, "PUT", PATH, input);
    expect(response.status).toBe(200);
    expect(StorageSettings.parse(await response.json()).active).toMatchObject({
      backend: "s3",
      preset: "b2",
      bucket: "family-files",
      accessKeyHint: "1234",
    });
    // The probe is gone, and so is its multipart upload.
    expect(remote.objects.size).toBe(0);
    expect(remote.uploads.size).toBe(0);
  });

  it("never returns, logs or stores the key in plain text", async () => {
    const lines: unknown[] = [];
    for (const level of ["log", "warn", "error"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        lines.push(args);
      });
    }
    const saved = await (await call(owner, "PUT", PATH, input)).text();
    const read = await (await call(owner, "GET")).text();
    const dump = JSON.stringify([
      lines,
      await rows(z.unknown(), "SELECT * FROM storage_settings"),
      await rows(z.unknown(), "SELECT * FROM activity_events"),
    ]);
    const [row] = await rows(
      z.object({ ciphertext: z.array(z.number()) }),
      "SELECT ciphertext FROM storage_settings",
    );
    const stored = String.fromCharCode(...(row?.ciphertext ?? []));
    for (const text of [saved, read, dump, stored]) {
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain(input.accessKeyId);
    }
    expect(stored.length).toBeGreaterThan(SECRET.length);
  });

  it("replaces the key of the bucket in use without a second row", async () => {
    await call(owner, "PUT", PATH, input);
    const ids = "SELECT id, access_key_hint FROM storage_settings";
    const Row = z.object({ id: z.string(), access_key_hint: z.string() });
    const [first] = await rows(Row, ids);
    const again = { ...input, accessKeyId: "test-only-key-9999" };
    expect((await call(owner, "PUT", PATH, again)).status).toBe(200);
    expect(await rows(Row, ids)).toEqual([
      { id: first?.id, access_key_hint: "9999" },
    ]);
  });

  it("goes back to R2", async () => {
    await call(owner, "PUT", PATH, input);
    const response = await call(owner, "PUT", PATH, { backend: "r2" });
    expect(StorageSettings.parse(await response.json()).active).toEqual({
      backend: "r2",
    });
    expect((await env.BUCKET.list()).objects).toEqual([]);
  });

  it("refuses to save without a usable MASTER_KEY", async () => {
    for (const key of [
      "",
      "replace-with-generated-base64-key",
      btoa("short"),
    ]) {
      expect(
        await failure(await call(owner, "PUT", PATH, input, key)),
      ).toMatchObject({ status: 503, code: "master_key_not_configured" });
    }
    expect(await rows(z.unknown(), "SELECT id FROM storage_settings")).toEqual(
      [],
    );
  });

  it("refuses the bucket that already holds the files, under another address", async () => {
    // The same bucket as the R2 binding, reached over S3.
    remote.before = async (operation, key) => {
      if (operation === "create") {
        await env.BUCKET.put(key, "x");
      }
    };
    expect(await failure(await call(owner, "PUT", PATH, input))).toMatchObject({
      status: 409,
      code: "storage_in_use",
    });
    expect(remote.objects.size).toBe(0);
    expect(await rows(z.unknown(), "SELECT id FROM storage_settings")).toEqual(
      [],
    );
  });

  it("saves nothing when another bucket was saved during the test", async () => {
    remote.before = async (operation) => {
      if (operation === "delete") {
        await env.DB.prepare(
          `INSERT INTO storage_settings (id, backend, is_active, preset, endpoint, bucket, region,
             ciphertext, iv, key_version, access_key_hint, created_at, updated_at, updated_by)
           VALUES ('other', 's3', 1, 'custom', 'https://s3.example.com', 'alias', 'x', x'00',
             x'000000000000000000000000', 1, 'hint', 1, 1, ?1)`,
        )
          .bind(owner.id)
          .run();
      }
    };
    expect(await failure(await call(owner, "PUT", PATH, input))).toMatchObject({
      status: 409,
      code: "storage_in_use",
    });
    expect(
      await rows(z.unknown(), "SELECT id, is_active FROM storage_settings"),
    ).toEqual([{ id: "other", is_active: 1 }]);
    const events =
      "SELECT id FROM activity_events WHERE action = 'settings.storage'";
    expect(await rows(z.unknown(), events)).toEqual([]);
  });

  it("refuses addresses that are not a public HTTPS host", async () => {
    for (const endpoint of [
      "http://s3.example.com",
      "https://127.0.0.1",
      "https://[::1]",
      "https://localhost",
      "https://s3.internal",
      "https://s3.example.com:8443",
      "https://user@s3.example.com",
      "https://s3.example.com/path",
      "https://0x7f.1",
      "s3.example.com",
    ]) {
      expect(
        (await call(owner, "POST", `${PATH}/test`, { ...input, endpoint }))
          .status,
        endpoint,
      ).toBe(400);
    }
    expect(opened).toEqual([]);
  });
});

describe("testing a bucket", () => {
  it("saves nothing", async () => {
    const response = await call(owner, "POST", `${PATH}/test`, input);
    expect(await response.json()).toEqual({ ok: true });
    expect(await rows(z.unknown(), "SELECT id FROM storage_settings")).toEqual(
      [],
    );
  });

  it("explains a refused request without the bucket's own text", async () => {
    remote.before = () => {
      throw new S3Error("PutObject", 403, "SignatureDoesNotMatch");
    };
    expect(
      await failure(await call(owner, "POST", `${PATH}/test`, input)),
    ).toEqual({
      status: 400,
      code: "storage_test_failed",
      message: "The secret key does not belong to this key ID.",
    });
  });

  it("fails when the key may not delete", async () => {
    remote.before = (operation) => {
      if (operation === "delete") {
        throw new S3Error("DeleteObjects", 403, "AccessDenied");
      }
    };
    expect(
      await failure(await call(owner, "POST", `${PATH}/test`, input)),
    ).toMatchObject({ status: 400, code: "storage_test_failed" });
  });
});

describe("the stored key", () => {
  const provider = (masterKey = MASTER_KEY) => {
    const testEnv: Cloudflare.Env = { ...env, MASTER_KEY: masterKey };
    return storagesFor(testEnv);
  };

  it("opens with the master key it was saved with", async () => {
    await call(owner, "PUT", PATH, input);
    const { id } = await provider().active();
    expect(id).not.toBe("r2");
    await expect(provider().byId(id)).resolves.toBeDefined();
  });

  it("does not open with another master key", async () => {
    await call(owner, "PUT", PATH, input);
    await expect(provider(btoa("z".repeat(32))).active()).rejects.toThrow(
      "does not decrypt",
    );
  });

  it("does not open when the row was pointed at another server", async () => {
    await call(owner, "PUT", PATH, input);
    await env.DB.prepare(
      "UPDATE storage_settings SET endpoint = 'https://s3.attacker.example'",
    ).run();
    await expect(provider().active()).rejects.toThrow("does not decrypt");
  });
});
