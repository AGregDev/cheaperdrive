/**
 * Routing, the identity middleware, fail-closed settings, the dev identity,
 * `/s/*` isolation, CSRF and error handling.
 */
import { ErrorBody, Me, type ErrorCode } from "@cheaperdrive/api";
import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { PLACEHOLDER_AUD, PLACEHOLDER_TEAM_DOMAIN } from "../src/settings";
import {
  accessHeaders,
  callApp,
  PROD_ORIGIN,
  resetUsers,
  signAccessToken,
  userToken,
} from "./helpers";

const LOCAL = "http://localhost:8787";

async function expectError(
  response: Response,
  status: number,
  code: ErrorCode,
): Promise<void> {
  expect(response.status).toBe(status);
  expect(response.headers.get("content-type")).toMatch(/^application\/json/u);
  expect(ErrorBody.parse(await response.json()).error.code).toBe(code);
}

beforeEach(resetUsers);
afterEach(() => {
  vi.restoreAllMocks();
});

describe("Access check on /api/*", () => {
  it("answers 401 without a token", async () => {
    await expectError(
      await exports.default.fetch(`${PROD_ORIGIN}/api/me`),
      401,
      "unauthenticated",
    );
  });

  it("answers 401 for a token that fails validation, and never logs it", async () => {
    const warn = vi.spyOn(console, "warn");
    const token = await signAccessToken(
      { email: "a@example.com" },
      { audience: "c".repeat(64) },
    );
    await expectError(
      await exports.default.fetch(`${PROD_ORIGIN}/api/me`, {
        headers: accessHeaders(token),
      }),
      401,
      "unauthenticated",
    );
    const logged = warn.mock.calls.flat().map(String).join("\n");
    expect(logged).toContain("ERR_JWT_CLAIM_VALIDATION_FAILED:aud");
    expect(logged).not.toContain(token);
    expect(logged).not.toContain(token.split(".")[2]);
  });

  it("reads the token only from Cf-Access-Jwt-Assertion", async () => {
    const token = await userToken("a@example.com");
    await expectError(
      await exports.default.fetch(`${PROD_ORIGIN}/api/me`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Cookie: `CF_Authorization=${token}`,
        },
      }),
      401,
      "unauthenticated",
    );
  });

  it("answers 403 forbidden for a service token", async () => {
    const token = await signAccessToken({ common_name: "abc.access", sub: "" });
    await expectError(
      await exports.default.fetch(`${PROD_ORIGIN}/api/me`, {
        headers: accessHeaders(token),
      }),
      403,
      "forbidden",
    );
  });

  it("answers 401 before revealing whether an /api route exists", async () => {
    await expectError(
      await exports.default.fetch(`${PROD_ORIGIN}/api/nope`),
      401,
      "unauthenticated",
    );
  });

  it("answers 404 not_found JSON for an unknown /api route when signed in", async () => {
    await expectError(
      await exports.default.fetch(`${PROD_ORIGIN}/api/nope`, {
        headers: accessHeaders(await userToken("a@example.com")),
      }),
      404,
      "not_found",
    );
  });

  it("keeps /api/health public", async () => {
    const response = await exports.default.fetch(`${PROD_ORIGIN}/api/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });
});

describe("Access settings", () => {
  it.each([
    ["missing", { omit: ["ACCESS_TEAM_DOMAIN", "ACCESS_AUD"] }],
    ["missing AUD", { omit: ["ACCESS_AUD"] }],
    [
      "placeholders",
      {
        set: {
          ACCESS_TEAM_DOMAIN: PLACEHOLDER_TEAM_DOMAIN,
          ACCESS_AUD: PLACEHOLDER_AUD,
        },
      },
    ],
    ["empty", { set: { ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: "" } }],
  ] satisfies [string, Parameters<typeof callApp>[3]][])(
    "fail closed when %s: 503 on /api/me, /api/health still 200",
    async (_name, changes) => {
      const app = createApp();
      const token = await userToken("a@example.com");
      await expectError(
        await callApp(
          app,
          `${PROD_ORIGIN}/api/me`,
          { headers: accessHeaders(token) },
          changes,
        ),
        503,
        "access_not_configured",
      );
      const health = await callApp(
        app,
        `${PROD_ORIGIN}/api/health`,
        {},
        changes,
      );
      expect(health.status).toBe(200);
    },
  );
});

describe("dev identity", () => {
  const dev = { set: { DEV_ACCESS_EMAIL: "Dev@Example.com" } };

  it.each([LOCAL, "http://127.0.0.1:8787", "http://[::1]:8787"])(
    "signs in DEV_ACCESS_EMAIL on %s, without Access settings",
    async (origin) => {
      const response = await callApp(
        createApp(),
        `${origin}/api/me`,
        {},
        { ...dev, omit: ["ACCESS_TEAM_DOMAIN", "ACCESS_AUD"] },
      );
      expect(response.status).toBe(200);
      const body = Me.parse(await response.json());
      expect(body.user.email).toBe("dev@example.com");
    },
  );

  it("is ignored on any other host", async () => {
    await expectError(
      await callApp(createApp(), `${PROD_ORIGIN}/api/me`, {}, dev),
      401,
      "unauthenticated",
    );
    await expectError(
      await callApp(
        createApp(),
        "http://localhost.example.com/api/me",
        {},
        { ...dev, omit: ["ACCESS_AUD"] },
      ),
      503,
      "access_not_configured",
    );
  });
});

describe("/s/* isolation (ADR 0017)", () => {
  it.each(["/s/x", "/s/api/me", "/s/", "/s"])(
    "answers 404 not_found on %s without an Access check",
    async (path) => {
      await expectError(
        await exports.default.fetch(`${PROD_ORIGIN}${path}`),
        404,
        "not_found",
      );
    },
  );

  it("never mounts the API, even with a valid token", async () => {
    await expectError(
      await exports.default.fetch(`${PROD_ORIGIN}/s/api/me`, {
        headers: accessHeaders(await userToken("a@example.com")),
      }),
      404,
      "not_found",
    );
  });
});

describe("CSRF on unsafe /api/* requests", () => {
  function testApp() {
    const app = createApp();
    app.post("/api/test-echo", (c) => c.json({ ok: true }));
    app.delete("/api/test-echo", (c) => c.json({ ok: true }));
    return app;
  }
  const dev = { set: { DEV_ACCESS_EMAIL: "dev@example.com" } };

  it("lets a same-origin POST through", async () => {
    const response = await callApp(
      testApp(),
      `${LOCAL}/api/test-echo`,
      {
        method: "POST",
        headers: { Origin: LOCAL, "content-type": "application/json" },
        body: "{}",
      },
      dev,
    );
    expect(response.status).toBe(200);
  });

  it.each([
    ["a cross-origin POST", "POST", { Origin: "https://evil.example" }],
    ["a POST without Origin", "POST", {}],
    ["a POST with Origin null", "POST", { Origin: "null" }],
    ["a cross-port POST", "POST", { Origin: "http://localhost:5173" }],
    ["a cross-origin DELETE", "DELETE", { Origin: "https://evil.example" }],
  ])("rejects %s with 403 csrf_rejected", async (_name, method, headers) => {
    await expectError(
      await callApp(
        testApp(),
        `${LOCAL}/api/test-echo`,
        {
          method,
          headers: { ...headers, "content-type": "application/json" },
          body: "{}",
        },
        dev,
      ),
      403,
      "csrf_rejected",
    );
  });

  it("does not check GET requests", async () => {
    const response = await callApp(createApp(), `${LOCAL}/api/me`, {}, dev);
    expect(response.status).toBe(200);
  });
});

describe("response headers on /api/*", () => {
  function expectNoStore(response: Response): void {
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  }

  it("marks the signed-in user, errors and unknown routes no-store and nosniff", async () => {
    const dev = { set: { DEV_ACCESS_EMAIL: "dev@example.com" } };
    expectNoStore(await callApp(createApp(), `${LOCAL}/api/me`, {}, dev));
    expectNoStore(await exports.default.fetch(`${PROD_ORIGIN}/api/me`));
    expectNoStore(await callApp(createApp(), `${LOCAL}/api/nope`, {}, dev));
    expectNoStore(await exports.default.fetch(`${PROD_ORIGIN}/api/health`));
  });

  it("also marks a 500 no-store", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const app = createApp();
    app.get("/api/test-throw", () => {
      throw new Error("boom");
    });
    expectNoStore(
      await callApp(
        app,
        `${LOCAL}/api/test-throw`,
        {},
        { set: { DEV_ACCESS_EMAIL: "dev@example.com" } },
      ),
    );
  });
});

describe("errors", () => {
  it("answers 500 internal for an unexpected error and logs no details to the client", async () => {
    const error = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const app = createApp();
    app.get("/api/test-throw", () => {
      throw new Error("boom with details");
    });
    const response = await callApp(
      app,
      `${LOCAL}/api/test-throw`,
      {},
      { set: { DEV_ACCESS_EMAIL: "dev@example.com" } },
    );
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).not.toContain("boom");
    expect(ErrorBody.parse(JSON.parse(text)).error.code).toBe("internal");
    expect(error).toHaveBeenCalledWith(
      "unhandled error: Error: boom with details",
    );
  });
});
