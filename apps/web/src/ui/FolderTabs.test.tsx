// @vitest-environment happy-dom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import {
  collapsePath,
  type FolderCrumb,
  FolderTabs,
  MORE_FOLDERS_LABEL,
  tintFor,
} from "./FolderTabs";
import { tintClass } from "./tint";

afterEach(() => {
  cleanup();
});

/**
 * A path of folders named after the given names.
 * @param names Folder names from the top.
 */
function pathOf(...names: string[]): FolderCrumb[] {
  return names.map((name, i) => ({
    id: `folder-${String(i)}`,
    name,
    href: `/folders/folder-${String(i)}`,
  }));
}

describe("collapsePath", () => {
  it("keeps every folder up to three levels", () => {
    for (const path of [
      pathOf("Home"),
      pathOf("Home", "Family photos"),
      pathOf("Home", "Family photos", "Grandma’s 80th"),
    ]) {
      expect(collapsePath(path)).toEqual(
        path.map((crumb) => ({ kind: "folder", crumb })),
      );
    }
    expect(collapsePath([])).toEqual([]);
  });

  it("collapses the middle of a longer path, keeping the first and the last two", () => {
    const path = pathOf(
      "Home",
      "Family photos",
      "2026",
      "Grandma’s 80th",
      "Cake",
    );
    const [home, photos, year, party, cake] = path;
    expect(collapsePath(path)).toEqual([
      { kind: "folder", crumb: home },
      { kind: "more", hidden: [photos, year] },
      { kind: "folder", crumb: party },
      { kind: "folder", crumb: cake },
    ]);
  });

  it("collapses one middle folder at four levels", () => {
    const path = pathOf("Home", "Family photos", "Grandma’s 80th", "Cake");
    const items = collapsePath(path);
    expect(items.map((item) => item.kind)).toEqual([
      "folder",
      "more",
      "folder",
      "folder",
    ]);
    expect(items[1]).toEqual({ kind: "more", hidden: [path[1]] });
  });
});

describe("FolderTabs", () => {
  it("is a breadcrumb landmark whose last tab is the current page", () => {
    render(<FolderTabs path={pathOf("Home", "Family photos")} />);
    const nav = screen.getByRole("navigation", { name: "Breadcrumbs" });
    const home = within(nav).getByRole("link", { name: "Home" });
    expect(home.getAttribute("href")).toBe("/folders/folder-0");
    expect(home.getAttribute("aria-current")).toBeNull();
    const current = within(nav)
      .getByText("Family photos")
      .closest("[aria-current]");
    expect(current?.getAttribute("aria-current")).toBe("page");
    expect(current?.getAttribute("href")).toBeNull();
  });

  it("gives each tab its folder's tint", () => {
    const path = pathOf("Home", "Family photos");
    const { container } = render(<FolderTabs path={path} />);
    const items = container.querySelectorAll("li");
    path.forEach((crumb, i) => {
      expect(items[i]?.classList.contains(tintClass(tintFor(crumb.id)))).toBe(
        true,
      );
    });
  });

  it("uses a given tint instead of the hashed one", () => {
    const { container } = render(
      <FolderTabs
        path={[{ id: "x", name: "Scans", href: "/s", tint: "butter" }]}
      />,
    );
    expect(
      container.querySelector("li")?.classList.contains("cd-tint--butter"),
    ).toBe(true);
  });

  it("keeps the full name of a long folder as the accessible name", () => {
    const long = "Grandma’s 80th birthday party at the lake house, summer 2026";
    render(<FolderTabs path={pathOf("Home", long, "Cake")} />);
    expect(screen.getByRole("link", { name: long })).toBeDefined();
  });

  it("collapses the middle folders into a More folders menu with their full names", async () => {
    const user = userEvent.setup();
    const path = pathOf(
      "Home",
      "Family photos",
      "2026",
      "Grandma’s 80th",
      "Cake",
    );
    render(<FolderTabs path={path} />);
    const nav = screen.getByRole("navigation", { name: "Breadcrumbs" });
    expect(
      within(nav).queryByRole("link", { name: "Family photos" }),
    ).toBeNull();
    expect(within(nav).getByRole("link", { name: "Home" })).toBeDefined();
    expect(
      within(nav).getByRole("link", { name: "Grandma’s 80th" }),
    ).toBeDefined();

    const more = within(nav).getByRole("button", { name: MORE_FOLDERS_LABEL });
    more.focus();
    await user.keyboard("{Enter}");
    const menu = await screen.findByRole("menu", { name: MORE_FOLDERS_LABEL });
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Family photos",
      "2026",
    ]);
    expect(items[0]?.getAttribute("href")).toBe("/folders/folder-1");
  });
});
