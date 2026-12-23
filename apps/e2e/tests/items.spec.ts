import { expect, type Page, test } from "@playwright/test";
import { z } from "zod";
import { expectNoAxeViolations } from "./axe";
import { watchCspViolations } from "./csp";

const Me = z.object({
  homeFolder: z.object({ id: z.string(), name: z.string() }),
});
const Created = z.object({ id: z.string() });

let cspViolations: string[] = [];
test.beforeEach(async ({ page }) => {
  cspViolations = await watchCspViolations(page);
});
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  expect(cspViolations).toEqual([]);
});

/** Creates a folder through the API and returns its id. */
async function createFolder(
  page: Page,
  parentId: string,
  name: string,
): Promise<string> {
  const response = await page.request.post("/api/folders", {
    data: { parentId, name },
    headers: { Origin: test.info().project.use.baseURL ?? "" },
  });
  expect(response.status()).toBe(201);
  return Created.parse(await response.json()).id;
}

/** Opens a new folder in the home folder with these folders and files in it. */
async function openFolderWith(
  page: Page,
  name: string,
  folders: readonly string[],
  files: readonly string[] = [],
): Promise<string> {
  const me = Me.parse(await (await page.request.get("/api/me")).json());
  const id = await createFolder(page, me.homeFolder.id, name);
  for (const folder of folders) await createFolder(page, id, folder);
  await page.goto(`/folders/${id}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  if (files.length > 0) {
    const chooser = page.waitForEvent("filechooser");
    await page
      .getByRole("group", { name: "Folder actions" })
      .getByRole("button", { name: "Upload files" })
      .click();
    await (
      await chooser
    ).setFiles(
      files.map((file) => ({
        name: file,
        mimeType: "text/plain",
        buffer: Buffer.from(file),
      })),
    );
    for (const file of files) {
      await expect(
        page.getByRole("button", { name: `Actions for ${file}` }),
      ).toBeVisible();
    }
    // Without the upload list, which has tests of its own.
    await page.reload();
  }
  await expect(page.getByRole("rowheader")).toHaveCount(
    folders.length + files.length,
  );
  return id;
}

/** The "…" button of a row. */
function actions(page: Page, name: string) {
  return page.getByRole("button", { name: `Actions for ${name}`, exact: true });
}

/** Chooses from a row's menu by keyboard. */
async function choose(page: Page, name: string, action: string): Promise<void> {
  await actions(page, name).press("Enter");
  const item = page.getByRole("menuitem", { name: action, exact: true });
  await expect(item).toBeVisible();
  await item.press("Enter");
}

test("a file is renamed by keyboard, and a taken name is refused", async ({
  page,
}) => {
  await openFolderWith(page, "Renaming", ["Beach"], ["notes.txt", "plan.txt"]);
  await choose(page, "notes.txt", "Rename");
  const dialog = page.getByRole("dialog", { name: "Rename notes.txt" });
  const field = dialog.getByRole("textbox", { name: "New name" });
  await expect(field).toBeFocused();
  await expectNoAxeViolations(page);
  await page.keyboard.type("plan");
  await expect(field).toHaveValue("plan.txt");
  await page.keyboard.press("Enter");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toBeFocused();
  await expectNoAxeViolations(page);
  await field.fill("letter.txt");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(actions(page, "letter.txt")).toBeFocused();

  await choose(page, "Beach", "Rename");
  await expect(field).toHaveCount(0);
  await expect(page.getByRole("dialog").getByRole("textbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(actions(page, "Beach")).toBeFocused();
});

test("ticked rows move into a folder, and a taken name can keep both", async ({
  page,
}) => {
  await openFolderWith(page, "Moving", ["Beach"], ["a.txt", "b.txt"]);
  // Put a file of the same name in the way.
  await page.getByRole("link", { name: "Beach", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Beach" }),
  ).toBeFocused();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload files" }).first().click();
  await (
    await chooser
  ).setFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("other") },
  ]);
  await expect(actions(page, "a.txt")).toBeVisible();
  await page.goBack();

  await page.getByRole("checkbox", { name: "Select a.txt" }).press("Space");
  await page.getByRole("checkbox", { name: "Select b.txt" }).press("Space");
  const bar = page.getByRole("group", { name: "Selected items" });
  await expect(bar).toContainText("2 selected");
  await expectNoAxeViolations(page);
  await bar.getByRole("button", { name: "Move", exact: true }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "Move 2 items" });
  await expect(
    dialog.getByRole("button", { name: "Move here" }),
  ).toBeDisabled();
  await dialog.getByRole("button", { name: "Beach" }).press("Enter");
  await expect(dialog.getByRole("heading", { name: "Beach" })).toBeFocused();
  await expectNoAxeViolations(page);
  await dialog.getByRole("button", { name: "Move here" }).press("Enter");
  await expect(
    dialog.getByText("Beach already has something named a.txt."),
  ).toBeFocused();
  await expectNoAxeViolations(page);
  await dialog.getByRole("button", { name: "Keep both" }).press("Enter");
  await expect(page.getByText("2 items moved to Beach.")).toBeVisible();
  await expect(bar).toHaveCount(0);
  await expect(page.getByRole("rowheader")).toHaveText(["Beach"]);
  await expect(
    page.getByRole("heading", { level: 1, name: "Moving" }),
  ).toBeFocused();
  await page.getByRole("link", { name: "Beach", exact: true }).click();
  await expect(page.getByRole("rowheader")).toHaveText([
    "a (2).txt",
    "a.txt",
    "b.txt",
  ]);
});

test("the trash gives things back until it is emptied", async ({ page }) => {
  await openFolderWith(page, "Trashing", ["Old", "Older"], ["bye.txt"]);
  await choose(page, "bye.txt", "Move to trash");
  await expect(page.getByText("bye.txt moved to the trash.")).toBeVisible();
  await expect(page.getByRole("rowheader")).toHaveText(["Old", "Older"]);
  await expect(
    page.getByRole("heading", { level: 1, name: "Trashing" }),
  ).toBeFocused();
  await expectNoAxeViolations(page);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("bye.txt restored.")).toBeVisible();
  await expect(page.getByRole("rowheader")).toHaveText([
    "Old",
    "Older",
    "bye.txt",
  ]);

  await page.getByRole("cell", { name: "Select Old", exact: true }).click();
  await page.getByRole("button", { name: "Select all" }).click();
  await page.getByRole("button", { name: "Move to trash" }).click();
  await expect(page.getByText("3 items moved to the trash.")).toBeVisible();
  await expect(page.getByText("This folder is empty")).toBeVisible();

  await page.getByRole("button", { name: /^Account menu for / }).click();
  await page.getByRole("menuitem", { name: "Trash" }).click();
  const heading = page.getByRole("heading", { level: 1, name: "Trash" });
  await expect(heading).toBeFocused();
  await expectNoAxeViolations(page);
  await page
    .getByRole("button", { name: "Restore Old", exact: true })
    .press("Enter");
  await expect(page.getByText("Old restored to Trashing.")).toBeVisible();
  await expect(heading).toBeFocused();
  await page
    .getByRole("button", { name: "Delete bye.txt for good" })
    .press("Enter");
  const confirm = page.getByRole("alertdialog", {
    name: "Delete bye.txt for good?",
  });
  await expectNoAxeViolations(page);
  await confirm.getByRole("button", { name: "Delete for good" }).press("Enter");
  await expect(page.getByText("bye.txt deleted.")).toBeVisible();
  await expect(heading).toBeFocused();
  await page.getByRole("button", { name: "Empty trash" }).press("Enter");
  await page
    .getByRole("alertdialog", { name: "Empty the trash?" })
    .getByRole("button", { name: "Empty trash" })
    .press("Enter");
  await expect(page.getByText(/^The trash is empty\./u)).toBeVisible();
  await expect(heading).toBeFocused();
});

test("menus, ticks, the picker and the trash fit 320 and 1280 px in both themes", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const long = `Grandma's 80th birthday & garden party ${"photo".repeat(8)}`;
  await openFolderWith(page, `Fit ${long}`, [long, "Scans"], ["note.txt"]);
  const url = page.url();
  const check = async (): Promise<void> => {
    expect(
      await page.evaluate(
        "document.documentElement.scrollWidth - document.documentElement.clientWidth",
      ),
    ).toBe(0);
    await expectNoAxeViolations(page);
  };
  const shots = process.env.SHOTS;
  const shoot = async (name: string): Promise<void> => {
    if (shots !== undefined) {
      await page.screenshot({ path: `${shots}/${name}.png` });
    }
  };
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const colorScheme of ["light", "dark"] as const) {
      const name = `${String(width)}-${colorScheme}`;
      await page.emulateMedia({ colorScheme });
      await page.goto(url);
      await page
        .getByRole("cell", { name: "Select Scans", exact: true })
        .click();
      await check();
      await shoot(`${name}-ticked`);
      await actions(page, "note.txt").click();
      await expect(page.getByRole("menu")).toBeVisible();
      await check();
      await shoot(`${name}-menu`);
      await page.keyboard.press("Escape");
      await page
        .getByRole("group", { name: "Selected items" })
        .getByRole("button", { name: "Move", exact: true })
        .click();
      await expect(
        page.getByRole("list", { name: /^Folders in / }),
      ).toBeVisible();
      await check();
      await shoot(`${name}-move`);
      await page.keyboard.press("Escape");
      await choose(page, long, "Move to trash");
      await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
      await shoot(`${name}-undo`);
      await page.goto("/trash");
      await expect(
        page.getByRole("button", { name: `Restore ${long}` }),
      ).toBeVisible();
      await check();
      await shoot(`${name}-trash`);
      await page.getByRole("button", { name: `Restore ${long}` }).click();
      await expect(page.getByText(/^The trash is empty\./u)).toBeVisible();
    }
  }
});
