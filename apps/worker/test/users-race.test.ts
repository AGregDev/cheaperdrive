/**
 * The retry branches of createUser, made deterministic: a wrapper around the
 * real local D1 runs a hook just before each creation batch, which lets a
 * test insert the conflicting row a concurrent request would have written.
 */
import { ErrorBody } from "@cheaperdrive/api";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createApp } from "../src/app";
import { createUser, MAX_CREATE_ATTEMPTS, type UserDb } from "../src/users";
import { callApp, resetUsers, rows } from "./helpers";

class HookedDb implements UserDb {
  attempts = 0;

  constructor(
    private readonly beforeBatch: (attempt: number) => Promise<void>,
  ) {}

  prepare(query: string): D1PreparedStatement {
    return env.DB.prepare(query);
  }

  async batch<T = unknown>(
    statements: D1PreparedStatement[],
  ): Promise<D1Result<T>[]> {
    this.attempts += 1;
    await this.beforeBatch(this.attempts);
    return env.DB.batch<T>(statements);
  }
}

function d1Error(message: string): Error {
  return new Error(`D1_ERROR: ${message}: SQLITE_CONSTRAINT`, {
    cause: new Error(message),
  });
}

beforeEach(resetUsers);

describe("createUser retries", () => {
  it("takes the next suffix when another user takes the name first", async () => {
    const db = new HookedDb(async (attempt) => {
      if (attempt === 1) {
        await createUser(env.DB, "alex@first.example");
      }
    });
    const user = await createUser(db, "alex@second.example");
    expect(user.homeFolder.name).toBe("alex 2");
    expect(user.role).toBe("member");
    expect(db.attempts).toBe(2);
  });

  it("returns the existing user when the same email was created first", async () => {
    let winner: string | undefined;
    const db = new HookedDb(async (attempt) => {
      if (attempt === 1) {
        winner = (await createUser(env.DB, "same@example.com")).id;
      }
    });
    const user = await createUser(db, "same@example.com");
    expect(user.id).toBe(winner);
    expect(db.attempts).toBe(1);
    const users = await rows(
      z.object({ id: z.string() }),
      "SELECT id FROM users",
    );
    expect(users).toHaveLength(1);
  });

  it("retries as a member if the one-owner index fires", async () => {
    const db = new HookedDb((attempt) =>
      attempt === 1
        ? Promise.reject(d1Error("UNIQUE constraint failed: users.role"))
        : Promise.resolve(),
    );
    const user = await createUser(db, "late@example.com");
    expect(user.role).toBe("member");
    expect(db.attempts).toBe(2);
  });

  it("rethrows other errors without retrying", async () => {
    const db = new HookedDb(() =>
      Promise.reject(new Error("D1_ERROR: something else")),
    );
    await expect(createUser(db, "x@example.com")).rejects.toThrow(
      "something else",
    );
    expect(db.attempts).toBe(1);
  });

  it("gives up after bounded retries", async () => {
    const db = new HookedDb(() =>
      Promise.reject(
        d1Error("UNIQUE constraint failed: index 'folders_live_name'"),
      ),
    );
    await expect(createUser(db, "x@example.com")).rejects.toThrow(
      "could not create",
    );
    expect(db.attempts).toBe(MAX_CREATE_ATTEMPTS);
  });

  it("answers 500 internal when the data is inconsistent", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    // A user without a home folder cannot be created by the Worker.
    await env.DB.prepare(
      "INSERT INTO users (id, email, role, created_at) VALUES ('u1', 'y@example.com', 'member', 0)",
    ).run();
    const response = await callApp(
      createApp(),
      "http://localhost:8787/api/me",
      {},
      { set: { DEV_ACCESS_EMAIL: "y@example.com" } },
    );
    expect(response.status).toBe(500);
    expect(ErrorBody.parse(await response.json()).error).toEqual({
      code: "internal",
      message: "Something went wrong. Try again later.",
    });
    vi.restoreAllMocks();
  });
});
