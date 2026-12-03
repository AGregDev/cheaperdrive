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
test.afterEach(() => {
  expect(cspViolations).toEqual([]);
});

/** The home folder's id, from `GET /api/me`. */
async function homeFolderId(page: Page): Promise<string> {
  const response = await page.request.get("/api/me");
  expect(response.status()).toBe(200);
  return Me.parse(await response.json()).homeFolder.id;
}

/**
 * Creates a folder in the home folder through the API and opens it, so each
 * test starts in an empty folder of its own.
 */
async function openNewFolder(page: Page, name: string): Promise<string> {
  const parentId = await homeFolderId(page);
  const baseURL = test.info().project.use.baseURL ?? "";
  const response = await page.request.post("/api/folders", {
    data: { parentId, name },
    headers: { Origin: baseURL },
  });
  expect(response.status()).toBe(201);
  const folder = CreatedFolder.parse(await response.json());
  await page.goto(`/folders/${folder.id}`);
  await expect(
    page.getByRole("heading", { level: 1, name: folder.name }),
  ).toBeVisible();
  return folder.id;
}

/** Picks files with the Upload files button and the browser's file chooser. */
async function uploadFiles(
  page: Page,
  files: { name: string; mimeType: string; buffer: Buffer }[],
): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload files" }).click();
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
  await expect(page.getByRole("button", { name: "New folder" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Upload files" }),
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
  await expect(crumbs.getByText(name)).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("This folder is empty.")).toBeVisible();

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

  await uploadFiles(page, [
    { name: "big.bin", mimeType: "application/octet-stream", buffer: content },
  ]);
  await expect(uploadRow(page, "big.bin")).toContainText("Done", {
    timeout: 90_000,
  });
  await expect(
    uploadRow(page, "big.bin").getByRole("progressbar"),
  ).toHaveAttribute("aria-valuetext", "21 MB of 21 MB");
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
    '"same.txt" already exists in this folder.',
  );
  await expectNoAxeViolations(page);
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
