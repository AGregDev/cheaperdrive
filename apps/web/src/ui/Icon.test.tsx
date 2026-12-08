// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { Folder } from "lucide-react";
import { afterEach, describe, expect, it } from "vitest";
import { Icon, ICON_STROKE_WIDTH } from "./Icon";

afterEach(() => {
  cleanup();
});

describe("Icon", () => {
  it("is hidden from assistive technology by default", () => {
    const { container } = render(<Icon icon={Folder} />);
    const svg = container.querySelector("svg");
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
    expect(svg?.getAttribute("role")).toBeNull();
  });

  it("draws at 20 px with a 1.75 stroke in the text colour by default", () => {
    const { container } = render(<Icon icon={Folder} />);
    const svg = container.querySelector("svg");
    expect(svg?.getAttribute("width")).toBe("20");
    expect(svg?.getAttribute("stroke-width")).toBe(String(ICON_STROKE_WIDTH));
    expect(svg?.getAttribute("stroke")).toBe("currentColor");
    expect(svg?.classList.contains("cd-icon--md")).toBe(true);
  });

  it("takes the token sizes", () => {
    const { container } = render(
      <>
        <Icon icon={Folder} size={16} />
        <Icon icon={Folder} size={24} />
      </>,
    );
    const [small, large] = container.querySelectorAll("svg");
    expect(small?.classList.contains("cd-icon--sm")).toBe(true);
    expect(large?.classList.contains("cd-icon--lg")).toBe(true);
    expect(large?.getAttribute("width")).toBe("24");
  });

  it("is an image with a name when labelled", () => {
    render(<Icon icon={Folder} label="Folder" />);
    expect(screen.getByRole("img", { name: "Folder" })).toBeDefined();
  });
});
