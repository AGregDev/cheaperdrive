import { expect, test } from "@playwright/test";
import { z } from "zod";
import { expectNoAxeViolations } from "./axe";
import { APP_CSP, watchCspViolations } from "./csp";

const Health = z.object({ status: z.literal("ok") });

test("the app shell loads at /", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/cheaperdrive/);
  await expect(page.getByRole("banner")).toContainText("cheaperdrive");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
});

test("the app shell sends the security headers", async ({ page, request }) => {
  // The shell itself, and the same shell as the fallback of a deep link.
  for (const path of ["/", "/folders/01938a6e-7a00-7000-8000-00000000dead"]) {
    const response = await request.get(path);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toMatch(/^text\/html\b/u);
    const headers = response.headers();
    expect(headers["content-security-policy"]).toBe(APP_CSP);
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBe("no-referrer");
    expect(headers["x-content-type-options"]).toBe("nosniff");
  }

  // The browser gets the same policy, and the app still loads under it.
  const violations = await watchCspViolations(page);
  const response = await page.goto("/");
  expect(await response?.headerValue("content-security-policy")).toBe(APP_CSP);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  expect(violations).toEqual([]);
});

test("/api/health returns status ok as JSON", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toMatch(/^application\/json\b/);
  expect(Health.parse(await response.json())).toEqual({ status: "ok" });
});

test("/ has no WCAG 2.2 AA violations", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("main")).toBeVisible();
  await expectNoAxeViolations(page);
});
