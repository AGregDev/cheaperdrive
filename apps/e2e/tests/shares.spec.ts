import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { z } from "zod";
import { expectNoAxeViolations } from "./axe";

const Me = z.object({ homeFolder: z.object({ id: z.string() }) });
const Created = z.object({ id: z.string() });

const LONG_NAME = `Grandma's 80th birthday & garden party ${"photo".repeat(12)}`;

async function newFolder(page: Page, parentId: string, name: string) {
  const response = await page.request.post("/api/folders", {
    data: { parentId, name },
    headers: { Origin: test.info().project.use.baseURL ?? "" },
  });
  expect(response.status()).toBe(201);
  return Created.parse(await response.json()).id;
}

/** Makes a folder with a subfolder and one file in it, through the app. */
async function folderToShare(page: Page, name: string): Promise<void> {
  const me = Me.parse(await (await page.request.get("/api/me")).json());
  const id = await newFolder(page, me.homeFolder.id, name);
  const inner = await newFolder(page, id, "Beach");
  await page.goto(`/folders/${inner}`);
  const chooser = page.waitForEvent("filechooser");
  await page
    .getByRole("group", { name: "Folder actions" })
    .getByRole("button", { name: "Upload files" })
    .click();
  await (
    await chooser
  ).setFiles([
    { name: "shell.txt", mimeType: "text/plain", buffer: Buffer.from("shell") },
  ]);
  await expect(
    page.getByRole("rowheader").filter({ hasText: "shell.txt" }),
  ).toBeVisible();
  await page.goto(`/folders/${me.homeFolder.id}`);
}

/** Shares by keyboard and returns the link. */
async function shareByKeyboard(page: Page, name: string): Promise<string> {
  const button = page.getByRole("button", { name: `Actions for ${name}` });
  await button.press("Enter");
  await page.getByRole("menuitem", { name: "Share" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: `Share ${name}` });
  await expect(dialog.getByRole("radio", { name: "30 days" })).toBeChecked();
  await expectNoAxeViolations(page);
  await dialog.getByRole("button", { name: "Create link" }).press("Enter");
  const field = dialog.getByRole("textbox", { name: "Link" });
  await expect(field).toBeFocused();
  await expectNoAxeViolations(page);
  const url = await field.inputValue();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(button).toBeFocused();
  return url;
}

test("a folder is shared, opened without sign-in, and turned off", async ({
  browser,
  page,
}) => {
  const name = "Shared holiday";
  await folderToShare(page, name);
  const url = await shareByKeyboard(page, name);

  // A browser of its own: no cookie and nothing from the app.
  const context = await browser.newContext();
  const visitor = await context.newPage();
  const problems: string[] = [];
  visitor.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  await visitor.goto(url);
  await expect(visitor.getByRole("heading", { level: 1, name })).toBeVisible();
  expect(problems).toEqual([]);
  // The styles and the font come from under /s/.
  const sheet = visitor.locator(".sheet");
  await expect(sheet).toHaveCSS("border-top-left-radius", "14px");
  expect(
    await visitor.evaluate(
      `document.fonts.ready.then(() => [...document.fonts].some((f) => f.status === "loaded"))`,
    ),
  ).toBe(true);
  await expectNoAxeViolations(visitor);

  await visitor.getByRole("link", { name: "Beach" }).click();
  await expect(
    visitor.getByRole("heading", { level: 1, name: "Beach" }),
  ).toBeVisible();
  expect(visitor.url()).not.toContain(new URL(url).pathname);
  await expectNoAxeViolations(visitor);
  const download = visitor.waitForEvent("download");
  await visitor.getByRole("link", { name: "Download shell.txt" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("shell.txt");
  expect((await readFile(await file.path())).toString()).toBe("shell");
  await visitor.getByRole("link", { name }).click();
  await expect(visitor.getByRole("heading", { level: 1, name })).toBeVisible();

  // Turn it off from the account menu's page.
  await page.getByRole("button", { name: /^Account menu for / }).click();
  await page.getByRole("menuitem", { name: "Shared links" }).click();
  const heading = page.getByRole("heading", { level: 1, name: "Shared links" });
  await expect(heading).toBeFocused();
  await expect(page.getByText(/Last opened around/u).first()).toBeVisible();
  await expectNoAxeViolations(page);
  await page
    .getByRole("button", { name: `Turn off the link to ${name}` })
    .press("Enter");
  const confirm = page.getByRole("alertdialog", {
    name: "Turn off this link?",
  });
  await expectNoAxeViolations(page);
  await confirm.getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByText(`The link to ${name} is off.`)).toBeVisible();
  await expect(heading).toBeFocused();

  await visitor.reload();
  const dead = visitor.getByRole("heading", {
    name: "This link does not work",
  });
  await expect(dead).toBeVisible();
  await expectNoAxeViolations(visitor);
  await visitor.goto(url);
  await expect(dead).toBeVisible();
  await context.close();
});

test("the share pages fit 320 and 1280 px in both themes", async ({ page }) => {
  const name = LONG_NAME;
  const me = Me.parse(await (await page.request.get("/api/me")).json());
  const outer = await newFolder(page, me.homeFolder.id, `Fit ${name}`);
  await newFolder(page, outer, name);
  const response = await page.request.post("/api/shares", {
    data: { target: { kind: "folder", id: outer }, expiresInDays: 30 },
    headers: { Origin: test.info().project.use.baseURL ?? "" },
  });
  const { path } = z.object({ path: z.string() }).parse(await response.json());
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto(path);
      const check = async () => {
        expect(
          await page.evaluate(
            "document.documentElement.scrollWidth - document.documentElement.clientWidth",
          ),
        ).toBe(0);
        await expectNoAxeViolations(page);
      };
      await check();
      await page.getByRole("link", { name }).click();
      await expect(page.getByText("This folder is empty.")).toBeVisible();
      await check();
    }
  }
});
