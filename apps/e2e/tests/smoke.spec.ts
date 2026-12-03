import { expect, test } from "@playwright/test";
import { z } from "zod";
import { expectNoAxeViolations } from "./axe";

const Health = z.object({ status: z.literal("ok") });

test("the app shell loads at /", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/cheaperdrive/);
  await expect(page.getByRole("banner")).toContainText("cheaperdrive");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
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
