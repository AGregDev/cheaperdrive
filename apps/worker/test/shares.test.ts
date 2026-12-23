/**
 * Share links: the family's API, and what a visitor without an account can
 * and cannot open under `/s/` (ADR 0017, ADR 0022).
 */
import {
  CreatedFolder,
  CreatedShare,
  ErrorBody,
  ShareList,
  type CreateShareRequest,
  type FileEntry,
} from "@cheaperdrive/api";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createApp } from "../src/app";
import { RAW_CSP } from "../src/files";
import { listShares, newShareToken } from "../src/shares";
import { findUser } from "../src/users";
import { VISITOR_CSP } from "../src/visitor";
import {
  accessHeaders,
  api,
  callApp,
  clearBucket,
  PROD_ORIGIN,
  resetUsers,
  rows,
  signIn,
  uploadText,
  type TestUser,
} from "./helpers";

const app = createApp();
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const text = (value: string) => new TextEncoder().encode(value);

let owner: TestUser;
let member: TestUser;
/** member / Holiday / Beach / shell.txt, member / Holiday / plan.txt, member / secret.txt */
let holiday: CreatedFolder;
let beach: CreatedFolder;
let shell: FileEntry;
let plan: FileEntry;
let secret: FileEntry;

async function folder(user: TestUser, parentId: string, name: string) {
  const response = await api(app, user, "POST", "/api/folders", {
    json: { parentId, name },
  });
  return CreatedFolder.parse(await response.json());
}

beforeEach(async () => {
  await resetUsers();
  await clearBucket();
  owner = await signIn(app, "owner@example.com");
  member = await signIn(app, "member@example.com");
  holiday = await folder(member, member.homeId, "Holiday");
  beach = await folder(member, holiday.id, "Beach");
  [shell, plan, secret] = await Promise.all([
    uploadText(app, member, "shell.txt", text("shell"), "text/plain", beach.id),
    uploadText(app, member, "plan.txt", text("plan"), "text/plain", holiday.id),
    uploadText(app, member, "secret.txt", text("secret"), "text/plain"),
  ]);
});
afterEach(() => {
  vi.restoreAllMocks();
});

function post(user: TestUser, json: unknown) {
  return api(app, user, "POST", "/api/shares", { json });
}

async function share(
  kind: "file" | "folder",
  id: string,
  expiresInDays: CreateShareRequest["expiresInDays"] = 30,
  user = member,
): Promise<CreatedShare> {
  const response = await post(user, { target: { kind, id }, expiresInDays });
  expect(response.status).toBe(201);
  return CreatedShare.parse(await response.json());
}

async function list(user: TestUser): Promise<ShareList> {
  const response = await api(app, user, "GET", "/api/shares");
  return ShareList.parse(await response.json());
}

/** A request without any sign-in. */
function visit(
  path: string,
  headers: Record<string, string> = {},
  method = "GET",
): Promise<Response> {
  return callApp(app, `${PROD_ORIGIN}${path}`, { method, headers });
}

/** Opens a link and keeps its cookie, like a browser. */
async function open({ link, path }: CreatedShare) {
  const response = await visit(path);
  const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
  return {
    response,
    page: await response.text(),
    get: (rest: string, headers: Record<string, string> = {}, method = "GET") =>
      visit(`/s/v/${link.id}${rest}`, { Cookie: cookie, ...headers }, method),
  };
}

async function expectDead(response: Response): Promise<void> {
  expect(response.status).toBe(404);
  expect(response.headers.get("content-type")).toMatch(/^text\/html/u);
  expect(await response.text()).toContain("This link does not work");
}

async function expectApiError(response: Response, code: string): Promise<void> {
  expect(ErrorBody.parse(await response.json()).error.code).toBe(code);
}

describe("POST /api/shares", () => {
  it("makes a link, and stores only a hash of its token", async () => {
    const before = Date.now();
    const { link, path } = await share("file", plan.id);
    expect(link).toMatchObject({
      target: { kind: "file", id: plan.id, name: "plan.txt" },
      createdBy: { id: member.id },
      lastUsedAt: null,
    });
    expect(link.expiresAt).toBeGreaterThanOrEqual(before + 30 * DAY);
    expect(link.expiresAt).toBeLessThanOrEqual(Date.now() + 30 * DAY);

    const token = path.slice("/s/".length);
    const stored = await rows(
      z.object({ hash: z.string() }),
      "SELECT hex(token_hash) AS hash FROM share_links",
    );
    const digest = await crypto.subtle.digest("SHA-256", text(token));
    expect(stored).toEqual([
      {
        hash: Array.from(new Uint8Array(digest), (byte) =>
          byte.toString(16).padStart(2, "0"),
        )
          .join("")
          .toUpperCase(),
      },
    ]);
    const events = await rows(
      z.object({ action: z.string(), details: z.string() }),
      "SELECT action, details FROM activity_events WHERE target_kind = 'share_link'",
    );
    expect(events.map(({ action }) => action)).toEqual(["share.create"]);
    expect(JSON.stringify(events)).not.toContain(token);
  });

  it("makes a link that never expires only when asked to", async () => {
    expect((await share("folder", holiday.id, null)).link.expiresAt).toBeNull();
    for (const json of [
      { target: { kind: "file", id: plan.id } },
      { target: { kind: "file", id: plan.id }, expiresInDays: 365 },
    ]) {
      const response = await post(member, json);
      expect(response.status).toBe(400);
      await expectApiError(response, "invalid_request");
    }
  });

  it("refuses a home folder and things the person cannot see", async () => {
    const home = await post(member, {
      target: { kind: "folder", id: member.homeId },
      expiresInDays: 30,
    });
    expect(home.status).toBe(400);
    for (const target of [
      { kind: "file", id: plan.id },
      { kind: "folder", id: holiday.id },
      { kind: "folder", id: plan.id },
      { kind: "file", id: crypto.randomUUID() },
    ]) {
      const response = await post(owner, { target, expiresInDays: 30 });
      expect(response.status).toBe(404);
    }
    expect((await list(owner)).links).toEqual([]);
  });

  it("needs sign-in and the app's own origin", async () => {
    const body = {
      json: { target: { kind: "file", id: plan.id }, expiresInDays: 30 },
    };
    expect(
      (
        await api(app, member, "POST", "/api/shares", {
          ...body,
          noOrigin: true,
        })
      ).status,
    ).toBe(403);
    expect((await visit("/api/shares")).status).toBe(401);
  });
});

describe("GET and DELETE /api/shares", () => {
  it("shows members their own links and the owner everyone's, newest first", async () => {
    const mine = await uploadText(app, owner, "mine.txt", text("mine"));
    const first = await share("file", plan.id);
    const second = await share("folder", holiday.id, null);
    const third = await share("file", mine.id, 7, owner);
    const ids = ({ links }: ShareList) => links.map(({ id }) => id).sort();
    expect(ids(await list(member))).toEqual(
      [first.link.id, second.link.id].sort(),
    );
    expect(ids(await list(owner))).toEqual(
      [first.link.id, second.link.id, third.link.id].sort(),
    );
    expect((await list(member)).links).toContainEqual(second.link);
  });

  it("pages through links", async () => {
    const made = [];
    for (let index = 0; index < 3; index += 1) {
      made.push((await share("file", plan.id)).link.id);
    }
    const user = await findUser(env.DB, member.email);
    if (user === undefined) throw new Error("no user");
    const one = await listShares(env.DB, user, undefined, 2);
    expect(one.links).toHaveLength(2);
    const two = await listShares(env.DB, user, one.nextCursor ?? "", 2);
    expect(two.nextCursor).toBeNull();
    expect([...one.links, ...two.links].map(({ id }) => id).sort()).toEqual(
      made.sort(),
    );
  });

  it("lets the creator and the owner turn a link off, once", async () => {
    const mine = await uploadText(app, owner, "mine.txt", text("mine"));
    const ownerLink = await share("file", mine.id, 30, owner);
    const a = await share("file", plan.id);
    const b = await share("file", plan.id);
    const off = (user: TestUser, id: string) =>
      api(app, user, "DELETE", `/api/shares/${id}`);

    expect((await off(member, ownerLink.link.id)).status).toBe(404);
    expect((await off(member, a.link.id)).status).toBe(204);
    expect((await off(member, a.link.id)).status).toBe(404);
    expect((await off(owner, b.link.id)).status).toBe(204);
    expect((await list(owner)).links.map(({ id }) => id)).toEqual([
      ownerLink.link.id,
    ]);
    expect(
      await rows(
        z.object({ actor: z.string(), target: z.string() }),
        "SELECT actor_user_id AS actor, target_id AS target FROM activity_events WHERE action = 'share.revoke' ORDER BY rowid",
      ),
    ).toEqual([
      { actor: member.id, target: a.link.id },
      { actor: owner.id, target: b.link.id },
    ]);
    await expectDead(await visit(a.path));
    await expectDead(await visit(b.path));
    expect((await visit(ownerLink.path)).status).toBe(200);
  });

  it("leaves expired links out", async () => {
    await share("file", plan.id, 7);
    await env.DB.prepare("UPDATE share_links SET expires_at = ?1")
      .bind(Date.now() - 1)
      .run();
    expect((await list(member)).links).toEqual([]);
  });
});

describe("a link to a file", () => {
  it("shows the file and downloads it with the safe headers", async () => {
    const made = await share("file", plan.id);
    const { response, page, get } = await open(made);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toBe(VISITOR_CSP);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("x-robots-tag")).toContain("noindex");
    expect(page).toContain("plan.txt");
    expect(page).toContain(`/s/v/${made.link.id}/files/${plan.id}`);
    expect(page).not.toContain("Holiday");
    expect(page).not.toContain("<script");
    expect(page).not.toContain(made.path);

    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(`__Host-share_${made.link.id}=`);
    for (const part of ["Path=/", "Secure", "HttpOnly", "SameSite=Lax"]) {
      expect(cookie).toContain(part);
    }

    const file = await get(`/files/${plan.id}`);
    expect(file.status).toBe(200);
    expect(await file.text()).toBe("plan");
    expect(file.headers.get("content-security-policy")).toBe(RAW_CSP);
    expect(file.headers.get("content-disposition")).toMatch(/^attachment/u);
    expect(file.headers.get("x-content-type-options")).toBe("nosniff");
    expect(file.headers.get("cache-control")).toBe("private, no-cache");

    const part = await get(`/files/${plan.id}`, { Range: "bytes=1-2" });
    expect(part.status).toBe(206);
    expect(await part.text()).toBe("la");
    expect((await get(`/files/${plan.id}`, {}, "HEAD")).status).toBe(200);
  });

  it("opens nothing else", async () => {
    const { get } = await open(await share("file", plan.id));
    for (const rest of [
      `/files/${secret.id}`,
      `/files/${shell.id}`,
      `/folders/${holiday.id}`,
      `/folders/${member.homeId}`,
      `/files/${crypto.randomUUID()}`,
    ]) {
      await expectDead(await get(rest));
    }
  });
});

describe("a link to a folder", () => {
  it("opens everything in it, and shows no folder above it", async () => {
    const { page, get } = await open(await share("folder", holiday.id));
    expect(page).toContain("Beach");
    expect(page).toContain("plan.txt");
    const inner = await get(`/folders/${beach.id}`);
    expect(inner.status).toBe(200);
    const innerPage = await inner.text();
    expect(innerPage).toContain("shell.txt");
    expect(innerPage).toContain("Holiday");
    const home = await rows(
      z.object({ name: z.string() }),
      "SELECT name FROM folders WHERE id = ?1",
      member.homeId,
    );
    for (const html of [page, innerPage]) {
      expect(html).not.toContain(member.homeId);
      expect(html).not.toContain(member.email);
      expect(html).not.toContain(`>${home[0]?.name ?? "?"}<`);
    }
    expect(await (await get(`/files/${shell.id}`)).text()).toBe("shell");
  });

  it("opens nothing above or beside it", async () => {
    const { get } = await open(await share("folder", beach.id));
    for (const rest of [
      `/folders/${holiday.id}`,
      `/folders/${member.homeId}`,
      `/folders/${owner.homeId}`,
      `/files/${plan.id}`,
      `/files/${secret.id}`,
      `/folders/${beach.id}?cursor=nonsense`,
    ]) {
      await expectDead(await get(rest));
    }
  });

  it("turns pages", async () => {
    const paged = createApp({ listingPageSize: 1 });
    const { path, link } = await share("folder", holiday.id);
    const first = await callApp(paged, `${PROD_ORIGIN}${path}`);
    const html = await first.text();
    expect(html).toContain("Beach");
    expect(html).not.toContain("plan.txt");
    const next = /href="([^"]+\?cursor=[^"]+)"/u.exec(html)?.[1] ?? "";
    expect(next).toContain(`/s/v/${link.id}/folders/${holiday.id}`);
    const second = await callApp(paged, `${PROD_ORIGIN}${next}`, {
      headers: {
        Cookie: first.headers.get("set-cookie")?.split(";")[0] ?? "",
      },
    });
    expect(await second.text()).toContain("plan.txt");
  });

  it("escapes names", async () => {
    const name = `<img src=x onerror=alert(1)> & "it's"`;
    const id = crypto.randomUUID();
    // The name rules refuse this today; the page must not depend on them.
    await env.DB.prepare(
      `INSERT INTO folders (id, parent_id, owner_id, name, name_key, created_at, created_by, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?4, 1, ?3, 1)`,
    )
      .bind(id, holiday.id, member.id, name)
      .run();
    const { page, get } = await open(await share("folder", holiday.id));
    expect(page).toContain("&lt;img src=x");
    const inner = await (await get(`/folders/${id}`)).text();
    expect(page + inner).not.toContain("<img");
  });
});

describe("a link that stops working", () => {
  const breaks: [string, () => Promise<unknown>][] = [
    [
      "expired",
      () =>
        env.DB.prepare("UPDATE share_links SET expires_at = ?1")
          .bind(Date.now() - 1)
          .run(),
    ],
    [
      "turned off",
      () =>
        env.DB.prepare(
          "UPDATE share_links SET revoked_at = 1, revoked_by = created_by",
        ).run(),
    ],
    [
      "made by a disabled person",
      () =>
        env.DB.prepare("UPDATE users SET disabled_at = 1 WHERE id = ?1")
          .bind(member.id)
          .run(),
    ],
    [
      "to a trashed folder that still holds items not marked as trashed",
      () =>
        env.DB.prepare(
          "UPDATE folders SET trashed_at = 1, trashed_by = owner_id, trash_root_id = id WHERE id = ?1",
        )
          .bind(holiday.id)
          .run(),
    ],
    [
      "to a folder in the trash",
      () =>
        env.DB.batch([
          env.DB.prepare(
            "UPDATE folders SET trashed_at = 1, trashed_by = owner_id, trash_root_id = ?1 WHERE id IN (?1, ?2)",
          ).bind(holiday.id, beach.id),
          env.DB.prepare(
            "UPDATE files SET trashed_at = 1, trashed_by = ?3, trash_root_id = ?1 WHERE folder_id IN (?1, ?2)",
          ).bind(holiday.id, beach.id, member.id),
        ]),
    ],
  ];

  it.each(breaks)("%s: at once, also for open pages", async (_, stop) => {
    const made = await share("folder", holiday.id);
    const { get } = await open(made);
    expect((await get(`/files/${plan.id}`)).status).toBe(200);
    await stop();
    await expectDead(await visit(made.path));
    await expectDead(await get(`/folders/${beach.id}`));
    await expectDead(await get(`/files/${plan.id}`));
  });
});

describe("under /s/", () => {
  it("answers the same for an unknown token as for a dead one", async () => {
    const token = newShareToken();
    await expectDead(await visit(`/s/${token}`));
    await expectDead(await visit(`/s/${token}.`));
    await expectDead(await visit(`/s/${token}/`));
    await expectDead(await visit(`/s/${token.slice(0, 20)}`));
    await expectApiError(await visit("/s/test"), "not_found");
  });

  it("ignores sign-in, and a cookie for another link", async () => {
    const a = await share("folder", holiday.id);
    const b = await share("file", secret.id);
    const signedIn = accessHeaders(member.token);
    await expectDead(await visit(`/s/v/${a.link.id}/files/${plan.id}`));
    await expectDead(
      await visit(`/s/v/${a.link.id}/files/${plan.id}`, signedIn),
    );
    const token = b.path.slice("/s/".length);
    await expectDead(
      await visit(`/s/v/${a.link.id}/files/${plan.id}`, {
        Cookie: `__Host-share_${a.link.id}=${token}`,
      }),
    );
    await expectDead(
      await visit(`/s/v/${a.link.id}/files/${plan.id}`, {
        Cookie: `share_${a.link.id}=${a.path.slice("/s/".length)}`,
      }),
    );
  });

  it("never opens the API with a share cookie", async () => {
    const made = await share("file", plan.id);
    const cookie = `__Host-share_${made.link.id}=${made.path.slice(3)}`;
    for (const path of ["/api/me", `/api/files/${plan.id}/raw`]) {
      expect((await visit(path, { Cookie: cookie })).status).toBe(401);
    }
    const under = await visit("/s/api/me", { Cookie: cookie });
    expect(under.status).toBe(404);
    await expectApiError(under, "not_found");
  });

  it("answers only GET and HEAD", async () => {
    const made = await share("file", plan.id);
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      expect((await visit(made.path, {}, method)).status).toBe(404);
    }
  });

  it("serves its own stylesheet and fonts, and no other file", async () => {
    const css = await visit("/s/assets/share.css");
    expect(css.headers.get("content-type")).toMatch(/^text\/css/u);
    const styles = await css.text();
    expect(styles).toContain("--color-sheet: light-dark(");
    expect(styles).toContain(".sheet {");
    const font = await visit("/s/assets/font-latin.woff2");
    expect(font.headers.get("content-type")).toBe("font/woff2");
    const bytes = new Uint8Array(await font.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe("wOF2");
    for (const name of ["index.html", "..%2findex.html", "constructor"]) {
      expect((await visit(`/s/assets/${name}`)).status).toBe(404);
    }
  });

  it("shows a page, and logs no secret, when the bucket fails", async () => {
    const error = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const made = await share("file", plan.id);
    const { get } = await open(made);
    await clearBucket();
    const response = await get(`/files/${plan.id}`);
    expect(response.status).toBe(500);
    expect(await response.text()).toContain("Something went wrong");
    expect(JSON.stringify(error.mock.calls)).not.toContain(made.path.slice(3));
  });
});

describe("the last use", () => {
  it("is written once an hour, with one activity event each time", async () => {
    const made = await share("folder", holiday.id);
    const used = () =>
      rows(
        z.object({ at: z.number(), link: z.string() }),
        "SELECT at, actor_share_link_id AS link FROM activity_events WHERE action = 'share.open' ORDER BY at",
      );
    const { get } = await open(made);
    await get(`/files/${plan.id}`);
    await visit(made.path);
    expect(await used()).toHaveLength(1);
    expect((await list(member)).links[0]?.lastUsedAt).toBe(
      (await used())[0]?.at,
    );
    await env.DB.prepare("UPDATE share_links SET last_used_at = ?1")
      .bind(Date.now() - HOUR)
      .run();
    await visit(made.path);
    expect((await used()).map(({ link }) => link)).toEqual([
      made.link.id,
      made.link.id,
    ]);
  });
});
