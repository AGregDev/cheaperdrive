/** Connected PCs: the contract of `/api/devices` (ADR 0024). */
import { z } from "zod";

/** Most PCs one person can have connected. */
export const MAX_DEVICES = 20;

/** Most characters in a PC's name. */
export const MAX_DEVICE_NAME_LENGTH = 60;

/**
 * The request header in which a connected PC sends its key, next to its
 * Access token. The Worker refuses a request with the key of a PC that was
 * disconnected.
 */
export const DEVICE_KEY_HEADER = "Cheaperdrive-Device";

/** A PC's key: 32 random bytes as base64url. */
export const DeviceKey = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);

/** What a PC's name must be, for people. */
export const DEVICE_NAME_RULE = `Use 1 to ${String(MAX_DEVICE_NAME_LENGTH)} characters, without hidden characters.`;

/** A name for a PC: trimmed, on one line, not empty. */
export const DeviceName = z
  .string()
  .trim()
  .min(1, DEVICE_NAME_RULE)
  .max(MAX_DEVICE_NAME_LENGTH, DEVICE_NAME_RULE)
  .regex(/^\P{C}*$/u, DEVICE_NAME_RULE);

/** A PC that is connected now. */
export const Device = z.object({
  id: z.uuid(),
  name: z.string().min(1),
  createdAt: z.int().nonnegative(),
  /** When it last made a request, to about 15 minutes. */
  lastSeenAt: z.int().nonnegative(),
});
/** A parsed {@link Device}. */
export type Device = z.infer<typeof Device>;

/** `POST /api/devices` and `PATCH /api/devices/{id}`: the PC's name. */
export const DeviceRequest = z.object({ name: DeviceName });
/** A parsed {@link DeviceRequest}. */
export type DeviceRequest = z.infer<typeof DeviceRequest>;

/**
 * `POST /api/devices` response. `key` is sent this once: the server keeps
 * only a hash of it.
 */
export const ConnectedDevice = z.object({ device: Device, key: DeviceKey });
/** A parsed {@link ConnectedDevice}. */
export type ConnectedDevice = z.infer<typeof ConnectedDevice>;

/** `GET /api/devices`: this person's connected PCs, by name. */
export const DeviceList = z.object({
  devices: z.array(Device).max(MAX_DEVICES),
});
/** A parsed {@link DeviceList}. */
export type DeviceList = z.infer<typeof DeviceList>;
