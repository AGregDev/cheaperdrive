// @vitest-environment happy-dom
import type { Me } from "@cheaperdrive/api";
import type { ReactNode } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiClient } from "../api/client";
import { unusedApi } from "../api/unusedApi";
import { AppServicesContext } from "../context";
import { UploadQueue } from "../uploads/queue";
import { NOT_FOUND_HEADING, NotFoundPage, NotFoundView } from "./NotFoundView";

const HOME = "01938a6e-7a00-7000-8000-000000000002";

const me: Me = {
  user: {
    id: "01938a6e-7a00-7000-8000-000000000001",
    email: "alice@example.com",
    displayName: "Alice",
    role: "owner",
  },
  homeFolder: { id: HOME, name: "alice" },
};

afterEach(() => {
  cleanup();
});

/** Renders `children` with the services the view reads. */
function renderWithServices(children: ReactNode): void {
  const reject = (): Promise<never> => Promise.reject(new Error("unused"));
  const api = {
    ...unusedApi,
    getFolder: vi.fn<ApiClient["getFolder"]>(reject),
    createFolder: vi.fn<ApiClient["createFolder"]>(reject),
    createUpload: vi.fn(reject),
    getUpload: vi.fn(reject),
    completeUpload: vi.fn(reject),
    cancelUpload: vi.fn(() => Promise.resolve()),
    createShare: vi.fn(reject),
    listShares: vi.fn(reject),
    revokeShare: vi.fn(reject),
    getStorageSettings: vi.fn(reject),
    testStorage: vi.fn(reject),
    saveStorage: vi.fn(reject),
  } satisfies ApiClient;
  const uploads = new UploadQueue({
    api,
    hash: () => new Promise<string>(() => undefined),
    sendPart: () => new Promise(() => undefined),
  });
  render(
    <AppServicesContext value={{ me, api, uploads, focusFirstHeading: false }}>
      {children}
    </AppServicesContext>,
  );
}

describe("NotFoundView", () => {
  it("stands on folder tabs: the home folder, then the current Not found tab", () => {
    renderWithServices(<NotFoundView headingRef={{ current: null }} />);
    const tabs = screen.getByRole("navigation", { name: "Breadcrumbs" });
    const home = within(tabs).getByRole("link", { name: "alice" });
    expect(home.getAttribute("href")).toBe(`/folders/${HOME}`);
    // The current tab goes nowhere: aria-current, no href.
    const current = within(tabs)
      .getByText("Not found")
      .closest("[aria-current]");
    expect(current?.getAttribute("aria-current")).toBe("page");
    expect(current?.getAttribute("href")).toBeNull();
    expect(within(tabs).getAllByRole("listitem")).toHaveLength(2);
  });

  it("keeps the heading, the sentence and the link home", () => {
    renderWithServices(<NotFoundView headingRef={{ current: null }} />);
    expect(
      screen.getByRole("heading", { level: 1, name: NOT_FOUND_HEADING }),
    ).toBeDefined();
    expect(
      screen.getByText("This folder does not exist, or you cannot open it."),
    ).toBeDefined();
    expect(
      screen
        .getByRole("link", { name: "Go to your home folder" })
        .getAttribute("href"),
    ).toBe(`/folders/${HOME}`);
  });

  it("sets the document title", () => {
    renderWithServices(<NotFoundPage pageKey="/no/such/page" />);
    expect(document.title).toBe("Folder not found - cheaperdrive");
  });
});
