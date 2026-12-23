// @vitest-environment happy-dom
// The folder view's item menu, tick boxes, and the rename and move dialogs.
import {
  type FileEntry,
  type FolderListing,
  type ItemResult,
  MAX_ITEMS,
  type Me,
} from "@cheaperdrive/api";
import { QueryClient } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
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
import { ApiError, type ApiClient } from "../api/client";
import { unusedApi } from "../api/unusedApi";
import { SignedInApp } from "../SignedInApp";
import { toastQueue } from "../ui/Toast";
import { MOVE_FAILED_MESSAGE, PICKER_FAILED_MESSAGE } from "./MoveDialog";
import { baseLength, RENAME_FAILED_MESSAGE } from "./RenameDialog";

/** A UUID that ends in a number. */
function uuid(n: number): string {
  return `01938a6e-7a00-7000-8000-${String(n).padStart(12, "0")}`;
}
const HOME = uuid(1);
const BEACH = uuid(2);
const SCANS = uuid(3);
const NOTES = uuid(4);
const PLAN = uuid(5);
const PARENT = uuid(6);

const me: Me = {
  user: {
    id: uuid(9),
    email: "alice@example.com",
    displayName: "Alice",
    role: "member",
  },
  homeFolder: { id: PARENT, name: "Alice" },
};

function file(id: string, name: string): FileEntry {
  return {
    id,
    folderId: HOME,
    name,
    size: 1500,
    mimeType: "text/plain",
    blake3: "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262",
    createdAt: 0,
    updatedAt: 0,
  };
}
function folder(id: string, name: string) {
  return { id, name, parentId: HOME, createdAt: 0, updatedAt: 0 };
}

const family: FolderListing = {
  folder: { id: HOME, name: "Family", parentId: PARENT },
  breadcrumbs: [
    { id: PARENT, name: "Alice" },
    { id: HOME, name: "Family" },
  ],
  folders: [folder(BEACH, "Beach"), folder(SCANS, "Scans")],
  files: [file(NOTES, "notes.txt"), file(PLAN, "plan.pdf")],
  nextCursor: null,
};
const beach: FolderListing = {
  folder: { id: BEACH, name: "Beach", parentId: HOME },
  breadcrumbs: [...family.breadcrumbs, { id: BEACH, name: "Beach" }],
  folders: [],
  files: [],
  nextCursor: null,
};

/** An answer that gives every item the same outcome. */
function all(outcome: ItemResult["outcome"]) {
  return (items: readonly { kind: ItemResult["kind"]; id: string }[]) =>
    Promise.resolve({
      results: items.map(({ kind, id }): ItemResult => ({ kind, id, outcome })),
    });
}

function setup(listing: FolderListing = family) {
  const pages = new Map([
    [HOME, listing],
    [BEACH, beach],
  ]);
  const api = {
    ...unusedApi,
    getFolder: vi.fn<ApiClient["getFolder"]>((id) => {
      const page = pages.get(id);
      return page === undefined
        ? Promise.reject(
            new ApiError(404, { code: "not_found", serverMessage: "No." }),
          )
        : Promise.resolve(page);
    }),
    renameItem: vi.fn<ApiClient["renameItem"]>(() => Promise.resolve()),
    moveItems: vi.fn<ApiClient["moveItems"]>(({ items }) => all("done")(items)),
    trashItems: vi.fn<ApiClient["trashItems"]>(all("done")),
    restoreItems: vi.fn<ApiClient["restoreItems"]>(all("done")),
  } satisfies ApiClient;
  const user = userEvent.setup();
  render(
    <SignedInApp
      me={me}
      api={api}
      history={createMemoryHistory({ initialEntries: [`/folders/${HOME}`] })}
      queryClient={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );
  /** Loads the folder without some of its entries from now on. */
  const takeAway = (...ids: string[]): void => {
    pages.set(HOME, {
      ...listing,
      folders: listing.folders.filter((entry) => !ids.includes(entry.id)),
      files: listing.files.filter((entry) => !ids.includes(entry.id)),
    });
  };
  const choose = async (name: string, action: string): Promise<void> => {
    await user.click(
      await screen.findByRole("button", { name: `Actions for ${name}` }),
    );
    await user.click(await screen.findByRole("menuitem", { name: action }));
  };
  const tick = async (name: string): Promise<void> => {
    await user.click(
      await screen.findByRole("checkbox", { name: `Select ${name}` }),
    );
  };
  return { api, user, choose, tick, takeAway };
}

afterEach(() => {
  act(() => {
    toastQueue.clear();
  });
  cleanup();
});

describe("the item menu", () => {
  it("offers the four actions, and opens Share", async () => {
    const { user, choose } = setup();
    await user.click(
      await screen.findByRole("button", { name: "Actions for Beach" }),
    );
    expect(
      (await screen.findAllByRole("menuitem")).map((item) => item.textContent),
    ).toEqual(["Share", "Rename", "Move", "Move to trash"]);
    await user.keyboard("{Escape}");
    await choose("Beach", "Share");
    expect(
      await screen.findByRole("dialog", { name: "Share Beach" }),
    ).toBeDefined();
  });

  it("moves to the trash, says so, and undoes it", async () => {
    const { api, user, choose, takeAway } = setup();
    api.trashItems.mockImplementationOnce((items) => {
      takeAway(NOTES);
      return all("done")(items);
    });
    await choose("notes.txt", "Move to trash");
    expect(
      await screen.findByText("notes.txt moved to the trash."),
    ).toBeDefined();
    expect(api.trashItems.mock.calls[0]?.[0]).toMatchObject([
      { kind: "file", id: NOTES },
    ]);
    await waitFor(() => {
      expect(screen.queryByRole("rowheader", { name: "notes.txt" })).toBeNull();
    });
    // The row that had focus is gone.
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe("Family");
    });
    takeAway();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("notes.txt restored.")).toBeDefined();
    expect(api.restoreItems.mock.calls[0]?.[0]).toMatchObject([
      { kind: "file", id: NOTES },
    ]);
    expect(
      await screen.findByRole("rowheader", { name: "notes.txt" }),
    ).toBeDefined();
  });

  it("says what did not reach the trash", async () => {
    const { api, choose } = setup();
    api.trashItems.mockImplementationOnce(all("not_found"));
    await choose("Beach", "Move to trash");
    expect(
      await screen.findByText("1 item could not be moved to the trash."),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    api.trashItems.mockRejectedValueOnce(
      new ApiError(0, { failure: "network" }),
    );
    await choose("Beach", "Move to trash");
    expect(
      await screen.findByText(
        "Beach could not be moved to the trash. Try again.",
      ),
    ).toBeDefined();
  });
});

describe("Rename", () => {
  it("starts from the name, with the extension left out of the selection", async () => {
    const { api, user, choose } = setup();
    await choose("notes.txt", "Rename");
    const field = await screen.findByRole("textbox", { name: "New name" });
    // happy-dom leaves focus on the dialog; the end-to-end test checks it.
    act(() => {
      field.focus();
    });
    await user.keyboard("letter");
    expect(field).toHaveProperty("value", "letter.txt");
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(api.renameItem.mock.calls[0]).toMatchObject([
      { kind: "file", id: NOTES },
      "letter.txt",
    ]);
    expect(api.getFolder).toHaveBeenCalledTimes(2);
  });

  it("shows a taken name on the field, other failures above the buttons", async () => {
    const { api, user, choose } = setup();
    api.renameItem
      .mockRejectedValueOnce(
        new ApiError(409, {
          code: "name_conflict",
          serverMessage: "That name is taken.",
        }),
      )
      .mockRejectedValueOnce(new ApiError(0, { failure: "network" }));
    await choose("Beach", "Rename");
    const field = await screen.findByRole("textbox", { name: "New name" });
    await user.clear(field);
    await user.type(field, "Scans{Enter}");
    expect(await screen.findByText("That name is taken.")).toBeDefined();
    await user.type(field, "2{Enter}");
    expect((await screen.findByRole("alert")).textContent).toBe(
      RENAME_FAILED_MESSAGE,
    );
  });

  it("sends nothing when the name did not change", async () => {
    const { api, user, choose } = setup();
    await choose("Beach", "Rename");
    await user.click(await screen.findByRole("button", { name: "Rename" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(api.renameItem).not.toHaveBeenCalled();
  });

  it("selects a folder's whole name, dots and all", () => {
    expect(baseLength({ kind: "folder", id: BEACH, name: "v1.2" })).toBe(4);
    expect(baseLength({ kind: "file", id: NOTES, name: "a.tar.gz" })).toBe(5);
    expect(baseLength({ kind: "file", id: NOTES, name: ".env" })).toBe(4);
  });
});

describe("Move", () => {
  it("opens folders, keeps a folder out of itself, and moves the ticked rows", async () => {
    const { api, user, tick, takeAway } = setup();
    await tick("Scans");
    await tick("notes.txt");
    const bar = screen.getByRole("group", { name: "Selected items" });
    expect(bar.textContent).toContain("2 selected");
    await user.click(within(bar).getByRole("button", { name: "Move" }));
    const dialog = await screen.findByRole("dialog", { name: "Move 2 items" });
    const here = within(dialog).getByRole("button", { name: "Move here" });
    expect(here).toHaveProperty("disabled", true);
    expect(
      within(dialog).getByRole("button", { name: "Scans" }),
    ).toHaveProperty("disabled", true);
    await user.click(within(dialog).getByRole("button", { name: "Beach" }));
    const heading = await within(dialog).findByRole("heading", {
      name: "Beach",
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(heading);
    });
    expect(
      within(dialog).getByRole("button", { name: "Up to Family" }),
    ).toBeDefined();
    takeAway(SCANS, NOTES);
    await user.click(within(dialog).getByRole("button", { name: "Move here" }));
    expect(await screen.findByText("2 items moved to Beach.")).toBeDefined();
    expect(api.moveItems).toHaveBeenCalledExactlyOnceWith({
      items: [
        { kind: "folder", id: SCANS },
        { kind: "file", id: NOTES },
      ],
      folderId: BEACH,
      onConflict: "fail",
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("group", { name: "Selected items" }),
      ).toBeNull();
    });
  });

  /** Moves two files to Beach, where plan.pdf is taken. */
  async function moveIntoConflict() {
    const test = setup();
    const { api, user, tick } = test;
    api.moveItems.mockResolvedValueOnce({
      results: [
        { kind: "file", id: NOTES, outcome: "done", name: "notes.txt" },
        { kind: "file", id: PLAN, outcome: "name_conflict" },
      ],
    });
    await tick("notes.txt");
    await tick("plan.pdf");
    await user.click(screen.getByRole("button", { name: "Move" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Beach" }));
    await within(dialog).findByRole("heading", { name: "Beach" });
    await user.click(within(dialog).getByRole("button", { name: "Move here" }));
    const question = await screen.findByText(
      "Beach already has something named plan.pdf.",
    );
    expect(document.activeElement).toBe(question);
    return test;
  }

  it("asks about a taken name, and keeps both", async () => {
    const { api, user } = await moveIntoConflict();
    await user.click(screen.getByRole("button", { name: "Keep both" }));
    expect(await screen.findByText("2 items moved to Beach.")).toBeDefined();
    expect(api.moveItems.mock.lastCall?.[0]).toEqual({
      items: [{ kind: "file", id: PLAN }],
      folderId: BEACH,
      onConflict: "rename",
    });
  });

  it("asks about a taken name, and skips it", async () => {
    const { api, user } = await moveIntoConflict();
    await user.click(screen.getByRole("button", { name: "Skip" }));
    expect(await screen.findByText("1 item moved to Beach.")).toBeDefined();
    expect(api.moveItems).toHaveBeenCalledOnce();
  });

  it("stays open when the request failed or a folder did not load", async () => {
    const { api, user, choose } = setup();
    await choose("notes.txt", "Move");
    const dialog = await screen.findByRole("dialog", {
      name: "Move notes.txt",
    });
    // The parent is not in the fake.
    await user.click(
      within(dialog).getByRole("button", { name: "Up to Alice" }),
    );
    expect(
      await within(dialog).findByText(PICKER_FAILED_MESSAGE),
    ).toBeDefined();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    api.moveItems.mockRejectedValueOnce(
      new ApiError(0, { failure: "network" }),
    );
    await choose("notes.txt", "Move");
    const again = await screen.findByRole("dialog", { name: "Move notes.txt" });
    await user.click(within(again).getByRole("button", { name: "Beach" }));
    await within(again).findByRole("heading", { name: "Beach" });
    await user.click(within(again).getByRole("button", { name: "Move here" }));
    expect((await within(again).findByRole("alert")).textContent).toBe(
      MOVE_FAILED_MESSAGE,
    );
  });
});

describe("the selection", () => {
  it("selects all, clears, and sends the ticked rows to the trash", async () => {
    const { api, user, tick } = setup();
    await tick("Beach");
    await user.click(screen.getByRole("button", { name: "Select all" }));
    expect(screen.getAllByText("4 selected").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Select all" })).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Clear the selection" }),
    );
    expect(screen.queryByRole("group", { name: "Selected items" })).toBeNull();
    await tick("Beach");
    await tick("plan.pdf");
    await user.click(screen.getByRole("button", { name: "Move to trash" }));
    expect(
      await screen.findByText("2 items moved to the trash."),
    ).toBeDefined();
    expect(api.trashItems.mock.calls[0]?.[0].map(({ id }) => id)).toEqual([
      BEACH,
      PLAN,
    ]);
  });

  it(`stops at ${String(MAX_ITEMS)} rows`, async () => {
    const { user, tick } = setup({
      ...family,
      folders: [],
      files: Array.from({ length: MAX_ITEMS + 1 }, (_, n) =>
        file(uuid(1000 + n), `${String(n)}.txt`),
      ),
    });
    await tick("0.txt");
    await user.click(
      screen.getByRole("button", {
        name: `Select the first ${String(MAX_ITEMS)}`,
      }),
    );
    expect(
      screen.getByRole("checkbox", { name: `Select ${String(MAX_ITEMS)}.txt` }),
    ).toHaveProperty("disabled", true);
    expect(
      screen.getByRole("group", { name: "Selected items" }).textContent,
    ).toContain("the most at once");
  });
});
