import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { z } from "zod";

const Health = z.object({ status: z.literal("ok") });

/** WCAG 2.2 level A and AA rules, as tagged by axe-core. */
const wcag22aa = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

test("the app shell loads at /", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("cheaperdrive");
  await expect(
    page.getByRole("heading", { level: 1, name: "cheaperdrive" }),
  ).toBeVisible();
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
  const results = await new AxeBuilder({ page }).withTags(wcag22aa).analyze();
  expect(results.violations).toEqual([]);
});
