// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Button } from "./Button";
import { Pocket, Sheet } from "./Sheet";

afterEach(() => {
  cleanup();
});

describe("Sheet", () => {
  it("renders its content on the sheet surface with extra attributes", () => {
    render(
      <Sheet className="extra" data-testid="sheet">
        <h1>Family photos</h1>
      </Sheet>,
    );
    const sheet = screen.getByTestId("sheet");
    expect(sheet.classList.contains("cd-sheet")).toBe(true);
    expect(sheet.classList.contains("extra")).toBe(true);
    expect(
      screen.getByRole("heading", { name: "Family photos" }),
    ).toBeDefined();
  });
});

describe("Pocket", () => {
  it("is a region named by its heading, with actions and a hidden handle", () => {
    const { container } = render(
      <Pocket
        title="Uploads"
        actions={<Button size="small">Clear finished</Button>}
      >
        <p>IMG_4107.jpg</p>
      </Pocket>,
    );
    const region = screen.getByRole("region", { name: "Uploads" });
    expect(
      screen.getByRole("heading", { level: 2, name: "Uploads" }),
    ).toBeDefined();
    expect(region.textContent).toContain("IMG_4107.jpg");
    expect(
      screen.getByRole("button", { name: "Clear finished" }),
    ).toBeDefined();
    expect(
      container
        .querySelector(".cd-pocket__handle")
        ?.getAttribute("aria-hidden"),
    ).toBe("true");
  });
});
