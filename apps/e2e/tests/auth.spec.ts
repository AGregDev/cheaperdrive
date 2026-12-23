import { expect, type Locator, type Page, test } from "@playwright/test";
import { E2E_EMAIL, E2E_HOME_FOLDER } from "../e2e-user";
import { expectNoAxeViolations } from "./axe";

// The error codes these tests send, from the API contract in
// packages/api/src/index.ts (apps/e2e does not depend on @cheaperdrive/api).
type ErrorCode =
  | "unauthenticated"
  | "account_disabled"
  | "forbidden"
  | "access_not_configured"
  | "internal";

/** Answers `GET /api/me` with a documented error body instead of the Worker. */
async function fulfillMeWithError(
  page: Page,
  status: number,
  code: ErrorCode,
): Promise<void> {
  await page.route("**/api/me", (route) =>
    route.fulfill({
      status,
      json: { error: { code, message: "Set by the e2e test." } },
    }),
  );
}

/** The account menu button in the header; its name ends with the display name. */
function accountButton(page: Page): Locator {
  return page
    .getByRole("banner")
    .getByRole("button", { name: /^Account menu for / });
}

/** The theme choice key in localStorage (THEME_STORAGE_KEY in the web app). */
const THEME_STORAGE_KEY = "cheaperdrive.theme";

test.describe("signed in through the local dev identity", () => {
  test("shows the test user as the owner in the header, in their home folder", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { level: 1, name: E2E_HOME_FOLDER }),
    ).toBeVisible();
    // The display name is the Worker's choice; the email is fixed.
    const header = page.getByRole("banner");
    const identity = header.locator(".shell-identity");
    await expect(identity).toBeVisible();
    await expect(identity).toContainText(/^Signed in as /);
    await expect(header.getByText(/^Role: Owner$/)).toBeVisible();
    // The email is not in the header line; the account menu shows it.
    await expect(identity).not.toContainText(E2E_EMAIL);
    await expect(page).toHaveTitle(`${E2E_HOME_FOLDER} - cheaperdrive`);

    await accountButton(page).click();
    const menu = page.getByRole("menu");
    const popover = page.locator(".cd-menu-popover");
    await expect(popover.getByText(E2E_EMAIL, { exact: true })).toBeVisible();
    await expect(popover.getByText("Owner", { exact: true })).toBeVisible();
    await expect(menu.getByRole("menuitemradio")).toHaveText([
      "System",
      "Light",
      "Dark",
    ]);
    await expect(
      menu.getByRole("menuitem", { name: "Sign out" }),
    ).toBeVisible();
  });

  test("the account menu's identity header is not a stop for the arrow keys", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { level: 1, name: E2E_HOME_FOLDER }),
    ).toBeVisible();
    await accountButton(page).focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu");
    const items = menu.getByRole("menuitemradio");
    await expect(items.nth(0)).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(items.nth(2)).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(
      menu.getByRole("menuitem", { name: "Shared links" }),
    ).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitem", { name: "PCs" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitem", { name: "Trash" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitem", { name: "Storage" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(
      menu.getByRole("menuitem", { name: "Sign out" }),
    ).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await expect(items.nth(0)).toBeFocused();
  });

  test("Sign out in the account menu loads the Access logout page", async ({
    page,
  }) => {
    // Stands in for Cloudflare Access, which the local Worker does not run.
    await page.route("**/cdn-cgi/access/logout", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html",
        body: "<!doctype html><title>Signed out</title><p>Signed out</p>",
      }),
    );
    await page.goto("/");
    await accountButton(page).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/cdn-cgi\/access\/logout$/u);
    // A full page load: the app is gone, not routed to "Folder not found".
    await expect(page).toHaveTitle("Signed out");
  });

  test("the account menu works by keyboard alone and switches to the dark theme", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { level: 1, name: E2E_HOME_FOLDER }),
    ).toBeVisible();
    const account = accountButton(page);
    await account.focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(menu.locator(":focus")).toHaveAttribute("role", /^menuitem/u);

    // Down from System, the first item, to Dark.
    await expect(
      menu.getByRole("menuitemradio", { name: "System" }),
    ).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    const dark = menu.getByRole("menuitemradio", { name: "Dark" });
    await expect(dark).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(menu).toHaveCount(0);
    await expect(account).toBeFocused();

    await page.keyboard.press("Enter");
    await expect(dark).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    // Focus comes back once the popover has left, after its exit animation.
    await expect(menu).toHaveCount(0);
    await expect(account).toBeFocused();

    // The choice outlives a reload.
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });

  for (const theme of ["light", "dark"]) {
    test(`the signed-in folder page has no WCAG 2.2 AA violations in the ${theme} theme`, async ({
      page,
    }) => {
      await page.addInitScript({
        content: `localStorage.setItem(${JSON.stringify(THEME_STORAGE_KEY)}, ${JSON.stringify(theme)});`,
      });
      await page.goto("/");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(accountButton(page)).toBeVisible();
      await expect(
        page.getByRole("heading", { level: 1, name: E2E_HOME_FOLDER }),
      ).toBeVisible();
      await expectNoAxeViolations(page);
    });
  }

  test("the header wraps a long name and email at 320 px without sideways scrolling", async ({
    page,
  }) => {
    const me = {
      user: {
        id: "01938a6e-7a00-7000-8000-000000000001",
        email: "maximiliana.wolfeschlegelsteinhausen@example.com",
        displayName: "Maximiliana Wolfeschlegelsteinhausen",
        role: "member",
      },
      homeFolder: { id: "01938a6e-7a00-7000-8000-000000000002", name: "max" },
    };
    await page.route("**/api/me", (route) =>
      route.fulfill({ status: 200, json: me }),
    );
    await page.route(`**/api/folders/${me.homeFolder.id}`, (route) =>
      route.fulfill({
        status: 200,
        json: {
          folder: { id: me.homeFolder.id, name: "max", parentId: null },
          breadcrumbs: [{ id: me.homeFolder.id, name: "max" }],
          folders: [],
          files: [],
          nextCursor: null,
        },
      }),
    );
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { level: 1, name: "max" }),
    ).toBeVisible();
    await expect(page.getByRole("banner")).toContainText(
      `Signed in as ${me.user.displayName}`,
    );
    await expect(accountButton(page)).toBeInViewport();
    const overflow: unknown = await page.evaluate(
      "document.documentElement.scrollWidth - document.documentElement.clientWidth",
    );
    expect(overflow).toBe(0);
  });

  test("the header is one row at 390 px: the identity block is level with the account button", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { level: 1, name: E2E_HOME_FOLDER }),
    ).toBeVisible();
    const header = page.getByRole("banner");
    const identity = header.locator(".shell-identity");
    await expect(identity).toBeVisible();
    await expect(header.getByText(/^Role: Owner$/)).toBeVisible();
    const wordmark = await header.getByText("cheaperdrive").boundingBox();
    const who = await identity.boundingBox();
    const button = await accountButton(page).boundingBox();
    expect(wordmark).not.toBeNull();
    expect(who).not.toBeNull();
    expect(button).not.toBeNull();
    if (wordmark === null || who === null || button === null) return;
    // One row: the block lies within the button's height band, and its
    // centre is level with the button's centre (a few pixels' slack).
    expect(who.y).toBeGreaterThanOrEqual(button.y - 4);
    expect(who.y + who.height).toBeLessThanOrEqual(
      button.y + button.height + 4,
    );
    const whoMid = who.y + who.height / 2;
    const buttonMid = button.y + button.height / 2;
    expect(Math.abs(whoMid - buttonMid)).toBeLessThanOrEqual(2);
    // Left to right: wordmark, identity block, button, directly adjacent.
    expect(wordmark.x + wordmark.width).toBeLessThanOrEqual(who.x);
    expect(who.x + who.width).toBeLessThanOrEqual(button.x);
    expect(button.x - (who.x + who.width)).toBeLessThanOrEqual(16);
    const header0 = await header.boundingBox();
    expect(header0).not.toBeNull();
    if (header0 === null) return;
    // The header is one row high: wordmark/button 44 px plus its padding.
    expect(header0.height).toBeLessThan(button.height + 48);
  });
});

const errorStates: {
  name: string;
  status: number;
  code: ErrorCode;
  heading: string;
  message: string;
}[] = [
  {
    name: "401 unauthenticated",
    status: 401,
    code: "unauthenticated",
    heading: "Please sign in",
    message: "Cloudflare Access will ask you to sign in again.",
  },
  {
    name: "403 account_disabled",
    status: 403,
    code: "account_disabled",
    heading: "Your account is turned off",
    message: "Ask the family owner to turn your account back on.",
  },
  {
    name: "403 forbidden",
    status: 403,
    code: "forbidden",
    heading: "This sign-in cannot open cheaperdrive",
    message: "Sign out, then sign in again with your own email address.",
  },
  {
    name: "503 access_not_configured",
    status: 503,
    code: "access_not_configured",
    heading: "Access is not set up",
    message: "The family owner has not finished setting it up",
  },
  {
    name: "500 internal",
    status: 500,
    code: "internal",
    heading: "Something went wrong",
    message: "cheaperdrive could not load.",
  },
];

test.describe("error screens", () => {
  for (const state of errorStates) {
    test(`${state.name} explains what to do and passes axe`, async ({
      page,
    }) => {
      await fulfillMeWithError(page, state.status, state.code);
      await page.goto("/");
      await expect(
        page.getByRole("heading", { level: 1, name: state.heading }),
      ).toBeVisible();
      await expect(page.getByRole("main")).toContainText(state.message);
      await expect(page).toHaveTitle(`${state.heading} - cheaperdrive`);
      await expect(page.getByRole("link", { name: "Sign out" })).toHaveCount(
        state.code === "forbidden" ? 1 : 0,
      );
      await expectNoAxeViolations(page);
    });
  }

  test("503 links the owner to the Access setup guide", async ({ page }) => {
    await fulfillMeWithError(page, 503, "access_not_configured");
    await page.goto("/");
    await expect(
      page.getByRole("link", { name: "Cloudflare Access setup guide" }),
    ).toHaveAttribute(
      "href",
      "https://github.com/AGregDev/cheaperdrive/blob/main/docs/setup/access.md",
    );
  });

  test("a network failure shows the error screen, and Try again recovers by keyboard", async ({
    page,
  }) => {
    const me = {
      user: {
        id: "01938a6e-7a00-7000-8000-000000000001",
        email: "kim@example.com",
        displayName: "Kim",
        role: "member",
      },
      homeFolder: { id: "01938a6e-7a00-7000-8000-000000000002", name: "kim" },
    };
    let failNext = true;
    await page.route("**/api/me", async (route) => {
      if (failNext) {
        await route.abort("failed");
      } else {
        await route.fulfill({ status: 200, json: me });
      }
    });
    // Kim's home folder exists only in this test, so the listing is faked too.
    await page.route(`**/api/folders/${me.homeFolder.id}`, (route) =>
      route.fulfill({
        status: 200,
        json: {
          folder: { id: me.homeFolder.id, name: "kim", parentId: null },
          breadcrumbs: [{ id: me.homeFolder.id, name: "kim" }],
          folders: [],
          files: [],
          nextCursor: null,
        },
      }),
    );

    await page.goto("/");
    await expect(
      page.getByRole("heading", { level: 1, name: "Something went wrong" }),
    ).toBeVisible();
    await expectNoAxeViolations(page);

    failNext = false;
    await page.getByRole("button", { name: "Try again" }).focus();
    await page.keyboard.press("Enter");
    const heading = page.getByRole("heading", { level: 1, name: "kim" });
    await expect(heading).toBeFocused();
    const header = page.getByRole("banner");
    await expect(header).toContainText("Signed in as Kim");
    await expect(header.getByText(/^Role: Member$/)).toBeVisible();
  });
});
