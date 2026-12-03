import { describe, expect, it } from "vitest";
import {
  devAccessEmail,
  parseAccessSettings,
  PLACEHOLDER_AUD,
  PLACEHOLDER_TEAM_DOMAIN,
} from "../src/settings";

const aud = "0123456789abcdef".repeat(4);

describe("parseAccessSettings", () => {
  it("accepts a team domain and AUD tag", () => {
    expect(
      parseAccessSettings({
        ACCESS_TEAM_DOMAIN: "https://family.cloudflareaccess.com",
        ACCESS_AUD: aud,
      }),
    ).toEqual({
      ok: true,
      settings: { teamDomain: "https://family.cloudflareaccess.com", aud },
    });
  });

  it("normalises case, whitespace and a trailing slash", () => {
    const result = parseAccessSettings({
      ACCESS_TEAM_DOMAIN: " https://Family.CloudflareAccess.com/ ",
      ACCESS_AUD: ` ${aud} `,
    });
    expect(result).toEqual({
      ok: true,
      settings: { teamDomain: "https://family.cloudflareaccess.com", aud },
    });
  });

  it.each([
    ["missing", {}, ["ACCESS_TEAM_DOMAIN", "ACCESS_AUD"]],
    [
      "placeholders",
      {
        ACCESS_TEAM_DOMAIN: PLACEHOLDER_TEAM_DOMAIN,
        ACCESS_AUD: PLACEHOLDER_AUD,
      },
      ["ACCESS_TEAM_DOMAIN", "ACCESS_AUD"],
    ],
    [
      "http",
      {
        ACCESS_TEAM_DOMAIN: "http://family.cloudflareaccess.com",
        ACCESS_AUD: aud,
      },
      ["ACCESS_TEAM_DOMAIN"],
    ],
    [
      "another domain",
      { ACCESS_TEAM_DOMAIN: "https://family.example.com", ACCESS_AUD: aud },
      ["ACCESS_TEAM_DOMAIN"],
    ],
    [
      "a path",
      {
        ACCESS_TEAM_DOMAIN: "https://family.cloudflareaccess.com/cdn-cgi",
        ACCESS_AUD: aud,
      },
      ["ACCESS_TEAM_DOMAIN"],
    ],
    [
      "upper-case AUD",
      {
        ACCESS_TEAM_DOMAIN: "https://family.cloudflareaccess.com",
        ACCESS_AUD: aud.toUpperCase(),
      },
      ["ACCESS_AUD"],
    ],
    [
      "short AUD",
      {
        ACCESS_TEAM_DOMAIN: "https://family.cloudflareaccess.com",
        ACCESS_AUD: aud.slice(1),
      },
      ["ACCESS_AUD"],
    ],
  ])("rejects %s and names only the variables", (_name, env, invalid) => {
    expect(parseAccessSettings(env)).toEqual({ ok: false, invalid });
  });
});

describe("devAccessEmail", () => {
  const env = { DEV_ACCESS_EMAIL: " Dev@Example.com " };

  it.each([
    "http://localhost:8787/api/me",
    "http://127.0.0.1:8787/api/me",
    "http://[::1]:8787/api/me",
  ])("applies on %s", (url) => {
    expect(devAccessEmail(env, url)).toBe("dev@example.com");
  });

  it.each([
    "https://cheaperdrive.example.workers.dev/api/me",
    "http://localhost.example.com/api/me",
    "http://127.0.0.2/api/me",
  ])("is ignored on %s", (url) => {
    expect(devAccessEmail(env, url)).toBeUndefined();
  });

  it("is ignored when unset, empty or not an email", () => {
    const url = "http://localhost:8787/api/me";
    expect(devAccessEmail({}, url)).toBeUndefined();
    expect(devAccessEmail({ DEV_ACCESS_EMAIL: "" }, url)).toBeUndefined();
    expect(
      devAccessEmail({ DEV_ACCESS_EMAIL: "not-an-email" }, url),
    ).toBeUndefined();
    expect(
      devAccessEmail({ DEV_ACCESS_EMAIL: "\u212Aate@example.com" }, url),
    ).toBeUndefined();
  });
});
