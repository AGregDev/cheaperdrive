// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Button } from "./Button";
import { EmptyState } from "./EmptyState";

afterEach(() => {
  cleanup();
});

describe("EmptyState", () => {
  it("shows a heading, one sentence and an action", () => {
    render(
      <EmptyState
        heading="This folder is empty"
        action={<Button variant="primary">Upload files</Button>}
      >
        Upload photos and documents, or drop them here.
      </EmptyState>,
    );
    expect(
      screen.getByRole("heading", { level: 2, name: "This folder is empty" }),
    ).toBeDefined();
    expect(
      screen.getByText("Upload photos and documents, or drop them here."),
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Upload files" })).toBeDefined();
  });

  it("takes another heading level and hides the figure from screen readers", () => {
    const { container } = render(
      <EmptyState heading="No uploads" headingLevel={3} figure={<svg />}>
        Files you upload show here.
      </EmptyState>,
    );
    expect(
      screen.getByRole("heading", { level: 3, name: "No uploads" }),
    ).toBeDefined();
    expect(
      container.querySelector(".cd-empty__figure")?.getAttribute("aria-hidden"),
    ).toBe("true");
  });
});
