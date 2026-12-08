// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Link } from "./Link";

afterEach(() => {
  cleanup();
});

describe("Link", () => {
  it("is a standalone link by default", () => {
    render(<Link href="/folders/1">Family photos</Link>);
    const link = screen.getByRole("link", { name: "Family photos" });
    expect(link.getAttribute("href")).toBe("/folders/1");
    expect(link.classList.contains("cd-link--standalone")).toBe(true);
  });

  it.each(["inline", "quiet"] as const)("renders the %s variant", (variant) => {
    render(
      <Link href="#" variant={variant}>
        Grandma’s 80th
      </Link>,
    );
    expect(
      screen
        .getByRole("link", { name: "Grandma’s 80th" })
        .classList.contains(`cd-link--${variant}`),
    ).toBe(true);
  });
});
