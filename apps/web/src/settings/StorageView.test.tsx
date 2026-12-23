// @vitest-environment happy-dom
import type { Me, StorageSettings } from "@cheaperdrive/api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, type ApiClient } from "../api/client";
import { unusedApi } from "../api/unusedApi";
import { AppServicesContext } from "../context";
import { UploadQueue } from "../uploads/queue";
import { readForm, StorageView } from "./StorageView";

const onR2: StorageSettings = {
  active: { backend: "r2" },
  canStoreKeys: true,
  move: null,
  oldCopies: null,
};
const onB2: StorageSettings = {
  ...onR2,
  active: {
    backend: "s3",
    preset: "b2",
    endpoint: "https://s3.us-west-004.backblazeb2.com",
    bucket: "family-files",
    region: "us-west-004",
    accessKeyHint: "1234",
    updatedAt: 1_800_000_000_000,
  },
};

afterEach(() => {
  cleanup();
});

function setup(settings: StorageSettings, role: Me["user"]["role"] = "owner") {
  const reject = (): Promise<never> => Promise.reject(new Error("unused"));
  const api = {
    ...unusedApi,
    getFolder: vi.fn(reject),
    createFolder: vi.fn(reject),
    createUpload: vi.fn(reject),
    getUpload: vi.fn(reject),
    completeUpload: vi.fn(reject),
    cancelUpload: vi.fn(reject),
    createShare: vi.fn(reject),
    listShares: vi.fn(reject),
    revokeShare: vi.fn(reject),
    getStorageSettings: vi.fn<ApiClient["getStorageSettings"]>(() =>
      Promise.resolve(settings),
    ),
    testStorage: vi.fn<ApiClient["testStorage"]>(() =>
      Promise.resolve({ ok: true }),
    ),
    saveStorage: vi.fn<ApiClient["saveStorage"]>(() =>
      Promise.resolve({
        ...onB2,
        move: { filesLeft: 3, bytesLeft: 3000, filesFailing: 0 },
      }),
    ),
  } satisfies ApiClient;
  const uploads = new UploadQueue({
    api,
    hash: () => new Promise<string>(() => undefined),
    sendPart: () => new Promise(() => undefined),
  });
  const me: Me = {
    user: {
      id: "01938a6e-7a00-7000-8000-000000000001",
      email: "alice@example.com",
      displayName: "Alice",
      role,
    },
    homeFolder: { id: "01938a6e-7a00-7000-8000-000000000002", name: "alice" },
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AppServicesContext
        value={{ me, api, uploads, focusFirstHeading: false }}
      >
        <StorageView />
      </AppServicesContext>
    </QueryClientProvider>,
  );
  return { api, user: userEvent.setup() };
}

type User = ReturnType<typeof userEvent.setup>;

async function fillB2(user: User): Promise<void> {
  await user.click(await screen.findByRole("radio", { name: "Backblaze B2" }));
  await user.type(
    screen.getByRole("textbox", { name: "Endpoint" }),
    "s3.us-west-004.backblazeb2.com",
  );
  await user.type(
    screen.getByRole("textbox", { name: "Bucket name" }),
    "family-files",
  );
  await user.type(screen.getByRole("textbox", { name: "keyID" }), "id-1234");
  await user.type(screen.getByLabelText("applicationKey"), "test-only");
}

const filled = {
  backend: "s3",
  preset: "b2",
  endpoint: "https://s3.us-west-004.backblazeb2.com",
  bucket: "family-files",
  region: "us-west-004",
  accessKeyId: "id-1234",
  secretAccessKey: "test-only",
};

describe("StorageView", () => {
  it("tells a member that the owner manages this, and asks the server nothing", () => {
    const { api } = setup(onR2, "member");
    expect(
      screen.getByText(
        "Only the family owner can change where files are kept.",
      ),
    ).toBeDefined();
    expect(api.getStorageSettings).not.toHaveBeenCalled();
  });

  it("shows the bucket in use, a running move and the old copies", async () => {
    setup({
      ...onB2,
      move: { filesLeft: 1, bytesLeft: 2_000_000, filesFailing: 1 },
      oldCopies: { files: 12, deleteAfter: null },
    });
    const now = await screen.findByRole("region", {
      name: "Where new files go",
    });
    expect(now.textContent).toContain(
      "Backblaze B2, in the bucket family-files",
    );
    expect(now.textContent).toContain("Key ending in 1234");
    expect(now.textContent).toContain("Moving 1 file (2 MB)");
    expect(now.textContent).toContain("1 file could not be copied yet");
    expect(now.textContent).toContain("copies of 12 files");
  });

  it("tests a bucket without saving it", async () => {
    const { api, user } = setup(onR2);
    await fillB2(user);
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    expect(
      await screen.findByText(
        "The connection works. Nothing has been saved yet.",
      ),
    ).toBeDefined();
    expect(api.testStorage).toHaveBeenCalledWith(filled);
    expect(api.saveStorage).not.toHaveBeenCalled();
  });

  it("asks before moving files, then saves and clears the key", async () => {
    const { api, user } = setup(onR2);
    await fillB2(user);
    await user.click(screen.getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("alertdialog", {
      name: "Move all files?",
    });
    expect(api.saveStorage).not.toHaveBeenCalled();
    await user.click(
      within(dialog).getByRole("button", { name: "Move files" }),
    );
    expect(
      await screen.findByText("Saved. cheaperdrive is now moving the files."),
    ).toBeDefined();
    expect(api.saveStorage).toHaveBeenCalledWith(filled);
    expect(
      screen.getByLabelText<HTMLInputElement>("applicationKey").value,
    ).toBe("");
  });

  it("replaces the key of the same bucket without asking", async () => {
    const { api, user } = setup(onB2);
    await user.type(
      await screen.findByRole("textbox", { name: "keyID" }),
      "id-1234",
    );
    await user.type(screen.getByLabelText("applicationKey"), "test-only");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => {
      expect(api.saveStorage).toHaveBeenCalledWith(filled);
    });
  });

  it("shows which fields to fix and sends nothing", async () => {
    const { api, user } = setup(onR2);
    await user.click(
      await screen.findByRole("radio", {
        name: "Another S3-compatible service",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(
      screen.getByText("Enter the region your provider gives for this bucket."),
    ).toBeDefined();
    expect(document.activeElement?.getAttribute("name")).toBe("endpoint");
    expect(api.saveStorage).not.toHaveBeenCalled();
  });

  it("shows the server's reason when the test fails", async () => {
    const { api, user } = setup(onR2);
    api.testStorage.mockRejectedValue(
      new ApiError(400, {
        code: "storage_test_failed",
        serverMessage: "The secret key does not belong to this key ID.",
      }),
    );
    await fillB2(user);
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    expect(
      await screen.findByText("The secret key does not belong to this key ID."),
    ).toBeDefined();
  });

  it("explains a missing MASTER_KEY instead of showing the fields", async () => {
    const { user } = setup({ ...onR2, canStoreKeys: false });
    await user.click(
      await screen.findByRole("radio", { name: "Backblaze B2" }),
    );
    expect(screen.getByText(/the MASTER_KEY secret is missing/u)).toBeDefined();
    expect(screen.queryByLabelText("applicationKey")).toBeNull();
  });
});

describe("readForm", () => {
  const fields = {
    endpoint: "S3.US-west-004.backblazeb2.com/",
    bucket: " family-files ",
    region: "",
    accessKeyId: "id-1234",
    secretAccessKey: "test-only",
  };

  it("tidies the endpoint and reads the region from it for B2", () => {
    expect(readForm("b2", fields)).toEqual({ input: filled });
  });

  it("wants a Backblaze address for B2", () => {
    expect(
      readForm("b2", { ...fields, endpoint: "s3.example.com" }),
    ).toHaveProperty("errors.endpoint");
  });
});
