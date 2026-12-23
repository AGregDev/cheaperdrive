/**
 * The {@link StorageAdapter} for S3-compatible services (ADR 0005).
 *
 * Requests are signed with SigV4 by `aws4fetch`, path-style. Object bodies
 * are sent as `UNSIGNED-PAYLOAD`, so the Worker never hashes them. Redirects
 * are errors: a signed request must only reach the configured endpoint.
 * Errors carry the operation, the HTTP status and the S3 error code, never
 * keys, credentials or the service's own text.
 */
import { AwsClient } from "aws4fetch";
import {
  withLength,
  type ObjectInfo,
  type StorageAdapter,
  type StoredPart,
} from "./storage";

/** Where an S3-compatible bucket is and how to sign requests to it. */
export interface S3Config {
  /** Origin only, for example `https://s3.us-west-004.backblazeb2.com`. */
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** Longest wait for a request that moves no file content. */
const CONTROL_TIMEOUT_MS = 30_000;
/** Most characters of an XML answer that are read. */
const MAX_XML_CHARS = 2_000_000;

/** A failed S3 request. `code` is the service's error code, such as `AccessDenied`. */
export class S3Error extends Error {
  /** HTTP status, or 0 when no response arrived. */
  readonly status: number;
  /** The S3 error code, or `Unknown`. */
  readonly code: string;

  constructor(operation: string, status: number, code: string) {
    super(`s3: ${operation} failed (${String(status)} ${code})`);
    this.name = "S3Error";
    this.status = status;
    this.code = code;
  }
}

function decodeXml(text: string): string {
  return text
    .replace(/&#(x[0-9a-f]+|[0-9]+);/giu, (_, ref: string) =>
      String.fromCodePoint(
        /^x/iu.test(ref) ? Number.parseInt(ref.slice(1), 16) : Number(ref),
      ),
    )
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

/** The text of the first `<tag>` in `xml`. */
function xmlText(xml: string, tag: string): string | undefined {
  const match = new RegExp(`<${tag}>([^<]*)</${tag}>`, "u").exec(xml);
  return match?.[1] === undefined ? undefined : decodeXml(match[1]);
}

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function unquote(etag: string): string {
  return etag.replace(/^"|"$/gu, "");
}

function safeCode(xml: string): string {
  const code = xmlText(xml, "Code") ?? "";
  return /^[A-Za-z0-9.]{1,64}$/u.test(code) ? code : "Unknown";
}

/** The {@link StorageAdapter} for the bucket in `config`. */
export function s3Storage(config: S3Config): StorageAdapter {
  const client = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: "s3",
    region: config.region,
    // A streamed body cannot be sent twice; callers and jobs retry instead.
    retries: 0,
  });

  function url(key: string, query: Record<string, string> = {}): string {
    const path =
      key === "" ? "" : `/${key.split("/").map(encodeURIComponent).join("/")}`;
    const target = new URL(`/${config.bucket}${path}`, config.endpoint);
    target.search = new URLSearchParams(query).toString();
    return target.toString();
  }

  async function send(
    operation: string,
    target: string,
    init: RequestInit,
    control = true,
  ): Promise<Response> {
    try {
      const signed = await client.sign(target, { ...init, redirect: "manual" });
      return await fetch(
        signed,
        control ? { signal: AbortSignal.timeout(CONTROL_TIMEOUT_MS) } : {},
      );
    } catch {
      throw new S3Error(operation, 0, "NetworkError");
    }
  }

  async function readXml(response: Response): Promise<string> {
    const length = Number(response.headers.get("Content-Length") ?? "0");
    if (length > MAX_XML_CHARS) {
      await response.body?.cancel();
      return "";
    }
    return response.text();
  }

  async function fail(operation: string, response: Response): Promise<never> {
    throw new S3Error(
      operation,
      response.status,
      safeCode(await readXml(response).catch(() => "")),
    );
  }

  /** Sends a request without file content and returns its XML answer. */
  async function xml(
    operation: string,
    target: string,
    init: RequestInit,
  ): Promise<string> {
    const response = await send(operation, target, init);
    if (!response.ok) {
      return fail(operation, response);
    }
    const text = await readXml(response);
    // S3 can answer 200 and still report a failure in the document.
    if (/<Error>\s*<Code>/u.test(text) && !text.includes("<DeleteResult")) {
      throw new S3Error(operation, response.status, safeCode(text));
    }
    return text;
  }

  /** Stores a body of known length and returns its ETag, without quotes. */
  async function store(
    operation: string,
    target: string,
    body: ReadableStream | null,
    length: number,
  ): Promise<string> {
    const response = await send(
      operation,
      target,
      {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body:
          length === 0 || body === null
            ? new Uint8Array(0)
            : withLength(body, length),
      },
      false,
    );
    if (!response.ok) {
      return fail(operation, response);
    }
    await response.body?.cancel();
    const etag = response.headers.get("ETag");
    if (etag === null) {
      throw new S3Error(operation, response.status, "MissingETag");
    }
    return unquote(etag);
  }

  async function head(key: string): Promise<ObjectInfo | null> {
    const response = await send("HeadObject", url(key), { method: "HEAD" });
    if (response.status === 404) {
      return null;
    }
    // A HEAD answer has no body, so there is no error code to read.
    const length = response.headers.get("Content-Length");
    if (!response.ok || length === null) {
      throw new S3Error("HeadObject", response.status, "Unknown");
    }
    return {
      key,
      size: Number(length),
      etag: unquote(response.headers.get("ETag") ?? ""),
    };
  }

  return {
    head,

    async get(key, range) {
      const headers: Record<string, string> =
        range === undefined
          ? {}
          : {
              Range: `bytes=${String(range.offset)}-${String(range.offset + range.length - 1)}`,
            };
      const response = await send("GetObject", url(key), { headers }, false);
      if (response.status === 404) {
        const code = safeCode(await readXml(response).catch(() => ""));
        // A missing bucket is a broken setup, not a missing file.
        if (code === "NoSuchBucket") {
          throw new S3Error("GetObject", 404, code);
        }
        return null;
      }
      if (!response.ok) {
        return fail("GetObject", response);
      }
      const total =
        range === undefined
          ? response.headers.get("Content-Length")
          : (/\/([0-9]+)$/u.exec(
              response.headers.get("Content-Range") ?? "",
            )?.[1] ?? null);
      if (
        total === null ||
        response.status !== (range === undefined ? 200 : 206)
      ) {
        await response.body?.cancel();
        throw new S3Error("GetObject", response.status, "UnexpectedAnswer");
      }
      return {
        key,
        size: Number(total),
        etag: unquote(response.headers.get("ETag") ?? ""),
        body: response.body ?? new Blob([]).stream(),
      };
    },

    async put(key, body, length) {
      const etag = await store("PutObject", url(key), body, length);
      return { key, size: length, etag };
    },

    async delete(keys) {
      if (keys.length === 0) {
        return;
      }
      const body = new TextEncoder().encode(
        `<?xml version="1.0" encoding="UTF-8"?><Delete xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Quiet>true</Quiet>${keys
          .map((key) => `<Object><Key>${escapeXml(key)}</Key></Object>`)
          .join("")}</Delete>`,
      );
      // S3 requires a checksum on this one request; MD5 is the form every
      // compatible service knows. It guards transport, not security.
      const md5 = new Uint8Array(await crypto.subtle.digest("MD5", body));
      const answer = await xml("DeleteObjects", url("", { delete: "" }), {
        method: "POST",
        headers: {
          "Content-Type": "application/xml",
          "Content-MD5": btoa(String.fromCharCode(...md5)),
        },
        body,
      });
      for (const [, entry] of answer.matchAll(/<Error>(.*?)<\/Error>/gsu)) {
        const code = safeCode(entry ?? "");
        if (code !== "NoSuchKey") {
          throw new S3Error("DeleteObjects", 200, code);
        }
      }
    },

    async list(prefix, cursor) {
      const answer = await xml(
        "ListObjectsV2",
        url("", {
          "list-type": "2",
          prefix,
          ...(cursor === undefined ? {} : { "continuation-token": cursor }),
        }),
        { method: "GET" },
      );
      const objects = Array.from(
        answer.matchAll(/<Contents>(.*?)<\/Contents>/gsu),
        ([, entry = ""]): ObjectInfo => ({
          key: xmlText(entry, "Key") ?? "",
          size: Number(xmlText(entry, "Size") ?? "0"),
          etag: unquote(xmlText(entry, "ETag") ?? ""),
        }),
      );
      return {
        objects,
        cursor:
          xmlText(answer, "IsTruncated") === "true"
            ? xmlText(answer, "NextContinuationToken")
            : undefined,
      };
    },

    async createMultipart(key) {
      const answer = await xml(
        "CreateMultipartUpload",
        url(key, { uploads: "" }),
        {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
        },
      );
      const uploadId = xmlText(answer, "UploadId");
      if (uploadId === undefined || uploadId === "") {
        throw new S3Error("CreateMultipartUpload", 200, "MissingUploadId");
      }
      return uploadId;
    },

    async uploadPart(key, uploadId, partNumber, body, length) {
      const etag = await store(
        "UploadPart",
        url(key, { partNumber: String(partNumber), uploadId }),
        body,
        length,
      );
      return { partNumber, etag };
    },

    async completeMultipart(key, uploadId, parts) {
      const list = [...parts]
        .sort((a, b) => a.partNumber - b.partNumber)
        .map(
          (part: StoredPart) =>
            `<Part><PartNumber>${String(part.partNumber)}</PartNumber><ETag>&quot;${escapeXml(part.etag)}&quot;</ETag></Part>`,
        )
        .join("");
      await xml("CompleteMultipartUpload", url(key, { uploadId }), {
        method: "POST",
        headers: { "Content-Type": "application/xml" },
        body: `<CompleteMultipartUpload xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${list}</CompleteMultipartUpload>`,
      });
      const stored = await head(key);
      if (stored === null) {
        throw new S3Error("CompleteMultipartUpload", 200, "MissingObject");
      }
      return stored;
    },

    async abortMultipart(key, uploadId) {
      const response = await send(
        "AbortMultipartUpload",
        url(key, { uploadId }),
        { method: "DELETE" },
      );
      if (!response.ok) {
        await fail("AbortMultipartUpload", response);
      }
      await response.body?.cancel();
    },
  };
}
