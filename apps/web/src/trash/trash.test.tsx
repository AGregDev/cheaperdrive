// @vitest-environment happy-dom
import type { ItemResult, Me, TrashEntry, TrashList } from "@cheaperdrive/api";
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
import {
  DELETE_FAILED_MESSAGE,
  EMPTY_TRASH_MESSAGE,
  restoredText,
  trashDetail,
} from "./TrashView";

const HOME = "01938a6e-7a00-7000-8000-000000000001";
const holiday: TrashEntry = {
  kind: "folder",
  id: "01938a6e-7a00-7000-8000-000000000002",
  name: "Holiday",
  size: null,
  trashedAt: Date.UTC(2026, 11, 6),
  deleteAfter: Date.UTC(2027, 0, 5),
  restoreTo: { id: HOME, name: "alice" },
};
const plan: TrashEntry = {
  ...holiday,
  kind: "file",
  id: "01938a6e-7a00-7000-8000-000000000003",
  name: "plan.pdf",
  size: 1500,
  trashedAt: Date.UTC(2026, 11, 5),
};
const me: Me = {
  user: {
    id: "01938a6e-7a00-7000-8000-000000000009",
    email: "alice@example.com",
    displayName: "Alice",
    role: "member",
  },
  homeFolder: { id: HOME, name: "alice" },
};

/** A page of the trash. */
function page(items: TrashEntry[], nextCursor: string | null = null) {
  return { items, trashDays: 30, nextCursor } satisfies TrashList;
}

function setup(...first: TrashEntry[]) {
  const api = {
    ...unusedApi,
    listTrash: vi.fn<ApiClient["listTrash"]>(() =>
      Promise.resolve(page(first)),
    ),
    restoreItems: vi.fn<ApiClient["restoreItems"]>((items) =>
      Promise.resolve({
        results: items.map(({ kind, id }): ItemResult => ({
          kind,
          id,
          outcome: "done",
          folderId: HOME,
        })),
      }),
    ),
    deleteItems: vi.fn<ApiClient["deleteItems"]>((items) =>
      Promise.resolve({
        results: items.map(({ kind, id }): ItemResult => ({
          kind,
          id,
          outcome: "done",
        })),
      }),
    ),
    emptyTrash: vi.fn<ApiClient["emptyTrash"]>(() => Promise.resolve()),
  } satisfies ApiClient;
  render(
    <SignedInApp
      me={me}
      api={api}
      history={createMemoryHistory({ initialEntries: ["/trash"] })}
      queryClient={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );
  return { api, user: userEvent.setup() };
}

afterEach(() => {
  act(() => {
    toastQueue.clear();
  });
  cleanup();
});

describe("the trash page", () => {
  it("says how long things stay, also when it is empty", async () => {
    setup();
    expect(
      await screen.findByText(new RegExp(`^${EMPTY_TRASH_MESSAGE}.*30 days`)),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Empty trash" })).toBeNull();
  });

  it("restores an item and says where it is", async () => {
    const { api, user } = setup(holiday, plan);
    const button = await screen.findByRole("button", {
      name: "Restore Holiday",
    });
    api.listTrash.mockResolvedValue(page([plan]));
    await user.click(button);
    expect(await screen.findByText("Holiday restored to alice.")).toBeDefined();
    expect(api.restoreItems.mock.calls[0]?.[0]).toMatchObject([
      { kind: "folder", id: holiday.id },
    ]);
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe("Trash");
    });
  });

  it("asks before it deletes one item for good", async () => {
    const { api, user } = setup(holiday, plan);
    await user.click(
      await screen.findByRole("button", { name: "Delete Holiday for good" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete Holiday for good?",
    });
    expect(dialog.textContent).toContain("Everything in the folder");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(api.deleteItems).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", { name: "Delete Holiday for good" }),
    );
    api.deleteItems.mockRejectedValueOnce(
      new ApiError(0, { failure: "network" }),
    );
    const go = await screen.findByRole("button", { name: "Delete for good" });
    await user.click(go);
    expect((await screen.findByRole("alert")).textContent).toBe(
      DELETE_FAILED_MESSAGE,
    );
    await user.click(go);
    expect(await screen.findByText("Holiday deleted.")).toBeDefined();
    expect(api.deleteItems.mock.lastCall?.[0]).toMatchObject([
      { kind: "folder", id: holiday.id },
    ]);
  });

  it("does not say deleted when somebody restored the item meanwhile", async () => {
    const { api, user } = setup(holiday);
    api.deleteItems.mockResolvedValueOnce({
      results: [{ kind: "folder", id: holiday.id, outcome: "not_found" }],
    });
    await user.click(
      await screen.findByRole("button", { name: "Delete Holiday for good" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Delete for good" }),
    );
    expect(
      await screen.findByText("Holiday is no longer in the trash."),
    ).toBeDefined();
  });

  it("empties the trash up to the newest item on screen", async () => {
    const { api, user } = setup(holiday, plan);
    await user.click(
      await screen.findByRole("button", { name: "Empty trash" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Empty the trash?",
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Empty trash" }),
    );
    expect(await screen.findByText("The trash was emptied.")).toBeDefined();
    expect(api.emptyTrash).toHaveBeenCalledExactlyOnceWith({
      trashedUpTo: holiday.trashedAt,
    });
  });

  it("loads more, and offers to try again after a failure", async () => {
    const { api, user } = setup();
    cleanup();
    api.listTrash
      .mockReset()
      .mockRejectedValueOnce(
        new ApiError(403, { code: "forbidden", serverMessage: "No." }),
      )
      .mockResolvedValueOnce(page([holiday], "next"))
      .mockResolvedValueOnce(page([plan]));
    render(
      <SignedInApp
        me={me}
        api={api}
        history={createMemoryHistory({ initialEntries: ["/trash"] })}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await user.click(await screen.findByRole("button", { name: "Load more" }));
    expect(
      await screen.findByRole("button", { name: "Restore plan.pdf" }),
    ).toBeDefined();
    expect(api.listTrash.mock.lastCall?.[0]).toBe("next");
  });
});

describe("the words", () => {
  it("say what an item is, where it goes back to, and until when", () => {
    expect(trashDetail(plan, "en-US", "UTC")).toMatch(
      /^1\.5\s?kB, restores to alice\. Deleted for good after Jan 5, 2027\.$/iu,
    );
    expect(trashDetail(holiday, "en-US", "UTC")).toMatch(/^Folder, /u);
  });

  it("name a new place or a new name only when they are known", () => {
    expect(restoredText(plan, { folderId: HOME, name: "plan (2).pdf" })).toBe(
      "plan.pdf restored to alice as plan (2).pdf.",
    );
    expect(restoredText(plan, { folderId: holiday.id })).toBe(
      "plan.pdf restored.",
    );
  });
});
