// @vitest-environment happy-dom
import { cleanup, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  bottomClearance,
  clearanceProperty,
  useBottomClearance,
} from "./clearance";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/**
 * Gives an element a fixed height for getBoundingClientRect.
 * @param element The element.
 * @param height Its height in px.
 */
function fakeHeight(element: HTMLElement, height: number): void {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 600 - height, 300, height),
  );
}

describe("bottomClearance", () => {
  it("is the height of a fixed or sticky element", () => {
    for (const position of ["fixed", "sticky"]) {
      const element = document.createElement("div");
      element.style.position = position;
      document.body.append(element);
      fakeHeight(element, 80.4);
      expect(bottomClearance(element)).toBe(81);
      element.remove();
    }
  });

  it("is 0 for an element in the flow", () => {
    const element = document.createElement("div");
    document.body.append(element);
    fakeHeight(element, 80);
    expect(bottomClearance(element)).toBe(0);
    element.remove();
  });
});

/** Publishes the clearance of a fixed box of the given height. */
function Bar({ height }: { height: number }) {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  if (element !== null) fakeHeight(element, height);
  useBottomClearance("toast", element);
  return <div ref={setElement} className="bar" style={{ position: "fixed" }} />;
}

describe("useBottomClearance", () => {
  it("sets the property on <html> while mounted and removes it after", () => {
    const property = clearanceProperty("toast");
    expect(property).toBe("--cd-clearance-toast");
    const { unmount } = render(<Bar height={96} />);
    expect(document.documentElement.style.getPropertyValue(property)).toBe(
      "96px",
    );
    unmount();
    expect(document.documentElement.style.getPropertyValue(property)).toBe("");
  });
});
