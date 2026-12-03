import type { Me } from "@cheaperdrive/api";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { App } from "./App";
import { SIGN_OUT_URL } from "./me";
import {
  ACCESS_GUIDE_URL,
  documentTitle,
  roleLabel,
  Screen,
  screenHeading,
  type ShellState,
  SiteHeader,
} from "./screens";

const me: Me = {
  user: {
    id: "01938a6e-7a00-7000-8000-000000000001",
    email: "bob@example.com",
    displayName: "Bob",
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
function render(state: ShellState): string {
  return renderToString(
    <Screen state={state} onRetry={() => undefined} focusHeading={false} />,
  );
}

describe("App", () => {
  it("starts on the loading screen with a polite status message", () => {
    const html = renderToString(<App />);
    expect(html).toContain("<header");
    expect(html).toContain("<main>");
    expect(html).toContain('role="status"');
  });
});

describe("Screen", () => {
  it.each(allStates)(
    "renders a header, a main and exactly one h1 for $kind",
    (state) => {
      const html = render(state);
      expect(html).toContain("<header");
      expect(html).toContain("<main>");
      expect(html.match(/<h1/g)).toHaveLength(1);
      expect(html).toContain(screenHeading(state));
    },
  );

  it("offers a reload when the sign-in is missing", () => {
    expect(render({ kind: "unauthenticated" })).toContain("Reload the page");
  });

  it("sends a disabled member to the family owner", () => {
    expect(render({ kind: "disabled" })).toContain(
      "Ask the family owner to turn your account back on.",
    );
  });

  it("offers a sign-out on forbidden", () => {
    expect(render({ kind: "forbidden" })).toContain(`href="${SIGN_OUT_URL}"`);
  });

  it("links the owner to the Access setup guide when Access is not set up", () => {
    expect(render({ kind: "not-configured" })).toContain(
      `href="${ACCESS_GUIDE_URL}"`,
    );
  });

  it("offers a retry button on errors", () => {
    expect(render({ kind: "error", reason: "invalid-body" })).toContain(
      "Try again",
    );
  });

  it("never shows the account navigation before sign-in", () => {
    for (const state of allStates) {
      expect(render(state)).not.toContain('aria-label="Account"');
    }
  });
});

describe("SiteHeader", () => {
  it("shows who is signed in, the role and a sign-out link", () => {
    const html = renderToString(<SiteHeader me={me} />);
    expect(html).toContain("Signed in as Bob (bob@example.com)");
    expect(html).toContain("<dt>Role</dt><dd>Member</dd>");
    expect(html).toContain('aria-label="Account"');
    expect(html).toContain(`href="${SIGN_OUT_URL}"`);
  });

  it("shows Owner for the owner", () => {
    const owner: Me = { ...me, user: { ...me.user, role: "owner" } };
    expect(renderToString(<SiteHeader me={owner} />)).toContain(
      "<dd>Owner</dd>",
    );
  });

  it("shows only the product name before sign-in", () => {
    const html = renderToString(<SiteHeader />);
    expect(html).toContain("cheaperdrive");
    expect(html).not.toContain("Signed in as");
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
