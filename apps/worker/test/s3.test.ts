/**
 * The S3 adapter against canned answers: signing, error codes and odd
 * responses. `test/integration/` runs it against a real S3 server.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { S3Error, s3Storage } from "../src/s3";

const SECRET = "test-only-secret";
const storage = s3Storage({
  endpoint: "https://s3.example.com",
  bucket: "bucket",
  region: "eu-1",
  accessKeyId: "test-only-id",
  secretAccessKey: SECRET,
});

/** Answers every request with `answer` and records the requests. */
function answerWith(answer: () => Response): Request[] {
  const requests: Request[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((request) => {
    if (request instanceof Request) {
      requests.push(request);
    }
    return Promise.resolve(answer());
  });
  return requests;
}

const errorXml = (code: string) =>
  `<?xml version="1.0"?><Error><Code>${code}</Code><Message>${SECRET}</Message></Error>`;

async function caught(promise: Promise<unknown>): Promise<S3Error> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof S3Error)) {
    throw new Error("expected an S3Error");
  }
  return error;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("requests", () => {
  it("signs path-style for the configured region, without hashing the body", async () => {
    const requests = answerWith(
      () => new Response(null, { headers: { ETag: '"abc"' } }),
    );
    const stored = await storage.put(
      "files/a",
      new Blob(["hello"]).stream(),
      5,
    );
    expect(stored).toEqual({ key: "files/a", size: 5, etag: "abc" });
    const [request] = requests;
    expect(request?.url).toBe("https://s3.example.com/bucket/files/a");
    expect(request?.redirect).toBe("manual");
    expect(request?.headers.get("X-Amz-Content-Sha256")).toBe(
      "UNSIGNED-PAYLOAD",
    );
    expect(request?.headers.get("Authorization")).toMatch(
      /^AWS4-HMAC-SHA256 Credential=test-only-id\/[0-9]{8}\/eu-1\/s3\/aws4_request/u,
    );
  });

  it("sends the MD5 that DeleteObjects needs", async () => {
    const requests = answerWith(() => new Response("<DeleteResult/>"));
    await storage.delete(["files/a", "files/b"]);
    const [request] = requests;
    expect(request?.method).toBe("POST");
    const body = await request?.arrayBuffer();
    const md5 = new Uint8Array(
      await crypto.subtle.digest("MD5", body ?? new ArrayBuffer(0)),
    );
    expect(request?.headers.get("Content-MD5")).toBe(
      btoa(String.fromCharCode(...md5)),
    );
  });
});

describe("answers", () => {
  it("treats a missing key as null but a missing bucket as an error", async () => {
    answerWith(() => new Response(errorXml("NoSuchKey"), { status: 404 }));
    expect(await storage.get("files/a")).toBeNull();
    answerWith(() => new Response(errorXml("NoSuchBucket"), { status: 404 }));
    expect((await caught(storage.get("files/a"))).code).toBe("NoSuchBucket");
  });

  it("reports the code and never the service's text", async () => {
    answerWith(() => new Response(errorXml("AccessDenied"), { status: 403 }));
    const error = await caught(storage.createMultipart("files/a"));
    expect(error.message).toBe(
      "s3: CreateMultipartUpload failed (403 AccessDenied)",
    );
    answerWith(() => new Response(errorXml(`x ${SECRET}`), { status: 500 }));
    expect((await caught(storage.createMultipart("a"))).code).toBe("Unknown");
  });

  it("treats a redirect as an error", async () => {
    const requests = answerWith(
      () =>
        new Response(null, {
          status: 307,
          headers: { Location: "https://elsewhere.example" },
        }),
    );
    expect((await caught(storage.get("files/a"))).status).toBe(307);
    expect(requests).toHaveLength(1);
  });

  it("notices a failure inside a 200 answer", async () => {
    answerWith(() => new Response(errorXml("InternalError")));
    expect(
      (
        await caught(
          storage.completeMultipart("a", "u", [{ partNumber: 1, etag: "e" }]),
        )
      ).code,
    ).toBe("InternalError");
    answerWith(
      () =>
        new Response(
          "<DeleteResult><Error><Key>a</Key><Code>AccessDenied</Code></Error></DeleteResult>",
        ),
    );
    expect((await caught(storage.delete(["a"]))).code).toBe("AccessDenied");
  });

  it("refuses a full answer to a range request", async () => {
    answerWith(
      () => new Response("whole", { headers: { "Content-Length": "5" } }),
    );
    expect(
      (await caught(storage.get("a", { offset: 1, length: 2 }))).code,
    ).toBe("UnexpectedAnswer");
  });

  it("hides why the network failed", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error(SECRET));
    const error = await caught(storage.head("a"));
    expect(error.message).toBe("s3: HeadObject failed (0 NetworkError)");
  });

  it("reads a page of a listing", async () => {
    answerWith(
      () =>
        new Response(
          `<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>a&amp;b</NextContinuationToken>
           <Contents><Key>files/a</Key><Size>7</Size><ETag>&quot;e&quot;</ETag></Contents></ListBucketResult>`,
        ),
    );
    expect(await storage.list("files/")).toEqual({
      objects: [{ key: "files/a", size: 7, etag: "e" }],
      cursor: "a&b",
    });
  });
});
