import { expect, type Page, test } from "@playwright/test";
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
    const signedInAs = header.getByText(/^Signed in as /);
    await expect(signedInAs).toBeVisible();
    await expect(signedInAs).toContainText(`(${E2E_EMAIL})`);
    await expect(header.getByRole("term")).toHaveText(["Role"]);
    await expect(header.getByRole("definition")).toHaveText(["Owner"]);
    await expect(page.getByRole("link", { name: "Sign out" })).toHaveAttribute(
      "href",
      "/cdn-cgi/access/logout",
    );
    await expect(page).toHaveTitle(`${E2E_HOME_FOLDER} - cheaperdrive`);
  });

  test("the signed-in screen has no WCAG 2.2 AA violations", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Sign out" })).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 1, name: E2E_HOME_FOLDER }),
    ).toBeVisible();
    await expectNoAxeViolations(page);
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
    await expect(header).toContainText("Signed in as Kim (kim@example.com)");
    await expect(header.getByRole("definition")).toHaveText(["Member"]);
  });
});
