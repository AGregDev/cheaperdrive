/**
 * First login, owner election, home folders and races, through the
 * production entry point: the token is checked against the fake team JWKS
 * served by outboundService (vitest.config.ts), with real local D1.
 */
import { ErrorBody, Me } from "@cheaperdrive/api";
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { nameKey } from "../src/names";
import {
  accessHeaders,
  PROD_ORIGIN,
  resetUsers,
  rows,
  userToken,
} from "./helpers";

async function getMe(email: string): Promise<Response> {
  return exports.default.fetch(`${PROD_ORIGIN}/api/me`, {
    headers: accessHeaders(await userToken(email)),
  });
}

async function me(email: string): Promise<Me> {
  const response = await getMe(email);
  expect(response.status).toBe(200);
  return Me.parse(await response.json());
}

const Count = z.object({ n: z.number() });
async function count(sql: string): Promise<number> {
  const [row] = await rows(Count, sql);
  return row?.n ?? -1;
}

beforeEach(resetUsers);

describe("first login", () => {
  it("creates the owner, a home folder and an activity event", async () => {
    const body = await me("Alex@Example.com");
    expect(body.user).toMatchObject({
      email: "alex@example.com",
      displayName: "alex",
      role: "owner",
    });
    expect(body.homeFolder.name).toBe("alex");

    const [folder] = await rows(
      z.object({
        owner_id: z.string(),
        parent_id: z.null(),
        name_key: z.string(),
        is_home: z.literal(1),
      }),
      "SELECT owner_id, parent_id, name_key, is_home FROM folders WHERE id = ?1",
      body.homeFolder.id,
    );
    expect(folder).toEqual({
      owner_id: body.user.id,
      parent_id: null,
      name_key: "alex",
      is_home: 1,
    });

    const events = await rows(
      z.object({
        action: z.string(),
        target_kind: z.string(),
        target_id: z.string(),
        actor_user_id: z.string(),
        details: z.string(),
      }),
      "SELECT action, target_kind, target_id, actor_user_id, details FROM activity_events",
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: "user.join",
      target_kind: "user",
      target_id: body.user.id,
      actor_user_id: body.user.id,
    });
    expect(JSON.parse(events[0]?.details ?? "")).toEqual({
      email: "alex@example.com",
      displayName: "alex",
      homeFolderId: body.homeFolder.id,
      homeFolderName: "alex",
      role: "owner",
    });

    const [user] = await rows(
      z.object({ created_at: z.number(), last_seen_at: z.number() }),
      "SELECT created_at, last_seen_at FROM users",
    );
    expect(user?.last_seen_at).toBe(user?.created_at);
  });

  it("makes the second user a member", async () => {
    expect((await me("first@example.com")).user.role).toBe("owner");
    expect((await me("second@example.com")).user.role).toBe("member");
  });

  it("never promotes a newcomer when the deployment has lost its owner", async () => {
    expect((await me("first@example.com")).user.role).toBe("owner");
    await env.DB.prepare("UPDATE users SET role = 'member'").run();
    expect((await me("newcomer@example.com")).user.role).toBe("member");
    expect(
      await count("SELECT count(*) AS n FROM users WHERE role = 'owner'"),
    ).toBe(0);
  });

  it("returns the same user on later requests", async () => {
    const first = await me("alex@example.com");
    const again = await me("ALEX@example.com");
    expect(again).toEqual(first);
    expect(await count("SELECT count(*) AS n FROM users")).toBe(1);
    expect(await count("SELECT count(*) AS n FROM activity_events")).toBe(1);
  });

  it("elects exactly one owner among 5 simultaneous first logins", async () => {
    const emails = ["a", "b", "c", "d", "e"].map((x) => `${x}@example.com`);
    const bodies = await Promise.all(emails.map((email) => me(email)));
    expect(bodies.filter((body) => body.user.role === "owner")).toHaveLength(1);
    expect(await count("SELECT count(*) AS n FROM users")).toBe(5);
    expect(
      await count("SELECT count(*) AS n FROM users WHERE role = 'owner'"),
    ).toBe(1);
    expect(
      await count("SELECT count(*) AS n FROM folders WHERE is_home = 1"),
    ).toBe(5);
  });

  it("creates one user for 5 simultaneous first requests of the same email", async () => {
    const bodies = await Promise.all(
      Array.from({ length: 5 }, () => me("same@example.com")),
    );
    expect(new Set(bodies.map((body) => body.user.id)).size).toBe(1);
    expect(new Set(bodies.map((body) => body.homeFolder.id)).size).toBe(1);
    expect(await count("SELECT count(*) AS n FROM users")).toBe(1);
    expect(await count("SELECT count(*) AS n FROM folders")).toBe(1);
    expect(await count("SELECT count(*) AS n FROM activity_events")).toBe(1);
  });
});

describe("home folder names", () => {
  it("adds a number when the name is taken, keeping the display name's casing", async () => {
    await me("alex@one.example");
    // A shared root folder named "Alex 2" (different case) is also taken.
    const owner = await rows(
      z.object({ id: z.string() }),
      "SELECT id FROM users",
    );
    await env.DB.prepare(
      `INSERT INTO folders (id, owner_id, name, name_key, created_at, created_by, updated_at)
       VALUES ('shared-1', ?1, 'Alex 2', ?2, 0, ?1, 0)`,
    )
      .bind(owner[0]?.id, nameKey("Alex 2"))
      .run();

    expect((await me("alex@two.example")).homeFolder.name).toBe("alex 3");
    expect((await me("alex@three.example")).homeFolder.name).toBe("alex 4");
  });

  it("gives clashing simultaneous new users distinct names", async () => {
    const bodies = await Promise.all(
      ["a", "b", "c", "d", "e"].map((domain) => me(`sam@${domain}.example`)),
    );
    expect(bodies.map((body) => body.homeFolder.name).sort()).toEqual([
      "sam",
      "sam 2",
      "sam 3",
      "sam 4",
      "sam 5",
    ]);
  });

  it("does not count trashed root folders as taken", async () => {
    const first = await me("kim@one.example");
    await env.DB.prepare(
      "UPDATE folders SET trashed_at = 1, trash_root_id = id WHERE id = ?1",
    )
      .bind(first.homeFolder.id)
      .run();
    expect((await me("kim@two.example")).homeFolder.name).toBe("kim");
  });
});

describe("account state", () => {
  it("answers 403 account_disabled for a disabled user", async () => {
    await me("gone@example.com");
    await env.DB.prepare("UPDATE users SET disabled_at = 1").run();
    const response = await getMe("gone@example.com");
    expect(response.status).toBe(403);
    expect(ErrorBody.parse(await response.json()).error.code).toBe(
      "account_disabled",
    );
  });

  it("updates last_seen_at only when it is older than an hour", async () => {
    await me("seen@example.com");
    const lastSeen = () =>
      rows(z.object({ t: z.number() }), "SELECT last_seen_at AS t FROM users");

    await env.DB.prepare("UPDATE users SET last_seen_at = 1000").run();
    await me("seen@example.com");
    const [updated] = await lastSeen();
    expect(updated?.t).toBeGreaterThan(Date.now() - 60_000);

    const recent = Date.now() - 30 * 60_000;
    await env.DB.prepare("UPDATE users SET last_seen_at = ?1")
      .bind(recent)
      .run();
    await me("seen@example.com");
    expect((await lastSeen())[0]?.t).toBe(recent);
  });
});
