// @vitest-environment happy-dom
import type {
  ErrorCode,
  FileEntry,
  FolderListing,
  Me,
} from "@cheaperdrive/api";
import { QueryClient } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, type ApiClient } from "./api/client";
import { SignedInApp } from "./SignedInApp";

const HOME = "01938a6e-7a00-7000-8000-000000000002";
const CHILD = "01938a6e-7a00-7000-8000-000000000003";
const FILE = "01938a6e-7a00-7000-8000-000000000004";

const me: Me = {
  user: {
    id: "01938a6e-7a00-7000-8000-000000000001",
    email: "alice@example.com",
    displayName: "Alice",
    role: "owner",
  },
  homeFolder: { id: HOME, name: "alice" },
};

const fileEntry: FileEntry = {
  id: FILE,
  folderId: HOME,
  name: "notes.txt",
  size: 1500,
  mimeType: "text/plain",
  blake3: "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262",
  createdAt: 0,
  updatedAt: 0,
};

/** A listing page of the home folder. */
function homePage(overrides: Partial<FolderListing> = {}): FolderListing {
  return {
    folder: { id: HOME, name: "alice", parentId: null },
    breadcrumbs: [{ id: HOME, name: "alice" }],
    folders: [],
    files: [],
    nextCursor: null,
    ...overrides,
  };
}

/** The child folder's listing. */
const childPage: FolderListing = {
  folder: { id: CHILD, name: "Photos", parentId: HOME },
  breadcrumbs: [
    { id: HOME, name: "alice" },
    { id: CHILD, name: "Photos" },
  ],
  folders: [],
  files: [],
  nextCursor: null,
};

/** A fake API whose methods are vi.fn()s; unset calls reject. */
function fakeApi(pages: Record<string, FolderListing>) {
  const notFound = (): ApiError =>
    new ApiError(404, { code: "not_found", serverMessage: "Not found." });
  const api = {
    getFolder: vi.fn<ApiClient["getFolder"]>((id) => {
      const page = pages[id];
      return page === undefined
        ? Promise.reject(notFound())
        : Promise.resolve(page);
    }),
    createFolder: vi.fn<ApiClient["createFolder"]>(() =>
      Promise.reject(notFound()),
    ),
    createUpload: vi.fn(() => Promise.reject(notFound())),
    getUpload: vi.fn(() => Promise.reject(notFound())),
    completeUpload: vi.fn(() => Promise.reject(notFound())),
    cancelUpload: vi.fn(() => Promise.resolve()),
  } satisfies ApiClient;
  return api;
}

/** Renders the signed-in app at `path`. */
function renderApp(api: ApiClient, path = "/") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(
    <SignedInApp
      me={me}
      api={api}
      history={history}
      queryClient={queryClient}
      uploadDeps={{
        hash: () => new Promise<string>(() => undefined),
        sendPart: () => new Promise(() => undefined),
      }}
    />,
  );
  return { history, queryClient };
}

afterEach(() => {
  cleanup();
});

describe("the signed-in shell", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows who is signed in and the role in the header", async () => {
    renderApp(fakeApi({ [HOME]: homePage() }));
    const header = await screen.findByRole("banner");
    expect(header.textContent).toContain(
      "Signed in as Alice (alice@example.com)",
    );
    expect(within(header).getByRole("term").textContent).toBe("Role");
    expect(within(header).getByRole("definition").textContent).toBe("Owner");
  });

  it("has an account menu with the theme choice and Sign out", async () => {
    const user = userEvent.setup();
    renderApp(fakeApi({ [HOME]: homePage() }));
    const header = await screen.findByRole("banner");
    const button = within(header).getByRole("button", {
      name: "Account menu for Alice",
    });
    expect(button.querySelector('[aria-hidden="true"]')?.textContent).toBe("A");
    await user.click(button);
    const menu = await screen.findByRole("menu", {
      name: "Account menu for Alice",
    });
    expect(
      within(menu)
        .getAllByRole("menuitemradio")
        .map((item) => item.textContent),
    ).toEqual(["System", "Light", "Dark"]);
    expect(
      within(menu).getByRole("menuitem", { name: "Sign out" }),
    ).toBeDefined();
  });

  it("signs out with a full page load, not a route inside the app", async () => {
    const assign = vi
      .spyOn(window.location, "assign")
      .mockImplementation(() => undefined);
    const user = userEvent.setup();
    const { history } = renderApp(fakeApi({ [HOME]: homePage() }));
    await screen.findByRole("heading", { level: 1, name: "alice" });
    await user.click(
      screen.getByRole("button", { name: "Account menu for Alice" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    expect(assign).toHaveBeenCalledExactlyOnceWith("/cdn-cgi/access/logout");
    expect(history.location.pathname).toBe(`/folders/${HOME}`);
  });
});

describe("FolderView", () => {
  it("redirects / to the home folder and names it in the h1 and title", async () => {
    const api = fakeApi({ [HOME]: homePage() });
    const { history } = renderApp(api);
    expect(
      await screen.findByRole("heading", { level: 1, name: "alice" }),
    ).toBeDefined();
    expect(history.location.pathname).toBe(`/folders/${HOME}`);
    expect(document.title).toBe("alice - cheaperdrive");
    expect(api.getFolder).toHaveBeenCalledWith(HOME, null, expect.anything());
  });

  it("shows the empty state", async () => {
    renderApp(fakeApi({ [HOME]: homePage() }));
    expect(await screen.findByText("This folder is empty.")).toBeDefined();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("lists folders first, then files with a named Download link", async () => {
    renderApp(
      fakeApi({
        [HOME]: homePage({
          folders: [{ id: CHILD, name: "Photos", createdAt: 0, updatedAt: 0 }],
          files: [fileEntry],
        }),
      }),
    );
    const table = await screen.findByRole("table", {
      name: "Contents of alice",
    });
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((h) => h.textContent);
    expect(headers).toEqual(["Name", "Size", "Modified", "Actions"]);
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows[0]?.textContent).toContain("Photos");
    expect(
      within(table).getByRole("link", { name: "Photos" }).getAttribute("href"),
    ).toBe(`/folders/${CHILD}`);
    const download = within(table).getByRole("link", {
      name: "Download notes.txt",
    });
    expect(download.getAttribute("href")).toBe(`/api/files/${FILE}/raw`);
    expect(download.hasAttribute("download")).toBe(true);
    expect(rows[1]?.textContent).toContain("1.5 kB");
  });

  it("shows breadcrumbs with links to the ancestors", async () => {
    renderApp(
      fakeApi({ [HOME]: homePage(), [CHILD]: childPage }),
      `/folders/${CHILD}`,
    );
    await screen.findByRole("heading", { level: 1, name: "Photos" });
    const nav = screen.getByRole("navigation", { name: "Breadcrumbs" });
    const items = within(nav).getAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual(["alice", "Photos"]);
    expect(
      within(nav).getByRole("link", { name: "alice" }).getAttribute("href"),
    ).toBe(`/folders/${HOME}`);
    expect(
      within(items[1] ?? nav)
        .getByText("Photos")
        .getAttribute("aria-current"),
    ).toBe("page");
  });

  it("moves focus to the h1 when opening another folder", async () => {
    const user = userEvent.setup();
    renderApp(
      fakeApi({
        [HOME]: homePage({
          folders: [{ id: CHILD, name: "Photos", createdAt: 0, updatedAt: 0 }],
        }),
        [CHILD]: childPage,
      }),
    );
    await user.click(await screen.findByRole("link", { name: "Photos" }));
    const heading = await screen.findByRole("heading", {
      level: 1,
      name: "Photos",
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(heading);
    });
    expect(document.title).toBe("Photos - cheaperdrive");
  });

  it("loads the next page with Load more", async () => {
    const user = userEvent.setup();
    const api = fakeApi({});
    api.getFolder.mockImplementation((_id, cursor) =>
      Promise.resolve(
        cursor === null
          ? homePage({ files: [fileEntry], nextCursor: "page-2" })
          : homePage({
              files: [{ ...fileEntry, id: CHILD, name: "second.txt" }],
            }),
      ),
    );
    renderApp(api);
    const more = await screen.findByRole("button", { name: "Load more" });
    await user.click(more);
    expect(
      await screen.findByRole("link", { name: "Download second.txt" }),
    ).toBeDefined();
    expect(api.getFolder).toHaveBeenLastCalledWith(
      HOME,
      "page-2",
      expect.anything(),
    );
    expect(
      screen.getByRole("link", { name: "Download notes.txt" }),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("shows Folder not found for a 404, with a link home", async () => {
    renderApp(fakeApi({ [HOME]: homePage() }), `/folders/${CHILD}`);
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Folder not found",
      }),
    ).toBeDefined();
    expect(
      screen
        .getByRole("link", { name: "Go to your home folder" })
        .getAttribute("href"),
    ).toBe(`/folders/${HOME}`);
    await waitFor(() => {
      expect(document.title).toBe("Folder not found - cheaperdrive");
    });
  });

  it("shows Folder not found for an unknown path", async () => {
    renderApp(fakeApi({ [HOME]: homePage() }), "/no/such/page");
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Folder not found",
      }),
    ).toBeDefined();
  });

  it("queues picked files for upload into the current folder", async () => {
    const api = fakeApi({ [HOME]: homePage() });
    renderApp(api);
    await screen.findByRole("button", { name: "Upload files" });
    const input = document.querySelector('input[type="file"]');
    expect(input?.hasAttribute("multiple")).toBe(true);
    const picked = new File(["hi"], "hi.txt", { type: "text/plain" });
    if (input === null) throw new Error("no file input");
    act(() => {
      fireEvent.change(input, { target: { files: [picked] } });
    });
    const region = await screen.findByRole("region", { name: "Uploads" });
    expect(region.textContent).toContain("hi.txt");
    await waitFor(() => {
      expect(api.createUpload).toHaveBeenCalled();
    });
    expect(api.createUpload.mock.calls[0]).toBeDefined();
  });
});

describe("New folder", () => {
  /** Opens the dialog and returns its parts. */
  async function openDialog(api: ReturnType<typeof fakeApi>) {
    const user = userEvent.setup();
    renderApp(api);
    await user.click(await screen.findByRole("button", { name: "New folder" }));
    const dialog = await screen.findByRole("dialog", { name: "New folder" });
    const field = within(dialog).getByRole("textbox", { name: "Folder name" });
    return { user, dialog, field };
  }

  it("checks the name rules before sending", async () => {
    const api = fakeApi({ [HOME]: homePage() });
    const { user, dialog, field } = await openDialog(api);
    // Focus on the field is checked in the browser (e2e): happy-dom runs
    // React Aria's dialog focus differently.
    await user.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(dialog.textContent).toContain("Enter a name.");
    expect(field.getAttribute("aria-invalid")).toBe("true");

    await user.type(field, "a/b");
    expect(dialog.textContent).not.toContain("Enter a name.");
    await user.keyboard("{Enter}");
    expect(dialog.textContent).toContain("A name cannot contain /.");
    expect(api.createFolder).not.toHaveBeenCalled();
  });

  const serverErrors: [ErrorCode, number, string][] = [
    ["name_conflict", 409, "A folder or file with this name already exists."],
    ["invalid_name", 400, "This name is not allowed."],
  ];
  it.each(serverErrors)(
    "shows the server's %s message on the field",
    async (code, status, message) => {
      const api = fakeApi({ [HOME]: homePage() });
      api.createFolder.mockRejectedValue(
        new ApiError(status, { code, serverMessage: message }),
      );
      const { user, dialog, field } = await openDialog(api);
      await user.type(field, "Photos{Enter}");
      await waitFor(() => {
        expect(dialog.textContent).toContain(message);
      });
      expect(field.getAttribute("aria-invalid")).toBe("true");
    },
  );

  it("shows a generic message for other failures", async () => {
    const api = fakeApi({ [HOME]: homePage() });
    api.createFolder.mockRejectedValue(
      new ApiError(500, { code: "internal", serverMessage: "secret details" }),
    );
    const { user, dialog, field } = await openDialog(api);
    await user.type(field, "Photos{Enter}");
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toBe(
      "The folder could not be created. Try again.",
    );
    expect(dialog.textContent).not.toContain("secret details");
  });

  it("creates the folder, refreshes the listing and closes", async () => {
    const api = fakeApi({ [HOME]: homePage() });
    api.createFolder.mockResolvedValue({
      id: CHILD,
      parentId: HOME,
      name: "Photos",
      createdAt: 0,
      updatedAt: 0,
    });
    const { user, field } = await openDialog(api);
    const loadsBefore = api.getFolder.mock.calls.length;
    await user.type(field, "Photos{Enter}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(api.createFolder).toHaveBeenCalledWith({
      parentId: HOME,
      name: "Photos",
    });
    await waitFor(() => {
      expect(api.getFolder.mock.calls.length).toBeGreaterThan(loadsBefore);
    });
  });

  it("closes with Cancel without sending", async () => {
    const api = fakeApi({ [HOME]: homePage() });
    const { user, dialog } = await openDialog(api);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(api.createFolder).not.toHaveBeenCalled();
  });
});
