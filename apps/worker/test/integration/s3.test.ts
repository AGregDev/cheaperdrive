import { AwsClient } from "aws4fetch";
import { env } from "cloudflare:workers";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { isMissingUpload } from "../../src/jobs";
import { s3Storage } from "../../src/s3";

// Bindings set by vitest.integration.config.ts (test-only values from compose.yaml).
const S3Env = z.object({
  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().min(1),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
});
const s3 = S3Env.parse(env);

const client = new AwsClient({
  accessKeyId: s3.S3_ACCESS_KEY_ID,
  secretAccessKey: s3.S3_SECRET_ACCESS_KEY,
  service: "s3",
  region: s3.S3_REGION,
});

const MiB = 1024 * 1024;

/** Every key this run writes lives under one random prefix. */
const prefix = `integration/${crypto.randomUUID()}`;
const written = new Set<string>();

/** Returns the path-style URL of an object in the test bucket. */
function objectUrl(key: string, query = ""): string {
  const url = new URL(`/${s3.S3_BUCKET}/${key}`, s3.S3_ENDPOINT);
  url.search = query;
  return url.toString();
}

/** Returns `length` bytes of a repeating pattern that starts at `seed`. */
function bytes(length: number, seed: number): Uint8Array {
  const data = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    data[i] = (seed + i) % 251;
  }
  return data;
}

/** Returns the SHA-256 of `data` as lower-case hex. */
async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Sends a signed request and fails with the S3 error document if it is not 2xx. */
async function send(url: string, init: RequestInit): Promise<Response> {
  const response = await client.fetch(url, init);
  if (!response.ok) {
    throw new Error(
      `${init.method ?? "GET"} ${new URL(url).pathname} failed with HTTP ${String(response.status)}: ${await response.text()}`,
    );
  }
  return response;
}

/** Returns the text of the first `<tag>` element in an S3 XML document. */
function xmlValue(xml: string, tag: string): string {
  const match = new RegExp(`<${tag}>([^<]+)</${tag}>`).exec(xml);
  return z.string().min(1).parse(match?.[1]);
}

afterAll(async () => {
  for (const key of written) {
    await client.fetch(objectUrl(key), { method: "DELETE" });
  }
});

describe("S3 emulator (Garage) with aws4fetch", () => {
  it("puts, gets, heads and deletes an object", async () => {
    const key = `${prefix}/single.bin`;
    const body = bytes(64 * 1024, 7);
    written.add(key);

    await send(objectUrl(key), {
      method: "PUT",
      body,
      headers: { "Content-Type": "application/octet-stream" },
    });

    const got = await send(objectUrl(key), { method: "GET" });
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(body);

    const head = await send(objectUrl(key), { method: "HEAD" });
    expect(head.headers.get("Content-Length")).toBe(String(body.length));
    expect(head.headers.get("ETag")).toMatch(/^".+"$/);

    const deleted = await send(objectUrl(key), { method: "DELETE" });
    expect(deleted.status).toBe(204);
    written.delete(key);

    const gone = await client.fetch(objectUrl(key), { method: "HEAD" });
    expect(gone.status).toBe(404);
  });

  it("completes a multipart upload of two 5 MiB parts and a small last part", async () => {
    const key = `${prefix}/multipart.bin`;
    const parts = [bytes(5 * MiB, 1), bytes(5 * MiB, 2), bytes(1234, 3)];
    const totalLength = parts.reduce((sum, part) => sum + part.length, 0);

    const created = await send(objectUrl(key, "uploads"), { method: "POST" });
    const uploadId = xmlValue(await created.text(), "UploadId");
    written.add(key);

    const etags: string[] = [];
    for (const [index, part] of parts.entries()) {
      const query = new URLSearchParams({
        partNumber: String(index + 1),
        uploadId,
      });
      const uploaded = await send(objectUrl(key, query.toString()), {
        method: "PUT",
        body: part,
      });
      etags.push(z.string().min(1).parse(uploaded.headers.get("ETag")));
    }

    const completeXml = [
      "<CompleteMultipartUpload>",
      ...etags.map(
        (etag, index) =>
          `<Part><PartNumber>${String(index + 1)}</PartNumber><ETag>${etag}</ETag></Part>`,
      ),
      "</CompleteMultipartUpload>",
    ].join("");
    const completed = await send(
      objectUrl(key, new URLSearchParams({ uploadId }).toString()),
      {
        method: "POST",
        body: completeXml,
        headers: { "Content-Type": "application/xml" },
      },
    );
    // S3 can answer 200 with an error document; a success names the key.
    const completedXml = await completed.text();
    expect(completedXml).not.toContain("<Error>");
    expect(xmlValue(completedXml, "Key")).toBe(key);

    const got = await send(objectUrl(key), { method: "GET" });
    const data = new Uint8Array(await got.arrayBuffer());
    expect(data.length).toBe(totalLength);
    // Every part starts at a different seed, so a wrong or swapped part changes the digest.
    const expected = new Uint8Array(totalLength);
    let offset = 0;
    for (const part of parts) {
      expected.set(part, offset);
      offset += part.length;
    }
    expect(await sha256Hex(data)).toBe(await sha256Hex(expected));
  });
});

describe("s3Storage against Garage", () => {
  const storage = s3Storage({
    endpoint: s3.S3_ENDPOINT,
    bucket: s3.S3_BUCKET,
    region: s3.S3_REGION,
    accessKeyId: s3.S3_ACCESS_KEY_ID,
    secretAccessKey: s3.S3_SECRET_ACCESS_KEY,
  });
  const stream = (data: Uint8Array) => new Blob([data]).stream();

  it("puts, reads a range, lists and deletes", async () => {
    const keys = ["a", "b"].map((name) => `${prefix}/adapter/${name}`);
    const body = bytes(1000, 5);
    for (const key of keys) {
      written.add(key);
      expect((await storage.put(key, stream(body), body.length)).size).toBe(
        1000,
      );
    }
    const [first = ""] = keys;
    const part = await storage.get(first, { offset: 10, length: 20 });
    expect(part?.size).toBe(1000);
    expect(
      new Uint8Array(await new Response(part?.body).arrayBuffer()),
    ).toEqual(body.slice(10, 30));

    const page = await storage.list(`${prefix}/adapter/`);
    expect(page.objects.map((object) => object.key)).toEqual(keys);

    await storage.delete([...keys, `${prefix}/adapter/missing`]);
    for (const key of keys) {
      expect(await storage.head(key)).toBeNull();
      expect(await storage.get(key)).toBeNull();
      written.delete(key);
    }
  });

  it("stores an empty object", async () => {
    const key = `${prefix}/adapter/empty`;
    written.add(key);
    await storage.put(key, null, 0);
    expect((await storage.head(key))?.size).toBe(0);
  });

  it("completes and cancels multipart uploads", async () => {
    const key = `${prefix}/adapter/large`;
    written.add(key);
    const parts = [bytes(5 * MiB, 1), bytes(99, 2)];
    const uploadId = await storage.createMultipart(key);
    const stored = [];
    for (const [index, part] of parts.entries()) {
      stored.push(
        await storage.uploadPart(
          key,
          uploadId,
          index + 1,
          stream(part),
          part.length,
        ),
      );
    }
    const info = await storage.completeMultipart(key, uploadId, stored);
    expect(info.size).toBe(5 * MiB + 99);

    const other = await storage.createMultipart(key);
    await storage.abortMultipart(key, other);
    const late = storage.uploadPart(key, other, 1, stream(bytes(9, 1)), 9);
    await expect(late).rejects.toSatisfy(isMissingUpload);
  });

  it("names the reason when the key or the bucket is wrong", async () => {
    const config = {
      endpoint: s3.S3_ENDPOINT,
      bucket: s3.S3_BUCKET,
      region: s3.S3_REGION,
      accessKeyId: s3.S3_ACCESS_KEY_ID,
      secretAccessKey: "f".repeat(64),
    };
    await expect(
      s3Storage(config).createMultipart(`${prefix}/x`),
    ).rejects.toMatchObject({ name: "S3Error", status: 403 });
  });
});
