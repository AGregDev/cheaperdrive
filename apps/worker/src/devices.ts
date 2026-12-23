/**
 * Connected PCs (ADR 0024). A PC signs in through Access as the person who
 * uses it. On top of that it has a key: 256 random bits, of which D1 keeps
 * only the SHA-256. The PC sends the key with every request, so that
 * disconnecting it works at once, also while its Access token is still valid.
 *
 * The key only ever takes rights away. A request without one is an ordinary
 * request of that person, so the key does not stop somebody who copied the
 * Access sign-in off the PC; ending that sign-in in Cloudflare does.
 */
import {
  ConnectedDevice,
  Device,
  DeviceKey,
  MAX_DEVICES,
  type DeviceList,
} from "@cheaperdrive/api";
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import { z } from "zod";
import { allRows, firstRow, type Db } from "./db";
import { ApiError } from "./errors";
import { toBase64Url } from "./folders";
import {
  commonErrors,
  errorContent,
  userSecurity,
  type AppEnv,
} from "./routing";
import {
  ConnectedDeviceSchema,
  DeviceListSchema,
  DeviceRequestSchema,
  DeviceSchema,
  IdParamsSchema,
} from "./schemas";
import type { CurrentUser } from "./users";
import { uuidv7 } from "./uuid";

/** `last_seen_at` is written at most this often per PC. */
export const DEVICE_SEEN_INTERVAL_MS = 15 * 60 * 1000;

const DeviceRow = z.object({
  id: z.string(),
  name: z.string(),
  created_at: z.number(),
  last_seen_at: z.number(),
});

function device(row: z.infer<typeof DeviceRow>): Device {
  return Device.parse({
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
  });
}

/** The SHA-256 of a PC's key, which is all that D1 stores. */
export function hashDeviceKey(key: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
}

/**
 * Checks the key a request came with. Throws {@link ApiError}
 * `device_disconnected` unless it belongs to a connected PC of `user`.
 * `seen` is a promise that notes when the PC was seen, or `undefined` when no
 * write is due.
 */
export async function checkDevice(
  db: Db,
  user: CurrentUser,
  key: string,
  now: number = Date.now(),
): Promise<{ seen: Promise<unknown> | undefined }> {
  const row = DeviceKey.safeParse(key).success
    ? await firstRow(
        z.object({ id: z.string(), last_seen_at: z.number() }),
        db
          .prepare(
            `SELECT id, last_seen_at FROM devices
             WHERE key_hash = ?1 AND user_id = ?2 AND revoked_at IS NULL`,
          )
          .bind(await hashDeviceKey(key), user.id),
      )
    : undefined;
  if (row === undefined) {
    throw new ApiError("device_disconnected");
  }
  const cutoff = now - DEVICE_SEEN_INTERVAL_MS;
  const seen =
    row.last_seen_at > cutoff
      ? undefined
      : db
          .prepare(
            "UPDATE devices SET last_seen_at = ?2 WHERE id = ?1 AND last_seen_at <= ?3",
          )
          .bind(row.id, now, cutoff)
          .run();
  return { seen };
}

/**
 * Connects a PC and returns its key. Throws {@link ApiError}
 * `invalid_request` when `user` has {@link MAX_DEVICES} already.
 */
export async function connectDevice(
  db: Db,
  user: CurrentUser,
  name: string,
  now: number = Date.now(),
): Promise<ConnectedDevice> {
  const id = uuidv7(now);
  const key = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO devices (id, user_id, name, key_hash, created_at, last_seen_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?5
         WHERE (SELECT count(*) FROM devices WHERE user_id = ?2 AND revoked_at IS NULL) < ?6
         RETURNING id`,
      )
      .bind(id, user.id, name, await hashDeviceKey(key), now, MAX_DEVICES),
    // changes() is the number of rows the statement just before this changed.
    db
      .prepare(
        `INSERT INTO activity_events (id, at, actor_user_id, action, target_kind, target_id, details)
         SELECT ?1, ?2, ?3, 'device.connect', 'device', ?4, json_object('name', ?5)
         WHERE changes() = 1`,
      )
      .bind(uuidv7(now), now, user.id, id, name),
  ]);
  if (inserted?.results.length !== 1) {
    throw new ApiError(
      "invalid_request",
      `You already have ${String(MAX_DEVICES)} PCs connected. Disconnect one first.`,
    );
  }
  return ConnectedDevice.parse({
    device: { id, name, createdAt: now, lastSeenAt: now },
    key,
  });
}

/** The connected PCs of `user`, by name. */
export async function listDevices(
  db: Db,
  user: CurrentUser,
): Promise<DeviceList> {
  const found = await allRows(
    DeviceRow,
    db
      .prepare(
        `SELECT id, name, created_at, last_seen_at FROM devices
         WHERE user_id = ?1 AND revoked_at IS NULL
         ORDER BY name COLLATE NOCASE, id`,
      )
      .bind(user.id),
  );
  return { devices: found.map(device) };
}

/** Renames a connected PC of `user`; throws `not_found` for any other. */
export async function renameDevice(
  db: Db,
  user: CurrentUser,
  id: string,
  name: string,
): Promise<Device> {
  const row = await firstRow(
    DeviceRow,
    db
      .prepare(
        `UPDATE devices SET name = ?3
         WHERE id = ?1 AND user_id = ?2 AND revoked_at IS NULL
         RETURNING id, name, created_at, last_seen_at`,
      )
      .bind(id, user.id, name),
  );
  if (row === undefined) {
    throw new ApiError("not_found");
  }
  return device(row);
}

/**
 * Disconnects a PC of `user` for good: from now on its key is refused.
 * Throws `not_found` for any other PC and for one disconnected already.
 */
export async function disconnectDevice(
  db: Db,
  user: CurrentUser,
  id: string,
  now: number = Date.now(),
): Promise<void> {
  const [disconnected] = await db.batch([
    db
      .prepare(
        `UPDATE devices SET revoked_at = ?3
         WHERE id = ?1 AND user_id = ?2 AND revoked_at IS NULL
         RETURNING id`,
      )
      .bind(id, user.id, now),
    db
      .prepare(
        `INSERT INTO activity_events (id, at, actor_user_id, action, target_kind, target_id, details)
         SELECT ?1, ?2, ?3, 'device.disconnect', 'device', id, json_object('name', name)
         FROM devices WHERE id = ?4 AND changes() = 1`,
      )
      .bind(uuidv7(now), now, user.id, id),
  ]);
  if (disconnected?.results.length !== 1) {
    throw new ApiError("not_found");
  }
}

const deviceBody = {
  required: true,
  content: { "application/json": { schema: DeviceRequestSchema } },
};

const connectRoute = createRoute({
  method: "post",
  path: "/api/devices",
  summary: "Connect a PC",
  description:
    "Adds a PC of this user. `key` is sent only in this response; the PC sends it in the `Cheaperdrive-Device` header of every later request.",
  security: userSecurity,
  request: { body: deviceBody },
  responses: {
    201: {
      description: "The PC and its key.",
      content: { "application/json": { schema: ConnectedDeviceSchema } },
    },
    400: errorContent(
      `\`invalid_name\`: the name breaks a rule; \`invalid_request\`: the body is not valid, or this user has ${String(MAX_DEVICES)} PCs already.`,
    ),
    ...commonErrors(true),
  },
});

const listRoute = createRoute({
  method: "get",
  path: "/api/devices",
  summary: "List this user's connected PCs",
  security: userSecurity,
  responses: {
    200: {
      description: "The PCs, by name.",
      content: { "application/json": { schema: DeviceListSchema } },
    },
    ...commonErrors(false),
  },
});

const NOT_FOUND = errorContent(
  "`not_found`: no such PC, one that is disconnected, or somebody else's.",
);

const renameRoute = createRoute({
  method: "patch",
  path: "/api/devices/{id}",
  summary: "Rename a PC",
  security: userSecurity,
  request: { params: IdParamsSchema, body: deviceBody },
  responses: {
    200: {
      description: "The PC with its new name.",
      content: { "application/json": { schema: DeviceSchema } },
    },
    400: errorContent(
      "`invalid_name`: the name breaks a rule; `invalid_request`: a malformed id or body.",
    ),
    404: NOT_FOUND,
    ...commonErrors(true),
  },
});

const disconnectRoute = createRoute({
  method: "delete",
  path: "/api/devices/{id}",
  summary: "Disconnect a PC",
  description:
    "The PC's key is refused from the next request on. This does not end the Access sign-in that is stored on the PC.",
  security: userSecurity,
  request: { params: IdParamsSchema },
  responses: {
    204: { description: "The PC is disconnected." },
    400: errorContent("`invalid_request`: a malformed id."),
    404: NOT_FOUND,
    ...commonErrors(true),
  },
});

/** Adds the routes for connected PCs to `app`. */
export function registerDeviceRoutes(app: OpenAPIHono<AppEnv>): void {
  app.openapi(connectRoute, async (c) =>
    c.json(
      await connectDevice(c.env.DB, c.get("user"), c.req.valid("json").name),
      201,
    ),
  );
  app.openapi(listRoute, async (c) =>
    c.json(await listDevices(c.env.DB, c.get("user")), 200),
  );
  app.openapi(renameRoute, async (c) =>
    c.json(
      await renameDevice(
        c.env.DB,
        c.get("user"),
        c.req.valid("param").id,
        c.req.valid("json").name,
      ),
      200,
    ),
  );
  app.openapi(disconnectRoute, async (c) => {
    await disconnectDevice(c.env.DB, c.get("user"), c.req.valid("param").id);
    return c.body(null, 204);
  });
}
