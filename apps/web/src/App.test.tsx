// @vitest-environment happy-dom
import type { Me } from "@cheaperdrive/api";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { THEME_STORAGE_KEY } from "./design/theme";
import { SIGN_OUT_URL } from "./me";
import {
  ACCESS_GUIDE_URL,
  documentTitle,
  initials,
  roleLabel,
  Screen,
  screenHeading,
  type ShellState,
  SiteHeader,
} from "./screens";

// The signed-in app's chunk fails to load, as after a deploy replaced it.
vi.mock("./SignedInApp", () => {
  throw new Error("Failed to fetch dynamically imported module");
});

const me: Me = {
  user: {
    id: "01938a6e-7a00-7000-8000-000000000001",
    email: "bob@example.com",
    displayName: "Bob Stone",
    role: "member",
  },
  homeFolder: { id: "01938a6e-7a00-7000-8000-000000000002", name: "bob" },
};

const allStates: ShellState[] = [
  { kind: "loading" },
  { kind: "unauthenticated" },
  { kind: "disabled" },
  { kind: "forbidden" },
  { kind: "not-configured" },
  { kind: "error", reason: "network" },
];

/** Renders one screen to HTML, with a no-op retry. */
function renderHtml(state: ShellState): string {
  return renderToString(
    <Screen state={state} onRetry={() => undefined} focusHeading={false} />,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
});

describe("App", () => {
  it("starts on the loading screen with a polite status message", () => {
    const html = renderToString(<App />);
    expect(html).toContain("<header");
    expect(html).toContain("<main>");
    expect(html).toContain('role="status"');
  });

  it("shows the error screen, not a blank page, when the signed-in app fails to load", async () => {
    // React logs the caught error; keep the test output clean.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(me));
    const reload = vi
      .spyOn(window.location, "reload")
      .mockImplementation(() => undefined);
    const user = userEvent.setup();
    render(<App />);
    const heading = await screen.findByRole("heading", {
      level: 1,
      name: screenHeading({ kind: "error", reason: "network" }),
    });
    expect(document.activeElement).toBe(heading);
    expect(document.title).toBe("Something went wrong - cheaperdrive");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    // A new deploy needs a fresh index.html: a full reload, not a re-render.
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe("Screen", () => {
  it.each(allStates)(
    "renders a header, a main and exactly one h1 for $kind",
    (state) => {
      const html = renderHtml(state);
      expect(html).toContain("<header");
      expect(html).toContain("<main>");
      expect(html.match(/<h1/g)).toHaveLength(1);
      expect(html).toContain(screenHeading(state));
    },
  );

  it.each(allStates)(
    "puts the heading and body on a sheet for $kind",
    (state) => {
      render(
        <Screen state={state} onRetry={() => undefined} focusHeading={false} />,
      );
      const heading = screen.getByRole("heading", { level: 1 });
      const sheet = heading.closest(".cd-sheet");
      expect(sheet).not.toBeNull();
      expect(screen.getByRole("main").contains(sheet)).toBe(true);
    },
  );

  it("offers a reload when the sign-in is missing, as the primary button", () => {
    render(
      <Screen
        state={{ kind: "unauthenticated" }}
        onRetry={() => undefined}
        focusHeading={false}
      />,
    );
    const reload = screen.getByRole("button", { name: "Reload the page" });
    expect(reload.classList.contains("cd-button--primary")).toBe(true);
  });

  it("sends a disabled member to the family owner", () => {
    expect(renderHtml({ kind: "disabled" })).toContain(
      "Ask the family owner to turn your account back on.",
    );
  });

  it("offers a sign-out link on forbidden", () => {
    render(
      <Screen
        state={{ kind: "forbidden" }}
        onRetry={() => undefined}
        focusHeading={false}
      />,
    );
    expect(
      screen.getByRole("link", { name: "Sign out" }).getAttribute("href"),
    ).toBe(SIGN_OUT_URL);
  });

  it("links the owner to the Access setup guide inside the sentence", () => {
    render(
      <Screen
        state={{ kind: "not-configured" }}
        onRetry={() => undefined}
        focusHeading={false}
      />,
    );
    const link = screen.getByRole("link", {
      name: "Cloudflare Access setup guide",
    });
    expect(link.getAttribute("href")).toBe(ACCESS_GUIDE_URL);
    expect(link.parentElement?.textContent).toBe(
      "If you are the owner, follow the Cloudflare Access setup guide. If you are not, let the family owner know.",
    );
  });

  it("offers Try again on errors, as the primary button that retries", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    render(
      <Screen
        state={{ kind: "error", reason: "invalid-body" }}
        onRetry={onRetry}
        focusHeading={false}
      />,
    );
    const retry = screen.getByRole("button", { name: "Try again" });
    expect(retry.classList.contains("cd-button--primary")).toBe(true);
    await user.click(retry);
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("moves focus to the heading on request", () => {
    render(
      <Screen
        state={{ kind: "disabled" }}
        onRetry={() => undefined}
        focusHeading
      />,
    );
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { level: 1 }),
    );
  });

  it("never shows the account menu before sign-in", () => {
    for (const state of allStates) {
      const html = renderHtml(state);
      expect(html).not.toContain("Account menu for");
      expect(html).not.toContain("Signed in as");
    }
  });
});

describe("SiteHeader", () => {
  it("shows the wordmark, then the name above the role", () => {
    render(<SiteHeader me={me} />);
    const header = screen.getByRole("banner");
    expect(within(header).getByText("cheaperdrive").tagName).toBe("P");
    const name = within(header).getByText("Bob Stone");
    expect(name.textContent).toBe("Signed in as Bob Stone");
    const role = within(header).getByText("Member");
    expect(role.textContent).toBe("Role: Member");
    // Name above role, in one block.
    expect(name.parentElement).toBe(role.parentElement);
    expect(name.nextElementSibling).toBe(role);
    // No "(email)" after the name any more.
    expect(header.textContent).not.toContain("(");
  });

  it("shows Owner for the owner", () => {
    const owner: Me = { ...me, user: { ...me.user, role: "owner" } };
    render(<SiteHeader me={owner} />);
    expect(screen.getByText("Owner").textContent).toBe("Role: Owner");
  });

  it("names the account button after the person and hides the initials from it", () => {
    render(<SiteHeader me={me} />);
    const button = screen.getByRole("button", {
      name: "Account menu for Bob Stone",
    });
    const shown = button.querySelector('[aria-hidden="true"]');
    expect(shown?.textContent).toBe("BS");
    expect(button.getAttribute("aria-haspopup")).toBe("true");
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });

  it("describes the account button with the email", () => {
    render(<SiteHeader me={me} />);
    expect(
      screen.getByRole("button", {
        name: "Account menu for Bob Stone",
        description: "bob@example.com",
      }),
    ).toBeDefined();
  });

  it("shows the name, email and role as plain text above the menu items", async () => {
    const user = userEvent.setup();
    render(<SiteHeader me={me} />);
    await user.click(
      screen.getByRole("button", { name: "Account menu for Bob Stone" }),
    );
    const menu = await screen.findByRole("menu");
    const popover = menu.closest(".cd-menu-popover");
    expect(popover).not.toBeNull();
    const header = popover?.querySelector(".cd-menu-popover__header");
    expect(header?.textContent).toBe("Bob Stonebob@example.comMember");
    // Plain text before the menu, not one of its items or groups.
    expect(
      header?.compareDocumentPosition(menu) ===
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(true);
    expect(menu.contains(header ?? null)).toBe(false);
    expect(header?.querySelector("button, a, [tabindex]")).toBeNull();
    expect(
      within(menu)
        .getAllByRole("menuitemradio")
        .concat(within(menu).getAllByRole("menuitem")),
    ).toHaveLength(7);
  });

  it("opens a menu with the theme choice and Sign out", async () => {
    const user = userEvent.setup();
    render(<SiteHeader me={me} />);
    const button = screen.getByRole("button", {
      name: "Account menu for Bob Stone",
    });
    await user.click(button);
    const menu = await screen.findByRole("menu", {
      name: "Account menu for Bob Stone",
    });
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const theme = within(menu).getByRole("group", { name: "Theme" });
    expect(
      within(theme)
        .getAllByRole("menuitemradio")
        .map((item) => item.textContent),
    ).toEqual(["System", "Light", "Dark"]);
    expect(
      within(theme)
        .getByRole("menuitemradio", { name: "System" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(within(menu).getAllByRole("separator")).toHaveLength(2);
    expect(
      within(menu)
        .getByRole("menuitem", { name: "Shared links" })
        .getAttribute("href"),
    ).toBe("/settings/shared-links");
    expect(
      within(menu).getByRole("menuitem", { name: "PCs" }).getAttribute("href"),
    ).toBe("/settings/pcs");
    const signOut = within(menu).getByRole("menuitem", { name: "Sign out" });
    // An action, not a link: the router would take a link inside the app.
    expect(signOut.hasAttribute("href")).toBe(false);
  });

  it("shows the stored theme as chosen", async () => {
    localStorage.setItem(THEME_STORAGE_KEY, "light");
    const user = userEvent.setup();
    render(<SiteHeader me={me} />);
    await user.click(
      screen.getByRole("button", { name: "Account menu for Bob Stone" }),
    );
    const light = await screen.findByRole("menuitemradio", { name: "Light" });
    expect(light.getAttribute("aria-checked")).toBe("true");
  });

  it("saves the chosen theme and applies it to the page", async () => {
    const user = userEvent.setup();
    render(<SiteHeader me={me} />);
    const button = screen.getByRole("button", {
      name: "Account menu for Bob Stone",
    });
    await user.click(button);
    await user.click(
      await screen.findByRole("menuitemradio", { name: "Dark" }),
    );
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");

    await user.click(button);
    const dark = await screen.findByRole("menuitemradio", { name: "Dark" });
    expect(dark.getAttribute("aria-checked")).toBe("true");
    await user.click(screen.getByRole("menuitemradio", { name: "System" }));
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it("signs out with a full page load of the Access logout URL", async () => {
    const assign = vi
      .spyOn(window.location, "assign")
      .mockImplementation(() => undefined);
    const user = userEvent.setup();
    render(<SiteHeader me={me} />);
    await user.click(
      screen.getByRole("button", { name: "Account menu for Bob Stone" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    expect(assign).toHaveBeenCalledExactlyOnceWith(SIGN_OUT_URL);
  });

  it("shows only the product name before sign-in", () => {
    render(<SiteHeader />);
    const header = screen.getByRole("banner");
    expect(header.textContent).toBe("cheaperdrive");
    expect(within(header).queryByRole("button")).toBeNull();
  });
});

describe("initials", () => {
  it("takes the first letters of the first and last words", () => {
    expect(initials("Sam Rivera", "sam@example.com")).toBe("SR");
    expect(initials("Ana María López", "ana@example.com")).toBe("AL");
  });

  it("uppercases them", () => {
    expect(initials("sam rivera", "sam@example.com")).toBe("SR");
    expect(initials("élodie", "elodie@example.com")).toBe("É");
  });

  it("gives one letter for a one-word name", () => {
    expect(initials("Bob", "bob@example.com")).toBe("B");
  });

  it("ignores extra spaces around and between words", () => {
    expect(initials("  Sam   Rivera  ", "sam@example.com")).toBe("SR");
  });

  it("keeps a letter with a combining accent whole", () => {
    expect(initials("Émile Zola", "emile@example.com")).toBe("ÉZ");
  });

  it("falls back to the email's first letter when the name is blank", () => {
    expect(initials("", "kim@example.com")).toBe("K");
    expect(initials("   ", "kim@example.com")).toBe("K");
  });
});

describe("documentTitle", () => {
  it("is the product name when loading", () => {
    expect(documentTitle({ kind: "loading" })).toBe("cheaperdrive");
  });

  it("names the problem first on error screens", () => {
    expect(documentTitle({ kind: "disabled" })).toBe(
      "Your account is turned off - cheaperdrive",
    );
  });
});

describe("roleLabel", () => {
  it("capitalises the role", () => {
    expect(roleLabel("owner")).toBe("Owner");
    expect(roleLabel("member")).toBe("Member");
  });
});
