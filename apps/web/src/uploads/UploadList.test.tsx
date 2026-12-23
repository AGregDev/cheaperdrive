// @vitest-environment happy-dom
import type {
  CreateUploadRequest,
  FileEntry,
  Me,
  UploadSession,
} from "@cheaperdrive/api";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { AppServicesContext, type AppServices } from "../context";
import { type UploadItem, UploadQueue, type UploadQueueDeps } from "./queue";
import {
  CONFLICT_CHOICES_MESSAGE,
  ConflictDialog,
  focusTargetAfter,
  progressText,
  UploadAnnouncer,
  UploadList,
  uploadStatusText,
  useWarnBeforeUnload,
} from "./UploadList";

const FOLDER = "01938a6e-7a00-7000-8000-000000000002";
const HEX = "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262";

const me: Me = {
  user: {
    id: "01938a6e-7a00-7000-8000-000000000001",
    email: "alice@example.com",
    displayName: "Alice",
    role: "owner",
  },
  homeFolder: { id: FOLDER, name: "alice" },
};

/**
 * Renders the upload UI around a queue whose parts never finish.
 * @param deps Replaces the part sender or the hash function.
 */
function setup(deps: Pick<Partial<UploadQueueDeps>, "sendPart" | "hash"> = {}) {
  const createUpload = vi.fn(
    (request: CreateUploadRequest): Promise<UploadSession> =>
      Promise.resolve({
        id: "01938a6e-7a00-7000-8000-000000000010",
        fileId: "01938a6e-7a00-7000-8000-000000000011",
        folderId: request.folderId,
        name: request.name,
        size: request.size,
        partSize: 8 * 1024 * 1024,
        partCount: request.size === 0 ? 0 : 1,
        status: "active",
        expiresAt: 0,
        parts: [],
      }),
  );
  const api = {
    getFolder: vi.fn(),
    createFolder: vi.fn(),
    createUpload,
    getUpload: vi.fn(),
    completeUpload: vi.fn(
      (): Promise<FileEntry> => new Promise(() => undefined),
    ),
    cancelUpload: vi.fn(() => Promise.resolve()),
    createShare: vi.fn(),
    listShares: vi.fn(),
    revokeShare: vi.fn(),
    getStorageSettings: vi.fn(),
    testStorage: vi.fn(),
    saveStorage: vi.fn(),
  };
  const uploads = new UploadQueue({
    api,
    sendPart: (_id, _n, _body, { onProgress }) => {
      onProgress?.(12_000_000);
      return new Promise(() => undefined);
    },
    hash: () => new Promise(() => undefined),
    ...deps,
  });
  const services: AppServices = { me, api, uploads, focusFirstHeading: false };
  render(
    <AppServicesContext value={services}>
      <h1 tabIndex={-1}>alice</h1>
      <UploadList />
      <ConflictDialog />
      <UploadAnnouncer />
      <WarnBeforeUnload />
    </AppServicesContext>,
  );
  return { api, uploads };
}

/** Mounts {@link useWarnBeforeUnload}. */
function WarnBeforeUnload(): null {
  useWarnBeforeUnload();
  return null;
}

/**
 * Fires `beforeunload` like a page that is about to close.
 * @returns True when the page asked the browser to warn.
 */
function unloadWarns(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

afterEach(() => {
  cleanup();
});

describe("uploadStatusText", () => {
  const base = {
    id: "u",
    name: "a.txt",
    size: 40_000_000,
    folderId: FOLDER,
    bytesSent: 12_000_000,
    error: null,
    savedAs: null,
    canCancel: false,
  };
  it.each([
    ["waiting", "Waiting"],
    ["uploading", "Uploading"],
    ["finishing", "Finishing"],
    ["done", "Done"],
    ["skipped", "Skipped"],
    ["cancelled", "Cancelled"],
  ] satisfies [Parameters<typeof uploadStatusText>[0]["status"], string][])(
    "%s is %s",
    (status, text) => {
      expect(uploadStatusText({ ...base, status })).toBe(text);
    },
  );

  it("puts the reason after Failed", () => {
    expect(
      uploadStatusText({
        ...base,
        status: "failed",
        error: "This file is too large.",
      }),
    ).toBe("Failed: This file is too large.");
  });

  it("writes the progress as bytes sent of the size", () => {
    expect(progressText({ ...base, status: "uploading" })).toBe(
      "12 MB of 40 MB",
    );
  });
});

describe("UploadList", () => {
  it("shows a region with a progress bar, a status and a Cancel button", async () => {
    const { uploads } = setup();
    expect(screen.queryByRole("region", { name: "Uploads" })).toBeNull();
    uploads.add(
      [new File([new Uint8Array(1000)], "a.txt"), new File(["b"], "b.txt")],
      FOLDER,
    );
    const region = await screen.findByRole("region", { name: "Uploads" });
    const rows = within(region).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    await waitFor(() => {
      expect(rows[0]?.textContent).toContain("Uploading");
    });
    const bar = within(rows[0] ?? region).getByRole("progressbar", {
      name: "a.txt",
    });
    expect(bar.getAttribute("aria-valuetext")).toBe("1 kB of 1 kB");
    expect(rows[1]?.textContent).toContain("Waiting");
    // Only Done and Failed carry a status icon.
    expect(region.querySelector(".upload-queue__status-icon")).toBeNull();
    // No progress bar before the file starts.
    expect(within(rows[1] ?? region).queryByRole("progressbar")).toBeNull();
    expect(
      within(region).getByRole("button", { name: "Cancel b.txt" }),
    ).toBeDefined();
    // One action per row.
    expect(within(rows[0] ?? region).getAllByRole("button")).toHaveLength(1);
  });

  it("adds a keyboard-focusable Upload list region only while the list overflows", async () => {
    const { uploads } = setup();
    uploads.add([new File(["a"], "a.txt")], FOLDER);
    await screen.findByRole("region", { name: "Uploads" });
    // Nothing overflows (the DOM has no layout): no tab stop.
    expect(screen.queryByRole("region", { name: "Upload list" })).toBeNull();

    const overflow = vi
      .spyOn(HTMLElement.prototype, "scrollHeight", "get")
      .mockReturnValue(500);
    try {
      act(() => {
        window.dispatchEvent(new Event("resize"));
      });
      const list = await screen.findByRole("region", { name: "Upload list" });
      expect(list.getAttribute("tabindex")).toBe("0");
      expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    } finally {
      overflow.mockRestore();
    }
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(screen.queryByRole("region", { name: "Upload list" })).toBeNull();
  });

  it("Cancel marks the file cancelled", async () => {
    const user = userEvent.setup();
    const { uploads } = setup();
    uploads.add([new File(["a"], "a.txt"), new File(["b"], "b.txt")], FOLDER);
    await user.click(
      await screen.findByRole("button", { name: "Cancel b.txt" }),
    );
    expect(screen.getAllByRole("listitem")[1]?.textContent).toContain(
      "Cancelled",
    );
  });

  it("announces a failure once, with its reason", async () => {
    const { api, uploads } = setup();
    api.createUpload.mockRejectedValueOnce(
      new ApiError(413, { code: "file_too_large", serverMessage: "x" }),
    );
    uploads.add([new File(["a"], "a.txt")], FOLDER);
    await waitFor(() => {
      expect(screen.getByRole("listitem").textContent).toContain(
        "Failed: This file is too large.",
      );
    });
    // A failed row offers Retry and Cancel, in that order.
    expect(
      within(screen.getByRole("listitem"))
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Retry a.txt", "Cancel a.txt"]);
    expect(
      screen.getAllByText("a.txt failed: This file is too large."),
    ).toHaveLength(1);
    // A decorative danger icon stands before the status text, which stays.
    const icon = screen
      .getByRole("listitem")
      .querySelector(".upload-queue__status-icon--failed");
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
    expect(icon?.nextElementSibling?.textContent).toBe(
      "Failed: This file is too large.",
    );
  });

  it("Cancel on a failed row ends it", async () => {
    const user = userEvent.setup();
    const { api, uploads } = setup();
    api.createUpload.mockRejectedValueOnce(
      new ApiError(413, { code: "file_too_large", serverMessage: "x" }),
    );
    uploads.add([new File(["a"], "a.txt")], FOLDER);
    await user.click(
      await screen.findByRole("button", { name: "Cancel a.txt" }),
    );
    expect(screen.getByRole("listitem").textContent).toContain("Cancelled");
    expect(
      within(screen.getByRole("listitem")).queryByRole("button"),
    ).toBeNull();
  });

  it("shows a stored file as Done with the name it was saved as, and no action", async () => {
    const { api, uploads } = setup({
      sendPart: (_id, partNumber, body) =>
        Promise.resolve({ partNumber, size: body.size }),
      hash: () => Promise.resolve(HEX),
    });
    api.completeUpload.mockImplementation(() =>
      Promise.resolve({
        id: "01938a6e-7a00-7000-8000-000000000011",
        folderId: FOLDER,
        name: "a (2).txt",
        size: 1,
        mimeType: "text/plain",
        blake3: HEX,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    uploads.add([new File(["a"], "a.txt")], FOLDER);
    await waitFor(() => {
      expect(screen.getByRole("listitem").textContent).toContain("Done");
    });
    const row = screen.getByRole("listitem");
    expect(row.textContent).toContain("Saved as a (2).txt");
    // A decorative check stands before "Done".
    const check = row.querySelector(".upload-queue__status-icon--done");
    expect(check?.getAttribute("aria-hidden")).toBe("true");
    expect(check?.nextElementSibling?.textContent).toBe("Done");
    expect(within(row).queryByRole("progressbar")).toBeNull();
    expect(within(row).queryByRole("button")).toBeNull();
  });

  it("hides Cancel once the complete request is sent", async () => {
    const { api, uploads } = setup({
      sendPart: (_id, partNumber, body) =>
        Promise.resolve({ partNumber, size: body.size }),
      hash: () =>
        Promise.resolve(
          "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262",
        ),
    });
    uploads.add([new File(["a"], "a.txt")], FOLDER);
    await waitFor(() => {
      expect(api.completeUpload).toHaveBeenCalled();
    });
    const row = screen.getByRole("listitem");
    expect(row.textContent).toContain("Finishing");
    expect(
      within(row).getByRole("progressbar", { name: "a.txt" }),
    ).toBeDefined();
    expect(within(row).queryByRole("button", { name: "Cancel a.txt" })).toBe(
      null,
    );
  });
});

describe("Clear finished", () => {
  it("shows once a file is finished with, clears it and focuses the action left", async () => {
    const user = userEvent.setup();
    const { uploads } = setup();
    uploads.add([new File(["a"], "a.txt"), new File(["b"], "b.txt")], FOLDER);
    const region = await screen.findByRole("region", { name: "Uploads" });
    expect(
      within(region).queryByRole("button", { name: "Clear finished" }),
    ).toBeNull();

    await user.click(
      within(region).getByRole("button", { name: "Cancel b.txt" }),
    );
    await user.click(
      within(region).getByRole("button", { name: "Clear finished" }),
    );
    const rows = within(region).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("a.txt"),
    ]);
    expect(
      within(region).queryByRole("button", { name: "Clear finished" }),
    ).toBeNull();
    // Clear finished has gone: focus is on the action left in the list.
    expect(document.activeElement).toBe(
      within(region).getByRole("button", { name: "Cancel a.txt" }),
    );
  });

  it("removes the pocket when the list empties, and focuses the h1", async () => {
    const user = userEvent.setup();
    const { uploads } = setup();
    uploads.add([new File(["a"], "a.txt"), new File(["b"], "b.txt")], FOLDER);
    const region = await screen.findByRole("region", { name: "Uploads" });
    await user.click(
      within(region).getByRole("button", { name: "Cancel a.txt" }),
    );
    await user.click(
      within(region).getByRole("button", { name: "Cancel b.txt" }),
    );
    await user.click(
      within(region).getByRole("button", { name: "Clear finished" }),
    );
    expect(screen.queryByRole("region", { name: "Uploads" })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { level: 1, name: "alice" }),
    );
  });
});

describe("focusTargetAfter", () => {
  /** A row with the given status; failed and unfinished rows can cancel. */
  function item(id: string, status: UploadItem["status"]): UploadItem {
    return {
      id,
      name: `${id}.txt`,
      size: 1,
      folderId: FOLDER,
      status,
      bytesSent: 0,
      error: status === "failed" ? "Something went wrong." : null,
      savedAs: null,
      canCancel:
        status === "waiting" ||
        status === "uploading" ||
        status === "finishing" ||
        status === "failed",
    };
  }

  it("goes to the same row's remaining action", () => {
    // Retry pressed: the failed row waits again, with Cancel left.
    expect(
      focusTargetAfter(
        "a",
        [item("a", "failed"), item("b", "waiting")],
        [item("a", "waiting"), item("b", "waiting")],
      ),
    ).toEqual({ kind: "action", itemId: "a", action: "cancel" });
  });

  it("goes to the next row's action, then the previous row's", () => {
    const before = [
      item("a", "uploading"),
      item("b", "waiting"),
      item("c", "failed"),
    ];
    expect(
      focusTargetAfter("b", before, [
        item("a", "uploading"),
        item("b", "cancelled"),
        item("c", "failed"),
      ]),
    ).toEqual({ kind: "action", itemId: "c", action: "retry" });
    expect(
      focusTargetAfter("c", before, [
        item("a", "uploading"),
        item("b", "done"),
        item("c", "cancelled"),
      ]),
    ).toEqual({ kind: "action", itemId: "a", action: "cancel" });
  });

  it("skips rows without actions and counts new rows as next", () => {
    expect(
      focusTargetAfter(
        "a",
        [item("a", "uploading"), item("b", "done")],
        [item("a", "done"), item("b", "done"), item("c", "waiting")],
      ),
    ).toEqual({ kind: "action", itemId: "c", action: "cancel" });
  });

  it("goes to Clear finished when no row has an action, else to the h1", () => {
    expect(
      focusTargetAfter("a", [item("a", "uploading")], [item("a", "cancelled")]),
    ).toEqual({ kind: "clear-finished" });
    // Finishing after the complete request: nothing to clear either.
    expect(
      focusTargetAfter(
        "a",
        [item("a", "uploading")],
        [{ ...item("a", "finishing"), canCancel: false }],
      ),
    ).toEqual({ kind: "heading" });
  });

  it("from Clear finished, goes to the first row with an action, else the h1", () => {
    const before = [item("a", "done"), item("b", "failed")];
    expect(focusTargetAfter(null, before, [item("b", "failed")])).toEqual({
      kind: "action",
      itemId: "b",
      action: "retry",
    });
    expect(focusTargetAfter(null, [item("a", "done")], [])).toEqual({
      kind: "heading",
    });
  });
});

describe("the focus rule in the pocket", () => {
  it("moves focus from Retry to the same row's Cancel", async () => {
    const user = userEvent.setup();
    const { api, uploads } = setup();
    api.createUpload.mockRejectedValueOnce(
      new ApiError(413, { code: "file_too_large", serverMessage: "x" }),
    );
    uploads.add([new File(["a"], "a.txt")], FOLDER);
    const retry = await screen.findByRole("button", { name: "Retry a.txt" });
    act(() => {
      retry.focus();
    });
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Retry a.txt" })).toBeNull();
    });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Cancel a.txt" }),
    );
  });

  it("after Cancel goes to the next row, then the previous row, then Clear finished, then the h1", async () => {
    const user = userEvent.setup();
    const { uploads } = setup();
    uploads.add(
      [
        new File(["a"], "a.txt"),
        new File(["b"], "b.txt"),
        new File(["c"], "c.txt"),
      ],
      FOLDER,
    );
    const region = await screen.findByRole("region", { name: "Uploads" });
    const button = (name: string): HTMLElement =>
      within(region).getByRole("button", { name });
    act(() => {
      button("Cancel b.txt").focus();
    });
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(button("Cancel c.txt"));
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(button("Cancel a.txt"));
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(button("Clear finished"));
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("region", { name: "Uploads" })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { level: 1, name: "alice" }),
    );
  });

  it("moves focus on when Cancel goes because the file is finishing", async () => {
    let finishHash: (hex: string) => void = () => undefined;
    const { api, uploads } = setup({
      sendPart: (_id, partNumber, body) =>
        Promise.resolve({ partNumber, size: body.size }),
      hash: () =>
        new Promise<string>((resolve) => {
          finishHash = resolve;
        }),
    });
    uploads.add([new File(["a"], "a.txt")], FOLDER);
    const cancel = await screen.findByRole("button", { name: "Cancel a.txt" });
    act(() => {
      cancel.focus();
    });
    act(() => {
      finishHash(HEX);
    });
    await waitFor(() => {
      expect(api.completeUpload).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Cancel a.txt" })).toBeNull();
    });
    // No other action and nothing to clear: the h1.
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { level: 1, name: "alice" }),
    );
  });
});

describe("useWarnBeforeUnload", () => {
  it("warns while a file uploads, and not before", async () => {
    const { uploads } = setup();
    expect(unloadWarns()).toBe(false);
    uploads.add([new File(["a"], "a.txt")], FOLDER);
    await waitFor(() => {
      expect(unloadWarns()).toBe(true);
    });
  });

  it("warns while a failed file still holds its session", async () => {
    const user = userEvent.setup();
    const { uploads } = setup({
      sendPart: () =>
        Promise.reject(new ApiError(400, { failure: "invalid-response" })),
    });
    uploads.add([new File(["a"], "a.txt")], FOLDER);
    await waitFor(() => {
      expect(screen.getByRole("listitem").textContent).toContain("Failed");
    });
    expect(uploads.getSnapshot().busy).toBe(false);
    expect(unloadWarns()).toBe(true);

    // Cancel gives the session up: no warning any more.
    await user.click(screen.getByRole("button", { name: "Cancel a.txt" }));
    await waitFor(() => {
      expect(unloadWarns()).toBe(false);
    });
  });

  it("does not warn for a file that failed before it had a session", async () => {
    const { api, uploads } = setup();
    api.createUpload.mockRejectedValueOnce(
      new ApiError(413, { code: "file_too_large", serverMessage: "x" }),
    );
    uploads.add([new File(["a"], "a.txt")], FOLDER);
    await waitFor(() => {
      expect(screen.getByRole("listitem").textContent).toContain("Failed");
    });
    expect(unloadWarns()).toBe(false);
  });
});

describe("ConflictDialog", () => {
  /** Adds files whose start hits a name conflict and waits for the dialog. */
  async function conflict(names: string[]) {
    const t = setup();
    t.api.createUpload.mockRejectedValue(
      new ApiError(409, { code: "name_conflict", serverMessage: "Taken." }),
    );
    t.uploads.add(
      names.map((n) => new File(["x"], n)),
      FOLDER,
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Name already taken",
    });
    return { ...t, dialog };
  }

  it("asks about the name with Keep both and Skip", async () => {
    const { dialog } = await conflict(["a.txt"]);
    expect(dialog.textContent).toContain(
      "“a.txt” already exists in this folder.",
    );
    // The dialog says what each button does.
    expect(dialog.textContent).toContain(CONFLICT_CHOICES_MESSAGE);
    expect(
      within(dialog).getByRole("button", { name: "Keep both" }),
    ).toBeDefined();
    expect(within(dialog).getByRole("button", { name: "Skip" })).toBeDefined();
    // One file: nothing else to apply the answer to.
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
  });

  it("Escape answers Skip for this file", async () => {
    const user = userEvent.setup();
    const { uploads } = await conflict(["a.txt"]);
    const resolve = vi.spyOn(uploads, "resolveConflict");
    await user.keyboard("{Escape}");
    expect(resolve).toHaveBeenCalledWith("skip", false);
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    expect(screen.getByRole("listitem").textContent).toContain("Skipped");
  });

  it("stays open when the scrim is pressed", async () => {
    const user = userEvent.setup();
    const { uploads } = await conflict(["a.txt"]);
    const resolve = vi.spyOn(uploads, "resolveConflict");
    const scrim = document.querySelector(".cd-dialog-overlay");
    if (!(scrim instanceof HTMLElement)) throw new Error("no scrim");
    await user.click(scrim);
    expect(resolve).not.toHaveBeenCalled();
    expect(
      screen.getByRole("alertdialog", { name: "Name already taken" }),
    ).toBeDefined();
  });

  it("Keep both answers rename", async () => {
    const user = userEvent.setup();
    const { dialog, uploads } = await conflict(["a.txt"]);
    const resolve = vi.spyOn(uploads, "resolveConflict");
    await user.click(within(dialog).getByRole("button", { name: "Keep both" }));
    expect(resolve).toHaveBeenCalledWith("rename", false);
  });

  it("Skip with the checkbox applies to the other files", async () => {
    const user = userEvent.setup();
    const { dialog, uploads } = await conflict(["a.txt", "b.txt"]);
    const resolve = vi.spyOn(uploads, "resolveConflict");
    await user.click(
      within(dialog).getByRole("checkbox", {
        name: "Do this for the other files too",
      }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Skip" }));
    expect(resolve).toHaveBeenCalledWith("skip", true);
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    expect(
      screen
        .getAllByRole("listitem")
        .map((li) => li.textContent.includes("Skipped")),
    ).toEqual([true, true]);
  });
});
