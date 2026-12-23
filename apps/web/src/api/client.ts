// The HTTP client for the folder, upload and file routes. Every response is
// parsed with the @cheaperdrive/api schemas; nothing is trusted unparsed.

import {
  type CompleteUploadRequest,
  CreatedFolder,
  CreatedShare,
  type CreateFolderRequest,
  type CreateShareRequest,
  type CreateUploadRequest,
  Device,
  DeviceList,
  type DeviceRequest,
  ErrorBody,
  type EmptyTrashRequest,
  type ErrorCode,
  FileEntry,
  FolderListing,
  type ItemRef,
  ItemResults,
  type MoveItemsRequest,
  type S3StorageInput,
  type SaveStorageRequest,
  ShareList,
  StorageSettings,
  StorageTestResult,
  TrashList,
  UploadSession,
} from "@cheaperdrive/api";
import { z } from "zod";

/** The parsed body of a 204 response. */
const NoContent = z.null();

/** The part of `fetch` the client needs, so tests can pass a fake. */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** Why a request failed, when the server did not say so with an error code. */
export type ApiFailure =
  /** No response at all: offline, DNS, or a blocked redirect. */
  | "network"
  /** A response whose body does not match the schema for its status. */
  | "invalid-response";

/**
 * A failed API request.
 *
 * `code` is the server's error code when the body was a valid
 * {@link ErrorBody}. `serverMessage` is the server's text for people; show it
 * only for 4xx codes the app expects, never for 5xx. `message` is always a
 * safe generic text.
 */
export class ApiError extends Error {
  /** The HTTP status, or 0 when there was no response. */
  readonly status: number;
  /** The server's error code, if it sent a valid error body. */
  readonly code: ErrorCode | undefined;
  /** The server's message for people, if it sent a valid error body. */
  readonly serverMessage: string | undefined;
  /** Set when there was no usable error body. */
  readonly failure: ApiFailure | undefined;
  /**
   * How long the server asked the client to wait before trying again
   * (`Retry-After`), in milliseconds, when it said so.
   */
  readonly retryAfterMs: number | undefined;

  /**
   * @param status The HTTP status, or 0 for a network failure.
   * @param details The parsed error body, or why there is none.
   * @param options The server's `Retry-After`, already in milliseconds.
   */
  constructor(
    status: number,
    details:
      { code: ErrorCode; serverMessage: string } | { failure: ApiFailure },
    options: { retryAfterMs?: number | undefined } = {},
  ) {
    super(
      status === 0
        ? "The request did not reach cheaperdrive."
        : `The request failed with status ${String(status)}.`,
    );
    this.name = "ApiError";
    this.status = status;
    this.retryAfterMs = options.retryAfterMs;
    if ("code" in details) {
      this.code = details.code;
      this.serverMessage = details.serverMessage;
      this.failure = undefined;
    } else {
      this.code = undefined;
      this.serverMessage = undefined;
      this.failure = details.failure;
    }
  }
}

/**
 * Whether `error` is an {@link ApiError} with the given error code.
 * @param error Anything thrown.
 * @param code The code to look for.
 * @returns True for a matching API error.
 */
export function hasErrorCode(error: unknown, code: ErrorCode): boolean {
  return error instanceof ApiError && error.code === code;
}

/**
 * Reads a JSON body.
 * @param response A fetch response.
 * @returns The parsed JSON, or `undefined` when the body is not JSON.
 */
async function readJson(response: Response): Promise<unknown> {
  try {
    const body: unknown = await response.json();
    return body;
  } catch {
    return undefined;
  }
}

/**
 * Turns a non-2xx status and its body into an {@link ApiError}.
 * @param status The HTTP status.
 * @param body The parsed JSON body, or undefined.
 * @param options The server's `Retry-After` in milliseconds, if any.
 * @returns The error to throw.
 */
export function errorFromBody(
  status: number,
  body: unknown,
  options: { retryAfterMs?: number | undefined } = {},
): ApiError {
  const parsed = ErrorBody.safeParse(body);
  return parsed.success
    ? new ApiError(
        status,
        {
          code: parsed.data.error.code,
          serverMessage: parsed.data.error.message,
        },
        options,
      )
    : new ApiError(status, { failure: "invalid-response" }, options);
}

/** Options for one request. */
interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal | undefined;
}

/** The API calls the web app makes, each returning parsed data. */
export interface ApiClient {
  /**
   * `GET /api/folders/{id}`: one page of a folder.
   * @param folderId The folder.
   * @param cursor The `nextCursor` of the previous page, or null for the first.
   * @param signal Aborts the request.
   */
  getFolder(
    folderId: string,
    cursor: string | null,
    signal?: AbortSignal,
  ): Promise<FolderListing>;
  /**
   * `POST /api/folders`: creates a folder.
   * @param request Parent folder and name.
   */
  createFolder(request: CreateFolderRequest): Promise<CreatedFolder>;
  /**
   * `PATCH /api/files/{id}` or `/api/folders/{id}`: gives an item a new name.
   * @param item The file or folder.
   * @param name The new name.
   */
  renameItem(item: ItemRef, name: string): Promise<void>;
  /**
   * `POST /api/items/move`: puts items in another folder.
   * @param request The items, the folder, and what to do about taken names.
   */
  moveItems(request: MoveItemsRequest): Promise<ItemResults>;
  /**
   * `POST /api/items/trash`: puts items in the trash.
   * @param items At most `MAX_ITEMS` files and folders.
   */
  trashItems(items: readonly ItemRef[]): Promise<ItemResults>;
  /**
   * `POST /api/items/restore`: takes items out of the trash.
   * @param items At most `MAX_ITEMS` files and folders.
   */
  restoreItems(items: readonly ItemRef[]): Promise<ItemResults>;
  /**
   * `POST /api/items/delete`: deletes items in the trash for good.
   * @param items At most `MAX_ITEMS` files and folders.
   */
  deleteItems(items: readonly ItemRef[]): Promise<ItemResults>;
  /**
   * `GET /api/trash`: the signed-in user's trash, newest first.
   * @param cursor `nextCursor` of the page before, or null for the first.
   * @param signal Aborts the request.
   */
  listTrash(cursor: string | null, signal?: AbortSignal): Promise<TrashList>;
  /**
   * `POST /api/trash/empty`: deletes for good what was trashed up to a time.
   * @param request The newest time the person has seen.
   */
  emptyTrash(request: EmptyTrashRequest): Promise<void>;
  /**
   * `POST /api/uploads`: starts an upload session.
   * @param request Folder, name, size, type and conflict policy.
   * @param signal Aborts the request.
   */
  createUpload(
    request: CreateUploadRequest,
    signal?: AbortSignal,
  ): Promise<UploadSession>;
  /**
   * `GET /api/uploads/{id}`: the session and its stored parts, to resume.
   * @param uploadId The session id.
   * @param signal Aborts the request.
   */
  getUpload(uploadId: string, signal?: AbortSignal): Promise<UploadSession>;
  /**
   * `POST /api/uploads/{id}/complete`: finishes an upload.
   * @param uploadId The session id.
   * @param request The BLAKE3 hash and conflict policy.
   * @param signal Aborts the request.
   */
  completeUpload(
    uploadId: string,
    request: CompleteUploadRequest,
    signal?: AbortSignal,
  ): Promise<FileEntry>;
  /**
   * `DELETE /api/uploads/{id}`: cancels an upload session.
   * @param uploadId The session id.
   */
  cancelUpload(uploadId: string): Promise<void>;
  /**
   * `GET /api/settings/storage`: where files are kept. Owner only.
   * @param signal Aborts the request.
   */
  getStorageSettings(signal?: AbortSignal): Promise<StorageSettings>;
  /**
   * `POST /api/settings/storage/test`: tries a bucket, saves nothing.
   * @param input The bucket and its key.
   */
  testStorage(input: S3StorageInput): Promise<StorageTestResult>;
  /**
   * `PUT /api/settings/storage`: keeps new files there and moves the rest.
   * @param request R2, or a bucket and its key.
   */
  saveStorage(request: SaveStorageRequest): Promise<StorageSettings>;
  /**
   * `POST /api/shares`: makes a link to a file or folder. Only this response
   * holds the link's address.
   * @param request The target and how long the link works.
   */
  createShare(request: CreateShareRequest): Promise<CreatedShare>;
  /**
   * `GET /api/shares`: the links that work, newest first.
   * @param cursor `nextCursor` of the page before, or null for the first.
   * @param signal Aborts the request.
   */
  listShares(cursor: string | null, signal?: AbortSignal): Promise<ShareList>;
  /**
   * `DELETE /api/shares/{id}`: turns a link off for good.
   * @param shareId The link.
   */
  revokeShare(shareId: string): Promise<void>;
  /**
   * `GET /api/devices`: the signed-in user's connected PCs, by name.
   * @param signal Aborts the request.
   */
  listDevices(signal?: AbortSignal): Promise<DeviceList>;
  /**
   * `PATCH /api/devices/{id}`: gives a PC a new name.
   * @param deviceId The PC.
   * @param request The new name.
   */
  renameDevice(deviceId: string, request: DeviceRequest): Promise<Device>;
  /**
   * `DELETE /api/devices/{id}`: disconnects a PC.
   * @param deviceId The PC.
   */
  disconnectDevice(deviceId: string): Promise<void>;
}

/**
 * The URL of a file's raw bytes, which the Worker sends as an attachment.
 * @param fileId The file.
 * @returns A same-origin path.
 */
export function rawFileUrl(fileId: string): string {
  return `/api/files/${encodeURIComponent(fileId)}/raw`;
}

/**
 * The URL to `PUT` one part of an upload to.
 * @param uploadId The session id.
 * @param partNumber From 1 to the session's `partCount`.
 * @returns A same-origin path.
 */
export function partUrl(uploadId: string, partNumber: number): string {
  return `/api/uploads/${encodeURIComponent(uploadId)}/parts/${String(partNumber)}`;
}

/**
 * Creates an {@link ApiClient}.
 * @param fetchFn The fetch implementation; the browser's `fetch` by default.
 * @returns The client.
 */
export function createApiClient(fetchFn: FetchLike = fetch): ApiClient {
  /**
   * Sends one request and parses the success body with `schema`.
   * @param url A same-origin path.
   * @param schema The schema for a 2xx body.
   * @param options Method, JSON body and abort signal.
   * @returns The parsed body.
   */
  async function request<T extends z.ZodType>(
    url: string,
    schema: T,
    options: RequestOptions = {},
  ): Promise<z.infer<T>> {
    const headers: Record<string, string> = { Accept: "application/json" };
    const init: RequestInit = {
      method: options.method ?? "GET",
      credentials: "same-origin",
      headers,
    };
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    if (options.signal !== undefined) {
      init.signal = options.signal;
    }

    let response: Response;
    try {
      response = await fetchFn(url, init);
    } catch (error) {
      if (options.signal?.aborted === true) {
        throw error;
      }
      throw new ApiError(0, { failure: "network" });
    }

    const body = response.status === 204 ? null : await readJson(response);
    if (!response.ok) {
      throw errorFromBody(response.status, body);
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError(response.status, { failure: "invalid-response" });
    }
    return parsed.data;
  }

  /**
   * Sends one of the calls that take only a list of items.
   * @param change The last part of the path.
   * @param items What to change.
   * @returns What happened to each.
   */
  const changeItems = (
    change: "trash" | "restore" | "delete",
    items: readonly ItemRef[],
  ): Promise<ItemResults> =>
    request(`/api/items/${change}`, ItemResults, {
      method: "POST",
      body: { items: items.map(({ kind, id }) => ({ kind, id })) },
    });

  return {
    getFolder: (folderId, cursor, signal) =>
      request(
        `/api/folders/${encodeURIComponent(folderId)}${
          cursor === null ? "" : `?cursor=${encodeURIComponent(cursor)}`
        }`,
        FolderListing,
        { signal },
      ),
    createFolder: (body) =>
      request("/api/folders", CreatedFolder, { method: "POST", body }),
    renameItem: async ({ kind, id }, name) => {
      const options: RequestOptions = { method: "PATCH", body: { name } };
      const path = encodeURIComponent(id);
      await (kind === "file"
        ? request(`/api/files/${path}`, FileEntry, options)
        : request(`/api/folders/${path}`, CreatedFolder, options));
    },
    moveItems: (body) =>
      request("/api/items/move", ItemResults, { method: "POST", body }),
    trashItems: (items) => changeItems("trash", items),
    restoreItems: (items) => changeItems("restore", items),
    deleteItems: (items) => changeItems("delete", items),
    listTrash: (cursor, signal) =>
      request(
        `/api/trash${
          cursor === null ? "" : `?cursor=${encodeURIComponent(cursor)}`
        }`,
        TrashList,
        { signal },
      ),
    emptyTrash: async (body) => {
      await request("/api/trash/empty", NoContent, { method: "POST", body });
    },
    createUpload: (body, signal) =>
      request("/api/uploads", UploadSession, { method: "POST", body, signal }),
    getUpload: (uploadId, signal) =>
      request(`/api/uploads/${encodeURIComponent(uploadId)}`, UploadSession, {
        signal,
      }),
    completeUpload: (uploadId, body, signal) =>
      request(
        `/api/uploads/${encodeURIComponent(uploadId)}/complete`,
        FileEntry,
        { method: "POST", body, signal },
      ),
    cancelUpload: async (uploadId) => {
      await request(`/api/uploads/${encodeURIComponent(uploadId)}`, NoContent, {
        method: "DELETE",
      });
    },
    getStorageSettings: (signal) =>
      request("/api/settings/storage", StorageSettings, { signal }),
    testStorage: (body) =>
      request("/api/settings/storage/test", StorageTestResult, {
        method: "POST",
        body,
      }),
    saveStorage: (body) =>
      request("/api/settings/storage", StorageSettings, {
        method: "PUT",
        body,
      }),
    createShare: (body) =>
      request("/api/shares", CreatedShare, { method: "POST", body }),
    listShares: (cursor, signal) =>
      request(
        `/api/shares${
          cursor === null ? "" : `?cursor=${encodeURIComponent(cursor)}`
        }`,
        ShareList,
        { signal },
      ),
    revokeShare: async (shareId) => {
      await request(`/api/shares/${encodeURIComponent(shareId)}`, NoContent, {
        method: "DELETE",
      });
    },
    listDevices: (signal) => request("/api/devices", DeviceList, { signal }),
    renameDevice: (deviceId, body) =>
      request(`/api/devices/${encodeURIComponent(deviceId)}`, Device, {
        method: "PATCH",
        body,
      }),
    disconnectDevice: async (deviceId) => {
      await request(`/api/devices/${encodeURIComponent(deviceId)}`, NoContent, {
        method: "DELETE",
      });
    },
  };
}
