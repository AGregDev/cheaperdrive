/**
 * The storage settings contract: which bucket holds the family's files, and
 * how far a move between buckets has come. Keys go in and never come out.
 */
import { z } from "zod";

/** Which form the owner used: Backblaze B2, or any other S3-compatible service. */
export const StoragePreset = z.enum(["b2", "custom"]);
/** One of {@link StoragePreset}'s values. */
export type StoragePreset = z.infer<typeof StoragePreset>;

/** Last labels of names that only exist inside a private network. */
const PRIVATE_SUFFIXES = new Set([
  "arpa",
  "home",
  "internal",
  "invalid",
  "lan",
  "local",
  "localhost",
  "test",
]);

/**
 * The endpoint as it is stored, `https://<host>`, or `undefined` when it is
 * not a public HTTPS host. Accepts a bare host name, upper case and one
 * trailing slash. IP addresses, ports, paths, user info and private names
 * are refused, so the Worker only ever sends keys to a public TLS server.
 */
export function normalizeEndpoint(input: string): string | undefined {
  const text = input.trim();
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//iu.test(text)
    ? text
    : `https://${text}`;
  const host = /^https:\/\/([a-z0-9.-]{1,253})\/?$/iu
    .exec(candidate)?.[1]
    ?.toLowerCase();
  const labels = host?.split(".") ?? [];
  const last = labels.at(-1);
  if (
    host === undefined ||
    last === undefined ||
    labels.length < 2 ||
    !labels.every((label) =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label),
    ) ||
    !/^[a-z]/u.test(last) ||
    PRIVATE_SUFFIXES.has(last)
  ) {
    return undefined;
  }
  return `https://${host}`;
}

/** The region in a Backblaze B2 endpoint (`s3.<region>.backblazeb2.com`), if it is one. */
export function b2Region(endpoint: string): string | undefined {
  return /^https:\/\/s3\.([a-z0-9-]+)\.backblazeb2\.com$/u.exec(endpoint)?.[1];
}

/** Printable ASCII without spaces, as every S3 key is. */
const KeyText = z
  .string()
  .max(256)
  .regex(/^[\x21-\x7e]+$/u);

/** `POST /api/settings/storage/test` and the S3 form of {@link SaveStorageRequest}. */
export const S3StorageInput = z.object({
  backend: z.literal("s3"),
  preset: StoragePreset,
  /** Already in the form {@link normalizeEndpoint} returns. */
  endpoint: z
    .string()
    .max(300)
    .refine((value) => normalizeEndpoint(value) === value, {
      error: "must be a public https:// host",
    }),
  bucket: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9.-]{1,61}[A-Za-z0-9]$/u),
  region: z.string().regex(/^[A-Za-z0-9-]{1,64}$/u),
  accessKeyId: KeyText,
  secretAccessKey: KeyText,
});
/** A parsed {@link S3StorageInput}. It holds a secret: never log it. */
export type S3StorageInput = z.infer<typeof S3StorageInput>;

/** `PUT /api/settings/storage`: where new files go from now on. */
export const SaveStorageRequest = z.discriminatedUnion("backend", [
  z.object({ backend: z.literal("r2") }),
  S3StorageInput,
]);
/** A parsed {@link SaveStorageRequest}. */
export type SaveStorageRequest = z.infer<typeof SaveStorageRequest>;

/** `POST /api/settings/storage/test` response: every check passed. */
export const StorageTestResult = z.object({ ok: z.literal(true) });
/** A parsed {@link StorageTestResult}. */
export type StorageTestResult = z.infer<typeof StorageTestResult>;

/** `GET /api/settings/storage`: the current storage, never its keys. */
export const StorageSettings = z.object({
  active: z.discriminatedUnion("backend", [
    z.object({ backend: z.literal("r2") }),
    z.object({
      backend: z.literal("s3"),
      preset: StoragePreset,
      endpoint: z.string(),
      bucket: z.string(),
      region: z.string(),
      /** The last 4 characters of the key ID. */
      accessKeyHint: z.string(),
      /** When the key was last saved, Unix time in milliseconds. */
      updatedAt: z.int().nonnegative(),
    }),
  ]),
  /** False when `MASTER_KEY` is missing, so no S3 key can be saved. */
  canStoreKeys: z.boolean(),
  /** Files still to be copied to the active storage; `null` when none. */
  move: z
    .object({
      filesLeft: z.int().positive(),
      bytesLeft: z.int().nonnegative(),
      /** Files whose last attempt failed; the job tries them again. */
      filesFailing: z.int().nonnegative(),
    })
    .nullable(),
  /** Copies left in the previous storage; `null` when none. */
  oldCopies: z
    .object({
      files: z.int().positive(),
      /** When they may be deleted, or `null` while files are still moving. */
      deleteAfter: z.int().nonnegative().nullable(),
    })
    .nullable(),
});
/** A parsed {@link StorageSettings}. */
export type StorageSettings = z.infer<typeof StorageSettings>;
