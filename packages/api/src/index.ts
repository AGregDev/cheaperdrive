/**
 * The HTTP API contract shared by the Worker and the web app.
 *
 * The Worker validates its responses against these schemas and builds the
 * OpenAPI document from them; the web app parses every response with them.
 * Plain zod only: the Worker attaches OpenAPI names where it registers routes.
 */
import { z } from "zod";
import { nameProblem, nameProblemMessages } from "./names";

export {
  MAX_NAME_BYTES,
  nameKey,
  nameProblem,
  nameProblemMessages,
  type NameProblem,
} from "./names";
export * from "./devices";
export * from "./items";
export * from "./shares";
export * from "./size";
export * from "./storage";

/** Machine-readable error codes, sent in `error.code`. */
export const ErrorCode = z.enum([
  /** 401: no Access token, or one that fails validation. */
  "unauthenticated",
  /** 403: a valid identity that may not use this route, for example a service token on a user route. */
  "forbidden",
  /** 403: the owner disabled this account. */
  "account_disabled",
  /** 403: the request carries the key of a PC that is not connected (any more). */
  "device_disconnected",
  /** 403: a state-changing request from another origin. */
  "csrf_rejected",
  /** 404: no such route or item, or one this user may not see. */
  "not_found",
  /** 400: the request body, path or query does not match the schema. */
  "invalid_request",
  /** 400: a folder or file name breaks the name rules (ADR 0019). */
  "invalid_name",
  /** 400: a part's `Content-Length` is not the size this part must have. */
  "part_size_mismatch",
  /** 409: a live file or folder in that folder already has this name (case-insensitive). */
  "name_conflict",
  /** 409: the upload session is completed, cancelled or expired. */
  "upload_not_active",
  /** 409: completion was requested before every part arrived. */
  "upload_incomplete",
  /** 411: a part upload without `Content-Length`. */
  "length_required",
  /** 413: the file would take the user over their storage quota. */
  "quota_exceeded",
  /** 413: the file is larger than {@link MAX_FILE_SIZE}. */
  "file_too_large",
  /** 416: the requested byte range lies outside the file. */
  "range_not_satisfiable",
  /** 503: ACCESS_TEAM_DOMAIN or ACCESS_AUD is missing, so the Worker refuses every API request. */
  "access_not_configured",
  /** 400: a storage bucket failed the connection test; `message` says why. */
  "storage_test_failed",
  /** 409: the family already uses this bucket, under another address. */
  "storage_in_use",
  /** 503: MASTER_KEY is missing or malformed, so S3 keys cannot be stored. */
  "master_key_not_configured",
  /** 503: the bucket cannot be reached, or its stored key does not work. */
  "storage_unavailable",
  /** 500: an unexpected failure; details are logged, never sent. */
  "internal",
]);
/** One of {@link ErrorCode}'s values. */
export type ErrorCode = z.infer<typeof ErrorCode>;

/** The body of every error response. `message` is for people, `code` for code. */
export const ErrorBody = z.object({
  error: z.object({
    code: ErrorCode,
    message: z.string().min(1),
  }),
});
/** A parsed {@link ErrorBody}. */
export type ErrorBody = z.infer<typeof ErrorBody>;

/** A family role (ADR 0007, ADR 0016). */
export const UserRole = z.enum(["owner", "member"]);
/** One of {@link UserRole}'s values. */
export type UserRole = z.infer<typeof UserRole>;

/** `GET /api/me`: the signed-in user and their home folder. */
export const Me = z.object({
  user: z.object({
    /** UUIDv7. */
    id: z.uuid(),
    /** Lower-case email from the Access token. */
    email: z.email(),
    displayName: z.string().min(1),
    role: UserRole,
  }),
  homeFolder: z.object({
    /** UUIDv7. */
    id: z.uuid(),
    name: z.string().min(1),
  }),
});
/** A parsed {@link Me} response. */
export type Me = z.infer<typeof Me>;

/** A UUIDv7 identifier. */
const Id = z.uuid();

/** Unix time in milliseconds. */
const Timestamp = z.int().nonnegative();

/** A BLAKE3 digest: 64 lower-case hex characters. */
export const Blake3Hex = z.string().regex(/^[0-9a-f]{64}$/u);

/**
 * A media type without parameters, such as `image/jpeg`, in lower case. The
 * client declares it; downloads send it with `nosniff` and as an
 * attachment, so a wrong type cannot run anything (ADR 0018).
 */
export const MimeType = z
  .string()
  .max(255)
  .regex(/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/u);

/** The type stored when the client declares none. */
export const DEFAULT_MIME_TYPE = "application/octet-stream";

/** A folder or file name that passes {@link nameProblem}. The Worker stores its NFC form. */
export const ItemName = z.string().superRefine((name, ctx) => {
  const problem = nameProblem(name);
  if (problem !== undefined) {
    ctx.addIssue({ code: "custom", message: nameProblemMessages[problem] });
  }
});

/** Smallest part size the server picks: 8 MiB. */
export const MIN_PART_SIZE = 8 * 1024 * 1024;
/** Largest part size: 95 MiB, below the 100 MB Worker request body limit. */
export const MAX_PART_SIZE = 95 * 1024 * 1024;
/** Most parts in one upload (R2 and S3 limit). */
export const MAX_PARTS = 10_000;
/** Largest file: {@link MAX_PARTS} parts of {@link MAX_PART_SIZE}, about 928 GiB. */
export const MAX_FILE_SIZE = MAX_PARTS * MAX_PART_SIZE;
/** Most entries (folders and files together) in one page of a folder listing. */
export const LISTING_PAGE_SIZE = 500;

/**
 * What to do when the name is taken: `fail` answers 409 `name_conflict`;
 * `rename` stores the file as `name (2).ext`, `name (3).ext` and so on.
 */
export const ConflictPolicy = z.enum(["fail", "rename"]);
/** One of {@link ConflictPolicy}'s values. */
export type ConflictPolicy = z.infer<typeof ConflictPolicy>;

/** A folder inside a listing. */
export const FolderEntry = z.object({
  id: Id,
  name: z.string().min(1),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
/** A parsed {@link FolderEntry}. */
export type FolderEntry = z.infer<typeof FolderEntry>;

/** A file's metadata, mirroring its current version. */
export const FileEntry = z.object({
  id: Id,
  folderId: Id,
  name: z.string().min(1),
  size: z.int().nonnegative(),
  mimeType: MimeType,
  blake3: Blake3Hex,
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
/** A parsed {@link FileEntry}. */
export type FileEntry = z.infer<typeof FileEntry>;

/** One step of a folder's path. */
export const Breadcrumb = z.object({ id: Id, name: z.string().min(1) });
/** A parsed {@link Breadcrumb}. */
export type Breadcrumb = z.infer<typeof Breadcrumb>;

/**
 * `GET /api/folders/{id}`: one page of a folder. Folders come first, then
 * files, each sorted by name key. `nextCursor` is opaque; `null` on the
 * last page.
 */
export const FolderListing = z.object({
  folder: z.object({
    id: Id,
    name: z.string().min(1),
    parentId: Id.nullable(),
  }),
  /** From the root down to this folder, both included. */
  breadcrumbs: z.array(Breadcrumb).min(1),
  folders: z.array(FolderEntry),
  files: z.array(FileEntry),
  nextCursor: z.string().min(1).nullable(),
});
/** A parsed {@link FolderListing}. */
export type FolderListing = z.infer<typeof FolderListing>;

/** `POST /api/folders`: create a folder. */
export const CreateFolderRequest = z.object({ parentId: Id, name: ItemName });
/** A parsed {@link CreateFolderRequest}. */
export type CreateFolderRequest = z.infer<typeof CreateFolderRequest>;

/** `POST /api/folders` response: the new folder. */
export const CreatedFolder = FolderEntry.extend({ parentId: Id });
/** A parsed {@link CreatedFolder}. */
export type CreatedFolder = z.infer<typeof CreatedFolder>;

/** `PATCH /api/files/{id}` and `PATCH /api/folders/{id}`: give it a new name. */
export const RenameRequest = z.object({ name: ItemName });
/** A parsed {@link RenameRequest}. */
export type RenameRequest = z.infer<typeof RenameRequest>;

/** `POST /api/uploads`: start uploading one file. */
export const CreateUploadRequest = z.object({
  folderId: Id,
  name: ItemName,
  size: z.int().nonnegative(),
  /** Defaults to {@link DEFAULT_MIME_TYPE}. */
  mimeType: MimeType.optional(),
  /** Defaults to `fail`. */
  onConflict: ConflictPolicy.optional(),
});
/** A parsed {@link CreateUploadRequest}. */
export type CreateUploadRequest = z.infer<typeof CreateUploadRequest>;

/** The state of an upload session. */
export const UploadStatus = z.enum([
  "active",
  "completed",
  "aborted",
  "expired",
]);
/** One of {@link UploadStatus}'s values. */
export type UploadStatus = z.infer<typeof UploadStatus>;

/** A part the server has stored. */
export const UploadedPart = z.object({
  partNumber: z.int().min(1).max(MAX_PARTS),
  size: z.int().positive(),
});
/** A parsed {@link UploadedPart}. */
export type UploadedPart = z.infer<typeof UploadedPart>;

/**
 * An upload session, returned by `POST /api/uploads` and
 * `GET /api/uploads/{id}`. Send parts 1 to `partCount`: each is
 * `partSize` bytes except the last, which holds the rest. An empty file has
 * `partCount` 0 and goes straight to completion.
 */
export const UploadSession = z.object({
  id: Id,
  fileId: Id,
  folderId: Id,
  /** The name the file will get; with `rename` it may differ from the request. */
  name: z.string().min(1),
  size: z.int().nonnegative(),
  partSize: z.int().min(MIN_PART_SIZE).max(MAX_PART_SIZE),
  partCount: z.int().min(0).max(MAX_PARTS),
  status: UploadStatus,
  expiresAt: Timestamp,
  /** Parts stored so far, by part number. */
  parts: z.array(UploadedPart),
});
/** A parsed {@link UploadSession}. */
export type UploadSession = z.infer<typeof UploadSession>;

/** `POST /api/uploads/{id}/complete`: finish an upload. */
export const CompleteUploadRequest = z.object({
  /** The client's BLAKE3 of the whole file. The server stores it unchecked. */
  blake3: Blake3Hex,
  /** Defaults to `fail`. */
  onConflict: ConflictPolicy.optional(),
});
/** A parsed {@link CompleteUploadRequest}. */
export type CompleteUploadRequest = z.infer<typeof CompleteUploadRequest>;
