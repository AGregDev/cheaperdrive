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
import { unusedApi } from "./api/unusedApi";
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
    ...unusedApi,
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
    createShare: vi.fn(() => Promise.reject(notFound())),
    listShares: vi.fn(() => Promise.reject(notFound())),
    revokeShare: vi.fn(() => Promise.reject(notFound())),
    getStorageSettings: vi.fn(() => Promise.reject(notFound())),
    testStorage: vi.fn(() => Promise.reject(notFound())),
    saveStorage: vi.fn(() => Promise.reject(notFound())),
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
    expect(header.textContent).toContain("Signed in as Alice");
    expect(within(header).getByText("Owner").textContent).toBe("Role: Owner");
    expect(header.textContent).not.toContain("(");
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

  it("puts Upload files, then New folder, in the Folder actions group", async () => {
    renderApp(fakeApi({ [HOME]: homePage({ files: [fileEntry] }) }));
    const actions = await screen.findByRole("group", {
      name: "Folder actions",
    });
    expect(
      within(actions)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Upload files", "New folder"]);
  });

  it("shows the empty state with its own Upload files action", async () => {
    renderApp(fakeApi({ [HOME]: homePage() }));
    expect(
      await screen.findByRole("heading", {
        level: 2,
        name: "This folder is empty",
      }),
    ).toBeDefined();
    expect(
      screen.getByText("Add photos and documents, or drop them here."),
    ).toBeDefined();
    expect(screen.queryByRole("table")).toBeNull();
    // The toolbar's button and the empty state's.
    expect(
      screen.getAllByRole("button", { name: "Upload files" }),
    ).toHaveLength(2);
    // The empty state already says files can be dropped.
    expect(screen.queryByText(/^Drop files here/u)).toBeNull();
  });

  it("moves focus from the empty state to the toolbar's Upload files when the first file arrives", async () => {
    const api = fakeApi({ [HOME]: homePage() });
    const { queryClient } = renderApp(api);
    const actions = await screen.findByRole("group", {
      name: "Folder actions",
    });
    const toolbarUpload = within(actions).getByRole("button", {
      name: "Upload files",
    });
    const emptyUpload = screen
      .getAllByRole("button", { name: "Upload files" })
      .find((button) => button !== toolbarUpload);
    if (emptyUpload === undefined) throw new Error("no empty-state button");
    act(() => {
      emptyUpload.focus();
    });
    expect(document.activeElement).toBe(emptyUpload);

    // The upload is stored and the listing refreshed: the table replaces
    // the empty state, and its button with it.
    api.getFolder.mockResolvedValue(homePage({ files: [fileEntry] }));
    await act(() => queryClient.invalidateQueries());
    await screen.findByRole("table", { name: "Contents of alice" });
    expect(emptyUpload.isConnected).toBe(false);
    await waitFor(() => {
      expect(document.activeElement).toBe(toolbarUpload);
    });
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
    expect(headers).toEqual(["Select", "Name", "Size", "Modified", "Actions"]);
    const [folderRow, fileRow] = within(table).getAllByRole("row").slice(1);
    if (folderRow === undefined || fileRow === undefined) {
      throw new Error("expected two rows");
    }
    expect(within(folderRow).getByRole("rowheader").textContent).toBe("Photos");
    expect(folderRow.textContent).toContain("Folder");
    expect(
      within(table).getByRole("link", { name: "Photos" }).getAttribute("href"),
    ).toBe(`/folders/${CHILD}`);
    // Folders have no Download link; their tab edge is decoration only.
    expect(within(folderRow).queryAllByRole("link")).toHaveLength(1);
    expect(
      folderRow
        .querySelector(".cd-file-table__tint")
        ?.getAttribute("aria-hidden"),
    ).toBe("true");
    expect(fileRow.querySelector(".cd-file-table__tint")).toBeNull();

    expect(within(fileRow).getByRole("rowheader").textContent).toBe(
      "notes.txt",
    );
    const download = within(fileRow).getByRole("link", {
      name: "Download notes.txt",
    });
    expect(download.getAttribute("href")).toBe(`/api/files/${FILE}/raw`);
    expect(download.hasAttribute("download")).toBe(true);
    expect(fileRow.textContent).toContain("1.5 kB");
  });

  it("shows the drop hint and names the drop zone after the folder", async () => {
    renderApp(fakeApi({ [HOME]: homePage({ files: [fileEntry] }) }));
    expect(
      await screen.findByText("Drop files here to upload them to alice."),
    ).toBeDefined();
    expect(
      document.querySelector(
        '[aria-label="Drop or paste files to upload them to alice"]',
      ),
    ).not.toBeNull();
  });

  it("shows the folder tabs, with links to the ancestors and the current one marked", async () => {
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
    const current = within(items[1] ?? nav)
      .getByText("Photos")
      .closest("[aria-current]");
    expect(current?.getAttribute("aria-current")).toBe("page");
    expect(current?.hasAttribute("href")).toBe(false);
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

  it("loads the next page with Load more and focuses its first row", async () => {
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
    const second = await screen.findByRole("link", {
      name: "Download second.txt",
    });
    expect(api.getFolder).toHaveBeenLastCalledWith(
      HOME,
      "page-2",
      expect.anything(),
    );
    expect(
      screen.getByRole("link", { name: "Download notes.txt" }),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(second);
    });
  });

  it("shows Opening folder while the folder loads", async () => {
    const api = fakeApi({});
    api.getFolder.mockImplementation(
      () => new Promise<FolderListing>(() => undefined),
    );
    renderApp(api);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Opening folder" }),
    ).toBeDefined();
    expect(screen.getByText("Loading the folder…").getAttribute("role")).toBe(
      "status",
    );
  });

  it("shows Folder not loaded, and Try again loads the folder", async () => {
    const user = userEvent.setup();
    const api = fakeApi({ [HOME]: homePage() });
    api.getFolder.mockRejectedValueOnce(
      new ApiError(403, { code: "forbidden", serverMessage: "No." }),
    );
    renderApp(api);
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Folder not loaded",
      }),
    ).toBeDefined();
    expect(screen.getByRole("main").textContent).toContain(
      "cheaperdrive could not load this folder.",
    );
    await waitFor(() => {
      expect(document.title).toBe("Folder not loaded - cheaperdrive");
    });
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "alice" }),
    ).toBeDefined();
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
    const actions = await screen.findByRole("group", {
      name: "Folder actions",
    });
    expect(
      within(actions).getByRole("button", { name: "Upload files" }),
    ).toBeDefined();
    const input = actions.querySelector('input[type="file"]');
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

  it("opens a dialog with the name field, then Cancel and Create", async () => {
    const api = fakeApi({ [HOME]: homePage() });
    const { dialog, field } = await openDialog(api);
    expect(
      within(dialog).getByRole("heading", { name: "New folder" }),
    ).toBeDefined();
    expect(field.getAttribute("aria-invalid")).toBeNull();
    expect(
      within(dialog)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Cancel", "Create"]);
  });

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
    expect(field.getAttribute("aria-invalid")).toBeNull();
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
      expect(within(dialog).queryByRole("alert")).toBeNull();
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
