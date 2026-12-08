import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { z } from "zod";
import { E2E_HOME_FOLDER } from "../e2e-user";
// The wasm-bindgen module itself: apps/web/src/hash/blake3.ts imports the
// .wasm through Vite's `?url`, which Node cannot load, so the test calls
// `initSync` with the bytes directly (what `loadBlake3Sync` does).
import { blake3Hex, initSync } from "../../web/src/hash/generated/blake3.js";
import { expectNoAxeViolations } from "./axe";
import { watchCspViolations } from "./csp";

// Shapes from packages/api/src/index.ts (apps/e2e does not depend on it).
const Me = z.object({
  homeFolder: z.object({ id: z.string(), name: z.string() }),
});
const CreatedFolder = z.object({ id: z.string(), name: z.string() });
const FileEntry = z.object({
  id: z.string(),
  name: z.string(),
  size: z.number(),
  blake3: z.string(),
});

initSync({
  module: readFileSync(
    new URL("../../web/src/hash/generated/blake3_bg.wasm", import.meta.url),
  ),
});

// Every flow here (upload, hashing in the worker, download) must run under
// the app's Content-Security-Policy without a single violation.
let cspViolations: string[] = [];
test.beforeEach(async ({ page }) => {
  cspViolations = await watchCspViolations(page);
});
test.afterEach(async ({ page }) => {
  // The hash worker's script may still be in flight through the watcher's
  // route (csp.ts) as the test ends; stop the route without waiting for it.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  expect(cspViolations).toEqual([]);
});

/** The home folder's id, from `GET /api/me`. */
async function homeFolderId(page: Page): Promise<string> {
  const response = await page.request.get("/api/me");
  expect(response.status()).toBe(200);
  return Me.parse(await response.json()).homeFolder.id;
}

/** Creates a folder through the API and returns its id. */
async function createFolder(
  page: Page,
  parentId: string,
  name: string,
): Promise<string> {
  const baseURL = test.info().project.use.baseURL ?? "";
  const response = await page.request.post("/api/folders", {
    data: { parentId, name },
    headers: { Origin: baseURL },
  });
  expect(response.status()).toBe(201);
  return CreatedFolder.parse(await response.json()).id;
}

/**
 * Creates a folder through the API, in the home folder unless a parent is
 * given, and opens it, so each test starts in an empty folder of its own.
 */
async function openNewFolder(
  page: Page,
  name: string,
  parentId?: string,
): Promise<string> {
  const id = await createFolder(
    page,
    parentId ?? (await homeFolderId(page)),
    name,
  );
  await page.goto(`/folders/${id}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  return id;
}

/** The folder's actions beside its name: Upload files and New folder. */
function folderActions(page: Page): Locator {
  return page.getByRole("group", { name: "Folder actions" });
}

/**
 * Picks files with the Upload files button beside the folder's name (an
 * empty folder shows another one) and the browser's file chooser.
 */
async function uploadFiles(
  page: Page,
  files: { name: string; mimeType: string; buffer: Buffer }[],
): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await folderActions(page)
    .getByRole("button", { name: "Upload files" })
    .click();
  await (await chooser).setFiles(files);
}

/** The row of the upload list for a file name (the latest one). */
function uploadRow(page: Page, name: string): Locator {
  return page
    .getByRole("region", { name: "Uploads" })
    .getByRole("listitem")
    .filter({ hasText: name })
    .last();
}

/** The listing's row header cell for a file. */
function fileCell(page: Page, name: string): Locator {
  return page.getByRole("rowheader").filter({ hasText: name });
}

/** Downloads a file through its Download link and returns the bytes. */
async function download(page: Page, name: string): Promise<Buffer> {
  const downloading = page.waitForEvent("download");
  await page
    .getByRole("link", { name: `Download ${name}`, exact: true })
    .click();
  const file = await downloading;
  expect(file.suggestedFilename()).toBe(name);
  return readFile(await file.path());
}

/** The id in a file's Download link (`/api/files/{id}/raw`). */
async function fileId(page: Page, name: string): Promise<string> {
  const href = await page
    .getByRole("link", { name: `Download ${name}`, exact: true })
    .getAttribute("href");
  const id = /^\/api\/files\/([^/]+)\/raw$/u.exec(href ?? "")?.[1];
  expect(id).toBeDefined();
  return id ?? "";
}

/**
 * Presses Tab until `target` has focus, as a keyboard user would.
 * @param page The page.
 * @param target Where focus should arrive.
 * @param maxPresses Fails after this many presses.
 */
async function tabTo(
  page: Page,
  target: Locator,
  maxPresses = 20,
): Promise<void> {
  for (let presses = 0; presses < maxPresses; presses++) {
    await page.keyboard.press("Tab");
    // This package's TypeScript has no DOM types: name the one property used.
    const focused = await target.evaluate(
      (element: { ownerDocument: { activeElement: unknown } }) =>
        element.ownerDocument.activeElement === element,
    );
    if (focused) return;
  }
  throw new Error(
    `Tab did not reach the target in ${String(maxPresses)} presses`,
  );
}

/** How far the page scrolls sideways, in px; 0 when it does not. */
async function sidewaysOverflow(page: Page): Promise<number> {
  return z
    .number()
    .parse(
      await page.evaluate(
        "document.documentElement.scrollWidth - document.documentElement.clientWidth",
      ),
    );
}

/** SHA-256 in hex. */
function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

test("/ lands in the home folder, which passes axe", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { level: 1, name: E2E_HOME_FOLDER }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/folders\/[0-9a-f-]{36}$/u);
  await expect(page).toHaveTitle(`${E2E_HOME_FOLDER} - cheaperdrive`);
  await expect(
    page.getByRole("navigation", { name: "Breadcrumbs" }),
  ).toContainText(E2E_HOME_FOLDER);
  await expect(
    folderActions(page).getByRole("button", { name: "Upload files" }),
  ).toBeVisible();
  await expect(
    folderActions(page).getByRole("button", { name: "New folder" }),
  ).toBeVisible();
  await expectNoAxeViolations(page);
});

test("an unknown folder shows Folder not found with a link home", async ({
  page,
}) => {
  await page.goto("/folders/01938a6e-7a00-7000-8000-00000000dead");
  await expect(
    page.getByRole("heading", { level: 1, name: "Folder not found" }),
  ).toBeVisible();
  // It is a folder: the home folder's tab, then the current Not found tab.
  const tabs = page.getByRole("navigation", { name: "Breadcrumbs" });
  await expect(tabs.getByRole("link", { name: E2E_HOME_FOLDER })).toBeVisible();
  await expect(tabs.locator('[aria-current="page"]')).toHaveText("Not found");
  // Phones: the tabs never push the page sideways.
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 700 });
    await expect(tabs).toBeVisible();
    expect(await sidewaysOverflow(page)).toBe(0);
  }
  await page.getByRole("link", { name: "Go to your home folder" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: E2E_HOME_FOLDER }),
  ).toBeFocused();
});

test("creates a folder with the keyboard only, opens it and shows the breadcrumbs", async ({
  page,
}) => {
  const name = `Keyboard ${String(Date.now())}`;
  await page.goto("/");
  await expect(
    page.getByRole("heading", { level: 1, name: E2E_HOME_FOLDER }),
  ).toBeVisible();

  await page.getByRole("button", { name: "New folder" }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "New folder" });
  await expect(dialog).toBeVisible();
  const field = dialog.getByRole("textbox", { name: "Folder name" });
  await expect(field).toBeFocused();
  await expectNoAxeViolations(page);

  // The shared name rules run before anything is sent.
  await page.keyboard.press("Enter");
  await expect(dialog).toContainText("Enter a name.");

  await page.keyboard.type(name);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "New folder" })).toBeFocused();

  // The same name again: the server's name_conflict shows on the field.
  await page.keyboard.press("Enter");
  await expect(field).toBeFocused();
  await page.keyboard.type(name.toUpperCase());
  await page.keyboard.press("Enter");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  const link = page.getByRole("link", { name, exact: true });
  await link.focus();
  await page.keyboard.press("Enter");

  const heading = page.getByRole("heading", { level: 1, name });
  await expect(heading).toBeFocused();
  await expect(page).toHaveTitle(`${name} - cheaperdrive`);
  const crumbs = page.getByRole("navigation", { name: "Breadcrumbs" });
  await expect(crumbs.getByRole("listitem")).toHaveText([
    E2E_HOME_FOLDER,
    name,
  ]);
  await expect(
    crumbs.getByRole("link", { name: E2E_HOME_FOLDER }),
  ).toBeVisible();
  // The current folder's tab is marked, and is not a link to itself.
  const current = crumbs.locator('[aria-current="page"]');
  await expect(current).toHaveText(name);
  await expect(current).not.toHaveAttribute("href");
  await expect(page.getByText("This folder is empty")).toBeVisible();

  // Back up through the breadcrumbs, by keyboard.
  await crumbs.getByRole("link", { name: E2E_HOME_FOLDER }).focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: E2E_HOME_FOLDER }),
  ).toBeFocused();
});

test("uploads a small text file and downloads the same bytes", async ({
  page,
}) => {
  await openNewFolder(page, `Text ${String(Date.now())}`);
  const content = Buffer.from("Hello from the e2e test.\nSecond line.\n");
  await uploadFiles(page, [
    { name: "hello.txt", mimeType: "text/plain", buffer: content },
  ]);

  await expect(uploadRow(page, "hello.txt")).toContainText("Done");
  await expect(fileCell(page, "hello.txt")).toBeVisible();
  await expectNoAxeViolations(page);

  expect((await download(page, "hello.txt")).equals(content)).toBe(true);
});

test("uploads a 20 MiB file in 3 parts with the BLAKE3 the WebAssembly computes", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await openNewFolder(page, `Big ${String(Date.now())}`);
  const content = randomBytes(20 * 1024 * 1024);
  const parts: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT" && request.url().includes("/parts/")) {
      parts.push(request.url().replace(/^.*\/parts\//u, ""));
    }
  });

  // Hold the completion: the row shows its progress bar only while the file
  // uploads or finishes, so the full count is read while it finishes.
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/uploads/*/complete", async (route) => {
    await held;
    await route.continue();
  });

  await uploadFiles(page, [
    { name: "big.bin", mimeType: "application/octet-stream", buffer: content },
  ]);
  await expect(uploadRow(page, "big.bin")).toContainText("Finishing", {
    timeout: 90_000,
  });
  await expect(
    uploadRow(page, "big.bin").getByRole("progressbar"),
  ).toHaveAttribute("aria-valuetext", "21 MB of 21 MB");
  release();
  await expect(uploadRow(page, "big.bin")).toContainText("Done", {
    timeout: 90_000,
  });
  await expect(uploadRow(page, "big.bin").getByRole("progressbar")).toHaveCount(
    0,
  );
  expect(parts.toSorted()).toEqual(["1", "2", "3"]);

  const downloaded = await download(page, "big.bin");
  expect(downloaded.length).toBe(content.length);
  expect(sha256(downloaded)).toBe(sha256(content));

  const response = await page.request.get(
    `/api/files/${await fileId(page, "big.bin")}`,
  );
  expect(response.status()).toBe(200);
  const file = FileEntry.parse(await response.json());
  expect(file.size).toBe(content.length);
  expect(file.blake3).toBe(blake3Hex(content));
});

test("the same name asks: Keep both renames, Skip adds nothing", async ({
  page,
}) => {
  await openNewFolder(page, `Same ${String(Date.now())}`);
  const original = {
    name: "same.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("one"),
  };
  await uploadFiles(page, [original]);
  await expect(uploadRow(page, "same.txt")).toContainText("Done");

  // Keep both.
  await uploadFiles(page, [{ ...original, buffer: Buffer.from("two") }]);
  const dialog = page.getByRole("alertdialog", { name: "Name already taken" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(
    "“same.txt” already exists in this folder.",
  );
  await expectNoAxeViolations(page);
  // A press on the scrim does not answer it.
  await page.mouse.click(5, 5);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Keep both" }).click();
  await expect(dialog).toBeHidden();
  await expect(fileCell(page, "same (2).txt")).toBeVisible();
  expect((await download(page, "same (2).txt")).toString()).toBe("two");

  // Skip.
  await uploadFiles(page, [{ ...original, buffer: Buffer.from("three") }]);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Skip" }).click();
  await expect(dialog).toBeHidden();
  await expect(uploadRow(page, "same.txt")).toContainText("Skipped");
  await page.reload();
  await expect(page.getByRole("rowheader")).toHaveText([
    /^same \(2\)\.txt/u,
    /^same\.txt/u,
  ]);
  expect((await download(page, "same.txt")).toString()).toBe("one");
});

test("the same-name dialog is answered with the keyboard only", async ({
  page,
}) => {
  await openNewFolder(page, `Same keys ${String(Date.now())}`);
  const upload = folderActions(page).getByRole("button", {
    name: "Upload files",
  });
  /** Opens the file chooser from the focused Upload files with Enter. */
  const pickWithEnter = async (contents: string): Promise<void> => {
    await expect(upload).toBeFocused();
    const chooser = page.waitForEvent("filechooser");
    await page.keyboard.press("Enter");
    await (
      await chooser
    ).setFiles(
      ["a.txt", "b.txt"].map((name) => ({
        name,
        mimeType: "text/plain",
        buffer: Buffer.from(`${name} ${contents}`),
      })),
    );
  };
  await tabTo(page, upload);
  await pickWithEnter("one");
  await expect(uploadRow(page, "a.txt")).toContainText("Done");
  await expect(uploadRow(page, "b.txt")).toContainText("Done");

  await pickWithEnter("two");
  const dialog = page.getByRole("alertdialog", { name: "Name already taken" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("“a.txt” already exists in this folder.");

  const applyToAll = dialog.getByRole("checkbox", {
    name: "Do this for the other files too",
  });
  await tabTo(page, applyToAll);
  await page.keyboard.press("Space");
  await expect(applyToAll).toBeChecked();
  await tabTo(page, dialog.getByRole("button", { name: "Keep both" }));
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(upload).toBeFocused();

  // Keep both, for both files: no second question.
  await expect(uploadRow(page, "b.txt")).toContainText("Saved as b (2).txt");
  await expect(fileCell(page, "a (2).txt")).toBeVisible();
  await expect(fileCell(page, "b (2).txt")).toBeVisible();
  await expect(dialog).toHaveCount(0);

  // Escape means Skip, for one file at a time. React Aria moves focus into
  // the dialog just after it opens; Escape before that reaches the page.
  // This package's TypeScript has no DOM types: name the two members used.
  const focusInDialog = (): Promise<boolean> =>
    dialog.evaluate(
      (element: {
        ownerDocument: { activeElement: unknown };
        contains: (other: unknown) => boolean;
      }) => element.contains(element.ownerDocument.activeElement),
    );
  await pickWithEnter("three");
  await expect(dialog).toContainText("“a.txt” already exists in this folder.");
  await expect.poll(focusInDialog).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toContainText("“b.txt” already exists in this folder.");
  await expect.poll(focusInDialog).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(upload).toBeFocused();
  await expect(uploadRow(page, "a.txt")).toContainText("Skipped");
  await expect(uploadRow(page, "b.txt")).toContainText("Skipped");
  await expect(fileCell(page, "a (3).txt")).toHaveCount(0);
});

test("Clear finished by keyboard only: the pocket goes and focus moves to the h1", async ({
  page,
}) => {
  const name = `Clearing ${String(Date.now())}`;
  await openNewFolder(page, name);
  const upload = folderActions(page).getByRole("button", {
    name: "Upload files",
  });
  await tabTo(page, upload);
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  await (
    await chooser
  ).setFiles([
    { name: "one.txt", mimeType: "text/plain", buffer: Buffer.from("one") },
    { name: "two.txt", mimeType: "text/plain", buffer: Buffer.from("two") },
  ]);
  await expect(uploadRow(page, "one.txt")).toContainText("Done");
  await expect(uploadRow(page, "two.txt")).toContainText("Done");

  const pocket = page.getByRole("region", { name: "Uploads" });
  await tabTo(page, pocket.getByRole("button", { name: "Clear finished" }));
  await page.keyboard.press("Enter");
  await expect(pocket).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name })).toBeFocused();
  // The files themselves stay in the folder.
  await expect(fileCell(page, "one.txt")).toBeVisible();
  await expect(fileCell(page, "two.txt")).toBeVisible();
});

test("Cancel by keyboard moves focus to the next row's action, then the previous row's, then Clear finished", async ({
  page,
}) => {
  await openNewFolder(page, `Cancelling ${String(Date.now())}`);
  // Hold the first file mid-upload; the other two wait behind it.
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/uploads/*/parts/2", async (route) => {
    await held;
    await route.continue();
  });
  await uploadFiles(page, [
    {
      name: "slow.bin",
      mimeType: "application/octet-stream",
      buffer: randomBytes(9 * 1024 * 1024),
    },
    { name: "two.txt", mimeType: "text/plain", buffer: Buffer.from("two") },
    { name: "three.txt", mimeType: "text/plain", buffer: Buffer.from("3") },
  ]);
  const pocket = page.getByRole("region", { name: "Uploads" });
  await expect(uploadRow(page, "slow.bin")).toContainText("Uploading");

  await tabTo(page, pocket.getByRole("button", { name: "Cancel two.txt" }));
  await page.keyboard.press("Enter");
  await expect(uploadRow(page, "two.txt")).toContainText("Cancelled");
  await expect(
    pocket.getByRole("button", { name: "Cancel three.txt" }),
  ).toBeFocused();

  // The last row: no row after it, so the previous row's action.
  await page.keyboard.press("Enter");
  await expect(uploadRow(page, "three.txt")).toContainText("Cancelled");
  await expect(
    pocket.getByRole("button", { name: "Cancel slow.bin" }),
  ).toBeFocused();

  // The file finishes and its Cancel goes: no row has an action left.
  release();
  await expect(uploadRow(page, "slow.bin")).toContainText("Done", {
    timeout: 60_000,
  });
  await expect(
    pocket.getByRole("button", { name: "Clear finished" }),
  ).toBeFocused();
});

test("the upload list passes axe while files upload", async ({ page }) => {
  await openNewFolder(page, `List ${String(Date.now())}`);
  // Hold the second part, so the list shows a file mid-upload.
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/uploads/*/parts/2", async (route) => {
    await held;
    await route.continue();
  });
  await uploadFiles(page, [
    {
      name: "slow.bin",
      mimeType: "application/octet-stream",
      buffer: randomBytes(9 * 1024 * 1024),
    },
    { name: "next.txt", mimeType: "text/plain", buffer: Buffer.from("next") },
  ]);
  const region = page.getByRole("region", { name: "Uploads" });
  await expect(uploadRow(page, "slow.bin")).toContainText("Uploading");
  await expect(uploadRow(page, "next.txt")).toContainText("Waiting");
  await expect(
    region.getByRole("button", { name: "Cancel slow.bin" }),
  ).toBeVisible();
  await expectNoAxeViolations(page);

  // Cancel the waiting file, then let the first one finish.
  await region.getByRole("button", { name: "Cancel next.txt" }).click();
  await expect(uploadRow(page, "next.txt")).toContainText("Cancelled");
  release();
  await expect(uploadRow(page, "slow.bin")).toContainText("Done", {
    timeout: 60_000,
  });
  await expect(fileCell(page, "slow.bin")).toBeVisible();
  await expect(fileCell(page, "next.txt")).toHaveCount(0);
  await expectNoAxeViolations(page);
});

test("at 390 px the Uploads pocket passes axe in light and dark while files upload, and the last file row scrolls above it", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const height = 844;
  await page.setViewportSize({ width: 390, height });
  await openNewFolder(page, `Phone ${String(Date.now())}`);
  // Enough rows that the page scrolls under the pocket.
  const names = ["1.txt", "2.txt", "3.txt", "4.txt", "5.txt", "6.txt"];
  await uploadFiles(
    page,
    names.map((name) => ({
      name,
      mimeType: "text/plain",
      buffer: Buffer.from(name),
    })),
  );
  for (const name of names) {
    await expect(uploadRow(page, name)).toContainText("Done");
  }
  // A new page has no uploads; then a held upload brings the pocket back.
  await page.reload();
  await expect(page.getByRole("rowheader")).toHaveCount(names.length);
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/uploads/*/parts/2", async (route) => {
    await held;
    await route.continue();
  });
  await uploadFiles(page, [
    {
      name: "slow.bin",
      mimeType: "application/octet-stream",
      buffer: randomBytes(9 * 1024 * 1024),
    },
    { name: "next.txt", mimeType: "text/plain", buffer: Buffer.from("next") },
  ]);
  const pocket = page.getByRole("region", { name: "Uploads" });
  await expect(uploadRow(page, "slow.bin")).toContainText("Uploading");
  await expect(uploadRow(page, "next.txt")).toContainText("Waiting");

  const schemes: ("light" | "dark")[] = ["light", "dark"];
  for (const colorScheme of schemes) {
    await test.step(colorScheme, async () => {
      await page.emulateMedia({ colorScheme });
      await expectNoAxeViolations(page);
    });
  }
  expect(await sidewaysOverflow(page)).toBe(0);

  // A bottom sheet: it stands on the bottom edge of the screen.
  const sheet = await pocket.boundingBox();
  expect(Math.round((sheet?.y ?? 0) + (sheet?.height ?? 0))).toBe(height);
  // The last file row scrolls above it.
  await page.evaluate(
    "window.scrollTo(0, document.documentElement.scrollHeight)",
  );
  const row = await page.getByRole("row").last().boundingBox();
  const below = await pocket.boundingBox();
  expect(row).not.toBeNull();
  expect(below).not.toBeNull();
  expect((row?.y ?? 0) + (row?.height ?? 0)).toBeLessThanOrEqual(below?.y ?? 0);

  release();
  await expect(uploadRow(page, "slow.bin")).toContainText("Done", {
    timeout: 60_000,
  });
});

test("at 320x256 (a phone at 400% zoom) the Uploads pocket is not sticky and covers nothing", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 320, height: 256 });
  const name = `Short ${String(Date.now())}`;
  await openNewFolder(page, name);
  const names = ["1.txt", "2.txt", "3.txt", "4.txt", "5.txt", "6.txt"];
  await uploadFiles(
    page,
    names.map((fileName) => ({
      name: fileName,
      mimeType: "text/plain",
      buffer: Buffer.from(fileName),
    })),
  );
  for (const fileName of names) {
    await expect(uploadRow(page, fileName)).toContainText("Done");
  }
  const pocket = page.getByRole("region", { name: "Uploads" });
  // In the page flow, and its list has no box (nor tab stop) of its own.
  await expect(pocket).toHaveCSS("position", "static");
  await expect(page.getByRole("region", { name: "Upload list" })).toHaveCount(
    0,
  );
  expect(await sidewaysOverflow(page)).toBe(0);

  // The page scrolls to the folder heading and the first file row, and the
  // pocket is not over either of them.
  const heading = page.getByRole("heading", { level: 1, name });
  const firstRow = page.getByRole("row").filter({ hasText: "1.txt" });
  for (const target of [heading, firstRow]) {
    await target.scrollIntoViewIfNeeded();
    await expect(target).toBeInViewport();
    const box = await target.boundingBox();
    const pocketBox = await pocket.boundingBox();
    expect(box).not.toBeNull();
    expect(pocketBox).not.toBeNull();
    const bottom = (box?.y ?? 0) + (box?.height ?? 0);
    const top = pocketBox?.y ?? 0;
    // Either above the pocket, or the pocket is out of the viewport below.
    expect(bottom <= top || top >= 256).toBe(true);
  }
});

test("New folder by keyboard only: Tab, Enter, type, Enter; Escape gives focus back", async ({
  page,
}) => {
  await openNewFolder(page, `Tabbing ${String(Date.now())}`);
  const newFolder = folderActions(page).getByRole("button", {
    name: "New folder",
  });
  await tabTo(page, newFolder);
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "New folder" });
  await expect(dialog).toBeVisible();
  const field = dialog.getByRole("textbox", { name: "Folder name" });
  await expect(field).toBeFocused();

  await page.keyboard.type("Beach week 2026");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  const row = page.getByRole("row").filter({
    has: page.getByRole("link", { name: "Beach week 2026", exact: true }),
  });
  await expect(row).toBeVisible();
  await expect(row).toContainText("Folder");
  await expect(newFolder).toBeFocused();

  // Escape: the dialog leaves the page (after its exit animation), then
  // focus is back on New folder.
  await page.keyboard.press("Enter");
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(newFolder).toBeFocused();
});

test("a folder tab opened with the keyboard moves focus to that folder's h1", async ({
  page,
}) => {
  const parentName = `Tabs ${String(Date.now())}`;
  const parentId = await openNewFolder(page, parentName);
  await openNewFolder(page, "Scans", parentId);

  const crumbs = page.getByRole("navigation", { name: "Breadcrumbs" });
  await expect(crumbs.getByRole("listitem")).toHaveText([
    E2E_HOME_FOLDER,
    parentName,
    "Scans",
  ]);
  const parentTab = crumbs.getByRole("link", { name: parentName, exact: true });
  await tabTo(page, parentTab);
  await page.keyboard.press("Enter");

  const heading = page.getByRole("heading", { level: 1, name: parentName });
  await expect(heading).toBeFocused();
  await expect(page).toHaveURL(new RegExp(`/folders/${parentId}$`, "u"));
  await expect(page).toHaveTitle(`${parentName} - cheaperdrive`);
  await expect(
    page.getByRole("link", { name: "Scans", exact: true }),
  ).toBeVisible();
});

test("a folder with sub-folders and files passes axe on phones and desktops, light and dark", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const id = await openNewFolder(page, `Family photos ${String(Date.now())}`);
  await createFolder(page, id, "Grandma’s 80th");
  await createFolder(page, id, "Scans");
  await uploadFiles(page, [
    {
      name: "Seating plan.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4 seating"),
    },
    { name: "IMG_4021.jpg", mimeType: "image/jpeg", buffer: randomBytes(2048) },
  ]);
  await expect(uploadRow(page, "Seating plan.pdf")).toContainText("Done");
  await expect(uploadRow(page, "IMG_4021.jpg")).toContainText("Done");
  // Only the folder view: the upload list is checked by its own tests.
  await page.reload();
  await expect(page.getByRole("rowheader")).toHaveText([
    "Grandma’s 80th",
    "Scans",
    "IMG_4021.jpg",
    "Seating plan.pdf",
  ]);

  const schemes: ("light" | "dark")[] = ["light", "dark"];
  for (const width of [390, 1280]) {
    for (const colorScheme of schemes) {
      await test.step(`${String(width)} px, ${colorScheme}`, async () => {
        await page.setViewportSize({ width, height: 844 });
        await page.emulateMedia({ colorScheme });
        await expect(
          page.getByRole("link", { name: "Download IMG_4021.jpg" }),
        ).toBeVisible();
        await expectNoAxeViolations(page);
      });
    }
  }
});

test("at 320 px a very long file name wraps without sideways scrolling", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openNewFolder(
    page,
    `Grandma’s 80th birthday party at the lake house ${String(Date.now())}`,
  );
  const longName = `Family_reunion_slideshow_final_version_Dads_edit_with_the_extra_photos_${"x".repeat(120)}.mov`;
  await uploadFiles(page, [
    { name: longName, mimeType: "video/quicktime", buffer: randomBytes(1024) },
  ]);
  await expect(uploadRow(page, longName)).toContainText("Done");
  // The Uploads pocket with the long name reflows too.
  expect(await sidewaysOverflow(page)).toBe(0);
  await page.reload();
  await expect(fileCell(page, longName)).toBeVisible();
  expect(await sidewaysOverflow(page)).toBe(0);
  // The row's Download link stays on screen beside the wrapped name.
  const download = page.getByRole("link", {
    name: `Download ${longName}`,
    exact: true,
  });
  await download.scrollIntoViewIfNeeded();
  await expect(download).toBeInViewport({ ratio: 1 });
  expect(await sidewaysOverflow(page)).toBe(0);
});

test("an empty folder shows the line figure, logs no error and passes axe in light and dark", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  await openNewFolder(page, `Empty ${String(Date.now())}`);

  // Decorative: hidden from screen readers. Its code loads in a chunk of its
  // own after the first paint, then draws the boards as paths.
  const figure = page.locator('[data-hairline="pocket"]');
  await expect(figure).toHaveAttribute("aria-hidden", "true");
  await expect(figure.locator("svg")).toBeVisible();
  await expect
    .poll(() => figure.locator('svg path:not([d=""])').count())
    .toBeGreaterThan(10);
  // The pointer over a pocket opens it: one board takes the bright stroke.
  const box = await figure.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(
    (box?.x ?? 0) + ((box?.width ?? 0) * 212) / 400,
    (box?.y ?? 0) + ((box?.height ?? 0) * 155) / 320,
  );
  await expect(figure.locator("path.hi")).toHaveCount(1);

  const schemes: ("light" | "dark")[] = ["light", "dark"];
  for (const colorScheme of schemes) {
    await test.step(colorScheme, async () => {
      await page.emulateMedia({ colorScheme });
      await expectNoAxeViolations(page);
    });
  }
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await sidewaysOverflow(page)).toBe(0);
  expect(errors).toEqual([]);
});
