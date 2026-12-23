// @vitest-environment happy-dom
import type { CreatedShare, Me, ShareLink } from "@cheaperdrive/api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, type ApiClient } from "../api/client";
import { unusedApi } from "../api/unusedApi";
import { AppServicesContext } from "../context";
import { UploadQueue } from "../uploads/queue";
import {
  COPIED_MESSAGE,
  COPY_FAILED_MESSAGE,
  SHARE_FAILED_MESSAGE,
  ShareDialog,
} from "./ShareDialog";
import {
  linkDetail,
  NO_LINKS_MESSAGE,
  SharedLinksView,
  TURN_OFF_FAILED_MESSAGE,
} from "./SharedLinksView";

const ALICE = "01938a6e-7a00-7000-8000-000000000001";
const link: ShareLink = {
  id: "01938a6e-7a00-7000-8000-000000000010",
  target: {
    kind: "folder",
    id: "01938a6e-7a00-7000-8000-000000000011",
    name: "Holiday",
  },
  createdBy: { id: ALICE, displayName: "Alice" },
  createdAt: 1_800_000_000_000,
  expiresAt: 1_802_592_000_000,
  lastUsedAt: null,
};
const other: ShareLink = {
  ...link,
  id: "01938a6e-7a00-7000-8000-000000000012",
  target: { ...link.target, kind: "file", name: "plan.pdf" },
  createdBy: {
    id: "01938a6e-7a00-7000-8000-000000000002",
    displayName: "Bob",
  },
  expiresAt: null,
  lastUsedAt: 1_800_000_000_000,
};
const created: CreatedShare = { link, path: `/s/${"a".repeat(43)}` };
const url = `${window.location.origin}${created.path}`;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const bothLinks: ApiClient["listShares"] = () =>
  Promise.resolve({ links: [link, other], nextCursor: null });

function setup(
  ui: ReactNode,
  role: Me["user"]["role"] = "owner",
  listShares = vi.fn(bothLinks),
) {
  const reject = (): Promise<never> => Promise.reject(new Error("unused"));
  const api = {
    ...unusedApi,
    getFolder: vi.fn(reject),
    createFolder: vi.fn(reject),
    createUpload: vi.fn(reject),
    getUpload: vi.fn(reject),
    completeUpload: vi.fn(reject),
    cancelUpload: vi.fn(reject),
    getStorageSettings: vi.fn(reject),
    testStorage: vi.fn(reject),
    saveStorage: vi.fn(reject),
    createShare: vi.fn<ApiClient["createShare"]>(() =>
      Promise.resolve(created),
    ),
    listShares,
    revokeShare: vi.fn<ApiClient["revokeShare"]>(() => Promise.resolve()),
  } satisfies ApiClient;
  const uploads = new UploadQueue({
    api,
    hash: () => new Promise<string>(() => undefined),
    sendPart: () => new Promise(() => undefined),
  });
  const me: Me = {
    user: { id: ALICE, email: "alice@example.com", displayName: "Alice", role },
    homeFolder: { id: "01938a6e-7a00-7000-8000-000000000003", name: "alice" },
  };
  // First: it installs a clipboard that works.
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AppServicesContext
        value={{ me, api, uploads, focusFirstHeading: false }}
      >
        {ui}
      </AppServicesContext>
    </QueryClientProvider>,
  );
  return { api, user };
}

describe("ShareDialog", () => {
  /** Opens the dialog the way the folder view does: a new key each time. */
  function Opener(): ReactNode {
    const [openings, setOpenings] = useState(0);
    const [isOpen, setIsOpen] = useState(false);
    return (
      <>
        <button
          onClick={() => {
            setOpenings(openings + 1);
            setIsOpen(true);
          }}
        >
          Share Holiday
        </button>
        <ShareDialog
          key={openings}
          kind="folder"
          targetId={link.target.id}
          name="Holiday"
          isOpen={isOpen}
          onOpenChange={setIsOpen}
        />
      </>
    );
  }
  const dialog = <Opener />;

  it("offers 30 days first, makes the link and copies it", async () => {
    const { api, user } = setup(dialog);
    await user.click(screen.getByRole("button", { name: "Share Holiday" }));
    const box = await screen.findByRole("dialog", { name: "Share Holiday" });
    expect(box.textContent).toContain("everything in this folder");
    expect(
      within(box)
        .getAllByRole("radio")
        .map((radio) => radio.matches(":checked")),
    ).toEqual([false, true, false, false]);
    await user.click(within(box).getByRole("button", { name: "Create link" }));
    expect(api.createShare).toHaveBeenCalledExactlyOnceWith({
      target: { kind: "folder", id: link.target.id },
      expiresInDays: 30,
    });
    const field = await screen.findByRole("textbox", { name: "Link" });
    expect(field).toHaveProperty("value", url);
    await user.click(screen.getByRole("button", { name: "Copy link" }));
    expect(await screen.findByText(COPIED_MESSAGE)).toBeDefined();
    expect(await navigator.clipboard.readText()).toBe(url);
  });

  it("makes a link without an end only when chosen", async () => {
    const { api, user } = setup(dialog);
    await user.click(screen.getByRole("button", { name: "Share Holiday" }));
    await user.click(
      await screen.findByRole("radio", { name: "Until someone turns it off" }),
    );
    await user.click(screen.getByRole("button", { name: "Create link" }));
    expect(api.createShare.mock.calls[0]?.[0].expiresInDays).toBeNull();
  });

  it("never shows an earlier link when it opens again", async () => {
    const { user } = setup(dialog);
    const share = screen.getByRole("button", { name: "Share Holiday" });
    await user.click(share);
    await user.click(
      await screen.findByRole("button", { name: "Create link" }),
    );
    await user.click(await screen.findByRole("button", { name: "Done" }));
    await user.click(share);
    expect(
      await screen.findByRole("button", { name: "Create link" }),
    ).toBeDefined();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("says so when the link was not made, or not copied", async () => {
    const { api, user } = setup(dialog);
    api.createShare.mockRejectedValueOnce(
      new ApiError(500, { code: "internal", serverMessage: "Oops." }),
    );
    await user.click(screen.getByRole("button", { name: "Share Holiday" }));
    await user.click(
      await screen.findByRole("button", { name: "Create link" }),
    );
    expect((await screen.findByRole("alert")).textContent).toBe(
      SHARE_FAILED_MESSAGE,
    );
    await user.click(screen.getByRole("button", { name: "Create link" }));
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(
      new Error("denied"),
    );
    await user.click(await screen.findByRole("button", { name: "Copy link" }));
    expect(await screen.findByText(COPY_FAILED_MESSAGE)).toBeDefined();
  });
});

describe("SharedLinksView", () => {
  it("lists links, and names the maker of other people's", async () => {
    setup(<SharedLinksView />);
    const mine = (await screen.findByText("Holiday")).closest("li");
    expect(mine?.textContent).toContain("Not opened yet.");
    expect(mine?.textContent).not.toContain("By ");
    expect(screen.getByText("plan.pdf").closest("li")?.textContent).toContain(
      "By Bob. Works until turned off. Last opened around",
    );
  });

  it("asks before it turns a link off, then loads the list again", async () => {
    const { api, user } = setup(<SharedLinksView />, "member");
    const button = await screen.findByRole("button", {
      name: "Turn off the link to Holiday",
    });
    await user.click(button);
    const box = await screen.findByRole("alertdialog", {
      name: "Turn off this link?",
    });
    expect(api.revokeShare).not.toHaveBeenCalled();
    api.listShares.mockResolvedValue({ links: [], nextCursor: null });
    await user.click(within(box).getByRole("button", { name: "Turn off" }));
    expect(
      await screen.findByText("The link to Holiday is off."),
    ).toBeDefined();
    expect(await screen.findByText(NO_LINKS_MESSAGE)).toBeDefined();
    expect(api.revokeShare).toHaveBeenCalledExactlyOnceWith(link.id);
  });

  it("says that a link still works when turning it off failed", async () => {
    const { api, user } = setup(<SharedLinksView />);
    api.revokeShare.mockRejectedValue(new ApiError(0, { failure: "network" }));
    await user.click(
      await screen.findByRole("button", {
        name: "Turn off the link to Holiday",
      }),
    );
    const box = await screen.findByRole("alertdialog");
    await user.click(within(box).getByRole("button", { name: "Turn off" }));
    expect((await within(box).findByRole("alert")).textContent).toBe(
      TURN_OFF_FAILED_MESSAGE,
    );
  });

  it("loads more, and offers to try again after a failure", async () => {
    const listShares = vi
      .fn(bothLinks)
      .mockRejectedValueOnce(
        new ApiError(403, { code: "forbidden", serverMessage: "No." }),
      )
      .mockResolvedValueOnce({ links: [link], nextCursor: link.id })
      .mockResolvedValueOnce({ links: [other], nextCursor: null });
    const { user } = setup(<SharedLinksView />, "owner", listShares);
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await user.click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findByText("plan.pdf")).toBeDefined();
    expect(listShares.mock.lastCall?.[0]).toBe(link.id);
  });
});

describe("linkDetail", () => {
  it("leaves out the maker of a person's own link", () => {
    expect(linkDetail(link, ALICE)).toMatch(
      /^Works until .+\. Not opened yet\.$/u,
    );
  });
});
