// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ProgressBar } from "./ProgressBar";

afterEach(() => {
  cleanup();
});

describe("ProgressBar", () => {
  it("is a named progress bar with its value text and fill width", () => {
    const { container } = render(
      <ProgressBar
        label="IMG_4107.jpg"
        value={12.4}
        maxValue={20}
        valueLabel="12.4 MB of 20 MB"
      />,
    );
    const bar = screen.getByRole("progressbar", { name: "IMG_4107.jpg" });
    expect(bar.getAttribute("aria-valuetext")).toBe("12.4 MB of 20 MB");
    expect(screen.getByText("12.4 MB of 20 MB")).toBeDefined();
    const fill = container.querySelector<HTMLElement>(".cd-progress__fill");
    expect(fill?.style.width).toBe("62%");
  });

  it("shows React Aria's percentage by default", () => {
    render(<ProgressBar label="Uploading" value={40} />);
    expect(screen.getByText("40%")).toBeDefined();
  });

  it("has no value when indeterminate", () => {
    const { container } = render(
      <ProgressBar label="Finishing" isIndeterminate />,
    );
    const bar = screen.getByRole("progressbar", { name: "Finishing" });
    expect(bar.hasAttribute("aria-valuenow")).toBe(false);
    expect(
      container.querySelector(".cd-progress__fill--indeterminate"),
    ).not.toBeNull();
  });

  it("can hide its label visually and keep the name", () => {
    render(<ProgressBar label="Speech notes.pdf" value={10} hideLabel />);
    const bar = screen.getByRole("progressbar", { name: "Speech notes.pdf" });
    expect(bar.querySelector(".cd-visually-hidden")?.textContent).toBe(
      "Speech notes.pdf",
    );
  });
});
