/**
 * The shared API schemas from `@cheaperdrive/api`, with OpenAPI component
 * names attached. Routes use these so the document gets `$ref`s.
 */
import {
  CompleteUploadRequest,
  ConnectedDevice,
  Device,
  DeviceList,
  DeviceRequest,
  CreatedShare,
  CreateShareRequest,
  ShareList,
  CreatedFolder,
  CreateFolderRequest,
  CreateUploadRequest,
  ErrorBody,
  FileEntry,
  FolderListing,
  Me,
  UploadedPart,
  UploadSession,
  S3StorageInput,
  SaveStorageRequest,
  StorageSettings,
  StorageTestResult,
  EmptyTrashRequest,
  ItemResults,
  ItemsRequest,
  MoveItemsRequest,
  RenameRequest,
  TrashList,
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

/** {@link S3StorageInput} as the `S3StorageInput` component. */
export const S3StorageInputSchema = S3StorageInput.openapi("S3StorageInput");

/** {@link SaveStorageRequest} as the `SaveStorageRequest` component. */
export const SaveStorageRequestSchema =
  SaveStorageRequest.openapi("SaveStorageRequest");

/** {@link StorageSettings} as the `StorageSettings` component. */
export const StorageSettingsSchema = StorageSettings.openapi("StorageSettings");

/** {@link StorageTestResult} as the `StorageTestResult` component. */
export const StorageTestResultSchema =
  StorageTestResult.openapi("StorageTestResult");

/** {@link CreateShareRequest} as the `CreateShareRequest` component. */
export const CreateShareRequestSchema =
  CreateShareRequest.openapi("CreateShareRequest");

/** {@link CreatedShare} as the `CreatedShare` component. */
export const CreatedShareSchema = CreatedShare.openapi("CreatedShare");

/** {@link ShareList} as the `ShareList` component. */
export const ShareListSchema = ShareList.openapi("ShareList");

/** {@link RenameRequest} as the `RenameRequest` component. */
export const RenameRequestSchema = RenameRequest.openapi("RenameRequest");

/** {@link ItemsRequest} as the `ItemsRequest` component. */
export const ItemsRequestSchema = ItemsRequest.openapi("ItemsRequest");

/** {@link MoveItemsRequest} as the `MoveItemsRequest` component. */
export const MoveItemsRequestSchema =
  MoveItemsRequest.openapi("MoveItemsRequest");

/** {@link ItemResults} as the `ItemResults` component. */
export const ItemResultsSchema = ItemResults.openapi("ItemResults");

/** {@link TrashList} as the `TrashList` component. */
export const TrashListSchema = TrashList.openapi("TrashList");

/** {@link EmptyTrashRequest} as the `EmptyTrashRequest` component. */
export const EmptyTrashRequestSchema =
  EmptyTrashRequest.openapi("EmptyTrashRequest");

/** {@link Device} as the `Device` component. */
export const DeviceSchema = Device.openapi("Device");

/** {@link DeviceRequest} as the `DeviceRequest` component. */
export const DeviceRequestSchema = DeviceRequest.openapi("DeviceRequest");

/** {@link ConnectedDevice} as the `ConnectedDevice` component. */
export const ConnectedDeviceSchema = ConnectedDevice.openapi("ConnectedDevice");

/** {@link DeviceList} as the `DeviceList` component. */
export const DeviceListSchema = DeviceList.openapi("DeviceList");

/** Path parameters of routes on one item: a UUID `id`. */
export const IdParamsSchema = z.object({
  id: z.uuid().openapi({ param: { name: "id", in: "path" } }),
});

/** A raw byte stream, for request and response bodies that are not JSON. */
export const BinarySchema = z.string().openapi({ format: "binary" });
