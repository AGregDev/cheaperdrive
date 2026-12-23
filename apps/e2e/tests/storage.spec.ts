import { expect, type Page, test } from "@playwright/test";
import { expectNoAxeViolations } from "./axe";

const R2 = {
  active: { backend: "r2" },
  canStoreKeys: true,
  move: null,
  oldCopies: null,
};
const MOVING = {
  active: {
    backend: "s3",
    preset: "b2",
    endpoint: "https://s3.us-west-004.backblazeb2.com",
    bucket: "family-files",
    region: "us-west-004",
    accessKeyHint: "1234",
    updatedAt: 1_790_000_000_000,
  },
  canStoreKeys: true,
  move: { filesLeft: 1204, bytesLeft: 12_000_000_000, filesFailing: 0 },
  oldCopies: { files: 310, deleteAfter: null },
};

/** Stands in for the settings API: no test may reach a real bucket. */
async function fakeStorage(page: Page): Promise<unknown[]> {
  const sent: unknown[] = [];
  await page.route("**/api/settings/storage", async (route) => {
    if (route.request().method() === "PUT") {
      const body: unknown = route.request().postDataJSON();
      sent.push(body);
      await route.fulfill({ json: MOVING });
    } else {
      await route.fulfill({ json: R2 });
    }
  });
  return sent;
}

test("the owner reaches the storage settings from the account menu", async ({
  page,
}) => {
  // The real Worker answers here.
  await page.goto("/");
  await page.getByRole("button", { name: /^Account menu for / }).click();
  await page.getByRole("menuitem", { name: "Storage" }).click();
  const heading = page.getByRole("heading", { level: 1, name: "Storage" });
  await expect(heading).toBeFocused();
  await expect(page).toHaveTitle("Storage - cheaperdrive");
  await expect(
    page.getByText("Cloudflare R2, in the bucket that was set up"),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Save" })).toBeDisabled();
  await expectNoAxeViolations(page);
});

test("switching to a bucket by keyboard asks first and then shows the move", async ({
  page,
}) => {
  const sent = await fakeStorage(page);
  await page.goto("/settings/storage");
  await page.getByRole("radio", { name: "Cloudflare R2" }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("radio", { name: "Backblaze B2" })).toBeChecked();

  // A missing value is named on its field, which takes focus.
  await page.getByRole("button", { name: "Save" }).press("Enter");
  const endpoint = page.getByRole("textbox", { name: "Endpoint" });
  await expect(endpoint).toBeFocused();
  await expectNoAxeViolations(page);

  await endpoint.fill("s3.us-west-004.backblazeb2.com");
  await page.getByRole("textbox", { name: "Bucket name" }).fill("family-files");
  await page.getByRole("textbox", { name: "keyID" }).fill("test-only-1234");
  const secret = page.getByLabel("applicationKey");
  await expect(secret).toHaveAttribute("type", "password");
  await secret.fill("test-only-secret");
  await secret.press("Enter");

  const dialog = page.getByRole("alertdialog", { name: "Move all files?" });
  await expect(dialog).toBeVisible();
  await expectNoAxeViolations(page);
  expect(sent).toEqual([]);
  await dialog.getByRole("button", { name: "Move files" }).click();
  await expect(page.getByText(/^Moving 1,204 files \(12 GB\)/u)).toBeVisible();
  await expect(secret).toHaveValue("");
  expect(sent).toHaveLength(1);
  await expectNoAxeViolations(page);
});

for (const width of [320, 1280]) {
  test(`the storage page fits ${String(width)} px in both themes`, async ({
    page,
  }) => {
    await fakeStorage(page);
    await page.setViewportSize({ width, height: 900 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto("/settings/storage");
      await page
        .getByRole("radio", { name: "Another S3-compatible service" })
        .check({ force: true });
      await expect(page.getByRole("textbox", { name: "Region" })).toBeVisible();
      const overflow: unknown = await page.evaluate(
        "document.documentElement.scrollWidth - document.documentElement.clientWidth",
      );
      expect(overflow).toBe(0);
      await expectNoAxeViolations(page);
    }
  });
}
