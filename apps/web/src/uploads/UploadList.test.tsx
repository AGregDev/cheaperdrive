// @vitest-environment happy-dom
import type {
  CreateUploadRequest,
  FileEntry,
  Me,
  UploadSession,
} from "@cheaperdrive/api";
import {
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
import { UploadQueue, type UploadQueueDeps } from "./queue";
import {
  CONFLICT_CHOICES_MESSAGE,
  ConflictDialog,
  progressText,
  UploadAnnouncer,
  UploadList,
  uploadStatusText,
  useWarnBeforeUnload,
} from "./UploadList";

const FOLDER = "01938a6e-7a00-7000-8000-000000000002";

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
    expect(
      within(region).getByRole("button", { name: "Cancel b.txt" }),
    ).toBeDefined();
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
    expect(screen.getByRole("button", { name: "Retry a.txt" })).toBeDefined();
    expect(
      screen.getAllByText("a.txt failed: This file is too large."),
    ).toHaveLength(1);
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
    expect(within(row).queryByRole("button", { name: "Cancel a.txt" })).toBe(
      null,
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
      '"a.txt" already exists in this folder.',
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
