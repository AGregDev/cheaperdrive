// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DropZone } from "./DropZone";

afterEach(() => {
  cleanup();
});

describe("DropZone", () => {
  it("wraps its content and names the drop target", () => {
    const { container } = render(
      <DropZone
        label="Drop or paste files to upload them to Family photos"
        dropHint="Drop to upload to Family photos"
      >
        <p>Grandma’s 80th</p>
      </DropZone>,
    );
    expect(screen.getByText("Grandma’s 80th")).toBeDefined();
    // React Aria's hidden drop button carries the name for keyboard users.
    const zone = container.querySelector(".cd-drop-zone");
    expect(zone).not.toBeNull();
    const named = container.querySelector(
      '[aria-label="Drop or paste files to upload them to Family photos"]',
    );
    expect(named).not.toBeNull();
    // The hint only shows during a drag.
    expect(screen.queryByText("Drop to upload to Family photos")).toBeNull();
    expect(zone?.hasAttribute("data-drop-target")).toBe(false);
  });
});
