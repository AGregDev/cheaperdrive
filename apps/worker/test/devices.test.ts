/** Connected PCs: connect, list, rename, disconnect, and the key check (ADR 0024). */
import {
  ConnectedDevice,
  Device,
  DEVICE_KEY_HEADER,
  DeviceList,
  ErrorBody,
  MAX_DEVICES,
} from "@cheaperdrive/api";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createApp } from "../src/app";
import {
  checkDevice,
  DEVICE_SEEN_INTERVAL_MS,
  hashDeviceKey,
} from "../src/devices";
import { findUser } from "../src/users";
import { api, resetUsers, rows, signIn, type TestUser } from "./helpers";

const app = createApp();
let alex: TestUser;
let sam: TestUser;

beforeEach(async () => {
  await resetUsers();
  alex = await signIn(app, "alex@example.com");
  sam = await signIn(app, "sam@example.com");
});

function post(name: unknown, user = alex) {
  return api(app, user, "POST", "/api/devices", { json: { name } });
}

async function connect(name = "Desk", user = alex): Promise<ConnectedDevice> {
  const response = await post(name, user);
  expect(response.status).toBe(201);
  return ConnectedDevice.parse(await response.json());
}

async function list(user = alex): Promise<Device[]> {
  const response = await api(app, user, "GET", "/api/devices");
  return DeviceList.parse(await response.json()).devices;
}

/** `GET /api/me` with a PC's key: the status, and the error code if any. */
async function meWith(key: string, user = alex) {
  const response = await api(app, user, "GET", "/api/me", {
    headers: { [DEVICE_KEY_HEADER]: key },
  });
  const error = ErrorBody.safeParse(await response.json());
  return [response.status, error.data?.error.code];
}

describe("connecting a PC", () => {
  it("lists it for its person only, and keeps only a hash of the key", async () => {
    const { device, key } = await connect("  Desk ");
    expect(device.name).toBe("Desk");
    expect(await list()).toEqual([device]);
    expect(await list(sam)).toEqual([]);
    expect(await meWith(key)).toEqual([200, undefined]);
    const [row] = await rows(
      z.object({ stored: z.string() }),
      "SELECT json_group_array(hex(key_hash) || name) AS stored FROM devices",
    );
    const hash = [...new Uint8Array(await hashDeviceKey(key))]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();
    expect(row?.stored).toBe(JSON.stringify([`${hash}Desk`]));
  });

  it("refuses names that are empty, too long or not one line", async () => {
    for (const name of ["", "  ", "a\nb", "a\u202eb", "x".repeat(61), 1]) {
      const refused = await post(name);
      expect(refused.status, JSON.stringify(name)).toBe(400);
      expect(await refused.text()).toContain('"invalid_name"');
    }
    expect(await list()).toEqual([]);
  });

  it("stops at the most PCs one person can have", async () => {
    for (let n = 0; n < MAX_DEVICES; n += 1) await connect(`PC ${String(n)}`);
    const refused = await post("One more");
    expect(refused.status).toBe(400);
    expect(ErrorBody.parse(await refused.json()).error.message).toContain(
      "Disconnect one first",
    );
    await connect("Another person's", sam);
    const [first] = await list();
    await api(app, alex, "DELETE", `/api/devices/${first?.id ?? ""}`);
    await connect("One more");
    expect(await list()).toHaveLength(MAX_DEVICES);
  });
});

describe("a PC's key", () => {
  it("is refused once the PC is disconnected; the person's own sign-in still works", async () => {
    const { device, key } = await connect();
    const other = await connect("Laptop");
    const path = `/api/devices/${device.id}`;
    expect((await api(app, alex, "DELETE", path)).status).toBe(204);
    expect(await meWith(key)).toEqual([403, "device_disconnected"]);
    expect(await meWith(other.key)).toEqual([200, undefined]);
    expect((await api(app, alex, "GET", "/api/me")).status).toBe(200);
    expect(await list()).toEqual([other.device]);
    expect((await api(app, alex, "DELETE", path)).status).toBe(404);
    expect(
      await rows(
        z.object({ action: z.string() }),
        "SELECT action FROM activity_events WHERE target_id = ?1 ORDER BY id",
        device.id,
      ),
    ).toEqual([{ action: "device.connect" }, { action: "device.disconnect" }]);
  });

  it("is refused with another person's sign-in, and when it is made up", async () => {
    const { key } = await connect();
    expect(await meWith(key, sam)).toEqual([403, "device_disconnected"]);
    for (const wrong of ["", "x", "A".repeat(43)]) {
      expect(await meWith(wrong)).toEqual([403, "device_disconnected"]);
    }
  });

  it("notes when the PC was seen, at most every 15 minutes", async () => {
    const { device, key } = await connect();
    const user = await findUser(env.DB, alex.email);
    if (user === undefined) throw new Error("no such user");
    const soon = device.lastSeenAt + DEVICE_SEEN_INTERVAL_MS - 1;
    expect((await checkDevice(env.DB, user, key, soon)).seen).toBeUndefined();
    await (
      await checkDevice(env.DB, user, key, soon + 1)
    ).seen;
    expect((await list())[0]?.lastSeenAt).toBe(soon + 1);
  });
});

describe("somebody else's PC", () => {
  it("cannot be renamed or disconnected", async () => {
    const { device, key } = await connect();
    const path = `/api/devices/${device.id}`;
    const json = { name: "Mine" };
    expect((await api(app, sam, "PATCH", path, { json })).status).toBe(404);
    expect((await api(app, sam, "DELETE", path)).status).toBe(404);
    expect(await meWith(key)).toEqual([200, undefined]);
    const renamed = await api(app, alex, "PATCH", path, { json });
    expect(Device.parse(await renamed.json())).toEqual({ ...device, ...json });
  });
});
