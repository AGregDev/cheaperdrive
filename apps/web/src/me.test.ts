import type { Me } from "@cheaperdrive/api";
import { describe, expect, it } from "vitest";
import { type FetchLike, loadMe, ME_URL } from "./me";

const me: Me = {
  user: {
    id: "01938a6e-7a00-7000-8000-000000000001",
    email: "alice@example.com",
    displayName: "Alice",
    role: "owner",
  },
  homeFolder: { id: "01938a6e-7a00-7000-8000-000000000002", name: "alice" },
};

/** A fake fetch that answers every request with `body` and `status`. */
function respondWith(status: number, body: unknown): FetchLike {
  return () =>
    Promise.resolve(
      new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
    );
}

/** An error body as the Worker sends it. */
function errorBody(code: string): unknown {
  return { error: { code, message: "A message for people." } };
}

describe("loadMe", () => {
  it("requests /api/me with same-origin credentials and the given signal", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const controller = new AbortController();
    const fake: FetchLike = (url, init) => {
      calls.push({ url, init });
      return respondWith(200, me)(url, init);
    };

    await loadMe(fake, controller.signal);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(ME_URL);
    expect(calls[0]?.init.credentials).toBe("same-origin");
    expect(calls[0]?.init.signal).toBe(controller.signal);
  });

  it("returns signed-in with the parsed user on 200", async () => {
    expect(await loadMe(respondWith(200, me))).toEqual({
      kind: "signed-in",
      me,
    });
  });

  it("returns unauthenticated on 401 unauthenticated", async () => {
    expect(
      await loadMe(respondWith(401, errorBody("unauthenticated"))),
    ).toEqual({ kind: "unauthenticated" });
  });

  it("returns disabled on 403 account_disabled", async () => {
    expect(
      await loadMe(respondWith(403, errorBody("account_disabled"))),
    ).toEqual({ kind: "disabled" });
  });

  it("returns forbidden on 403 forbidden", async () => {
    expect(await loadMe(respondWith(403, errorBody("forbidden")))).toEqual({
      kind: "forbidden",
    });
  });

  it("returns not-configured on 503 access_not_configured", async () => {
    expect(
      await loadMe(respondWith(503, errorBody("access_not_configured"))),
    ).toEqual({ kind: "not-configured" });
  });

  it("returns a network error when fetch rejects", async () => {
    const offline: FetchLike = () =>
      Promise.reject(new TypeError("Failed to fetch"));
    expect(await loadMe(offline)).toEqual({ kind: "error", reason: "network" });
  });

  it.each([500, 404, 302, 418])(
    "returns an unexpected-status error on %i",
    async (status) => {
      expect(await loadMe(respondWith(status, errorBody("internal")))).toEqual({
        kind: "error",
        reason: "unexpected-status",
      });
    },
  );

  it.each([
    [401, "forbidden"],
    [403, "csrf_rejected"],
    [503, "internal"],
  ])(
    "returns an unexpected-status error on %i with code %s",
    async (status, code) => {
      expect(await loadMe(respondWith(status, errorBody(code)))).toEqual({
        kind: "error",
        reason: "unexpected-status",
      });
    },
  );

  it("returns an invalid-body error when a 200 body does not match Me", async () => {
    expect(
      await loadMe(respondWith(200, { user: { email: "not-an-email" } })),
    ).toEqual({ kind: "error", reason: "invalid-body" });
  });

  it("returns an invalid-body error when a 200 body is not JSON", async () => {
    expect(await loadMe(respondWith(200, "<!doctype html>"))).toEqual({
      kind: "error",
      reason: "invalid-body",
    });
  });

  it.each([401, 403, 503])(
    "returns an invalid-body error when a %i body is not an ErrorBody",
    async (status) => {
      expect(await loadMe(respondWith(status, "Forbidden"))).toEqual({
        kind: "error",
        reason: "invalid-body",
      });
    },
  );
});
