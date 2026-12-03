/**
 * The shared API schemas from `@cheaperdrive/api`, with OpenAPI component
 * names attached. Routes use these so the document gets `$ref`s.
 */
import {
  CompleteUploadRequest,
  CreatedFolder,
  CreateFolderRequest,
  CreateUploadRequest,
  ErrorBody,
  FileEntry,
  FolderListing,
  Me,
  UploadedPart,
  UploadSession,
} from "@cheaperdrive/api";
import { z } from "@hono/zod-openapi";

/** {@link Me} as the `Me` component. */
export const MeSchema = Me.openapi("Me");

/** {@link ErrorBody} as the `ErrorBody` component. */
export const ErrorBodySchema = ErrorBody.openapi("ErrorBody");

/** `GET /api/health`: the Worker is up. */
export const HealthSchema = z
  .object({ status: z.literal("ok") })
  .openapi("Health");

/** {@link FolderListing} as the `FolderListing` component. */
export const FolderListingSchema = FolderListing.openapi("FolderListing");

/** {@link CreateFolderRequest} as the `CreateFolderRequest` component. */
export const CreateFolderRequestSchema = CreateFolderRequest.openapi(
  "CreateFolderRequest",
);

/** {@link CreatedFolder} as the `CreatedFolder` component. */
export const CreatedFolderSchema = CreatedFolder.openapi("CreatedFolder");

/** {@link CreateUploadRequest} as the `CreateUploadRequest` component. */
export const CreateUploadRequestSchema = CreateUploadRequest.openapi(
  "CreateUploadRequest",
);

/** {@link UploadSession} as the `UploadSession` component. */
export const UploadSessionSchema = UploadSession.openapi("UploadSession");

/** {@link UploadedPart} as the `UploadedPart` component. */
export const UploadedPartSchema = UploadedPart.openapi("UploadedPart");

/** {@link CompleteUploadRequest} as the `CompleteUploadRequest` component. */
export const CompleteUploadRequestSchema = CompleteUploadRequest.openapi(
  "CompleteUploadRequest",
);

/** {@link FileEntry} as the `FileEntry` component. */
export const FileEntrySchema = FileEntry.openapi("FileEntry");

/** Path parameters of routes on one item: a UUID `id`. */
export const IdParamsSchema = z.object({
  id: z.uuid().openapi({ param: { name: "id", in: "path" } }),
});

/** A raw byte stream, for request and response bodies that are not JSON. */
export const BinarySchema = z.string().openapi({ format: "binary" });
