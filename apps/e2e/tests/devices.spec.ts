import { expect, type Page, test } from "@playwright/test";
import { z } from "zod";
import { expectNoAxeViolations } from "./axe";

const Connected = z.object({ key: z.string() });

/** Connects a PC the way the program does, and returns its key. */
async function connectPc(page: Page, name: string): Promise<string> {
  const response = await page.request.post("/api/devices", {
    data: { name },
    headers: { Origin: test.info().project.use.baseURL ?? "" },
  });
  expect(response.status()).toBe(201);
  return Connected.parse(await response.json()).key;
}

test("a PC is renamed and disconnected by keyboard", async ({ page }) => {
  const key = await connectPc(page, "Kitchen PC");
  const asPc = { headers: { "Cheaperdrive-Device": key } };
  expect((await page.request.get("/api/me", asPc)).status()).toBe(200);

  await page.goto("/");
  await page.getByRole("button", { name: /^Account menu for/u }).press("Enter");
  await page.getByRole("menuitem", { name: "PCs" }).press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: "PCs" }),
  ).toBeFocused();
  await expectNoAxeViolations(page);

  await page.getByRole("button", { name: "Rename Kitchen PC" }).press("Enter");
  const rename = page.getByRole("dialog", { name: "Rename Kitchen PC" });
  await expect(rename.getByRole("textbox")).toBeFocused();
  await expectNoAxeViolations(page);
  await page.keyboard.type("Den PC");
  await page.keyboard.press("Enter");
  await expect(rename).toBeHidden();

  await page.getByRole("button", { name: "Disconnect Den PC" }).press("Enter");
  const ask = page.getByRole("alertdialog", { name: "Disconnect Den PC?" });
  await expectNoAxeViolations(page);
  await ask.getByRole("button", { name: "Disconnect" }).press("Enter");
  await expect(page.getByText("Den PC is disconnected.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();

  const refused = await page.request.get("/api/me", asPc);
  expect(refused.status()).toBe(403);
  expect(await refused.text()).toContain("device_disconnected");
});

test("the PCs page fits a phone with a long name", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const name = "Grandmother's old laptop ".repeat(2).trim() + " upstairs";
  await connectPc(page, name);
  await page.goto("/settings/pcs");
  await expect(
    page.getByRole("paragraph").filter({ hasText: name }),
  ).toBeVisible();
  expect(
    await page.evaluate<number>("document.documentElement.scrollWidth"),
  ).toBeLessThanOrEqual(360);
  await expectNoAxeViolations(page);
  await page.screenshot({ path: test.info().outputPath("pcs-phone.png") });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.screenshot({ path: test.info().outputPath("pcs-desktop.png") });
});
