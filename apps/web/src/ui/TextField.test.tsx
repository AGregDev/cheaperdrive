// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TextField } from "./TextField";

afterEach(() => {
  cleanup();
});

describe("TextField", () => {
  it("labels the input and describes it", () => {
    render(
      <TextField
        label="Folder name"
        description="Up to 255 characters."
        placeholder="Beach week 2026"
      />,
    );
    const input = screen.getByRole("textbox", { name: "Folder name" });
    const describedBy = input.getAttribute("aria-describedby") ?? "";
    const description = screen.getByText("Up to 255 characters.");
    expect(describedBy.split(" ")).toContain(description.id);
    expect(input.getAttribute("placeholder")).toBe("Beach week 2026");
  });

  it("reports typing", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<TextField label="Folder name" onChange={onChange} />);
    await user.type(
      screen.getByRole("textbox", { name: "Folder name" }),
      "Scans",
    );
    expect(onChange).toHaveBeenLastCalledWith("Scans");
  });

  it("shows an error message with an icon and marks the input invalid", () => {
    render(
      <TextField
        label="Folder name"
        errorMessage="A folder called Scans is already here."
      />,
    );
    const input = screen.getByRole("textbox", { name: "Folder name" });
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const error = screen.getByText("A folder called Scans is already here.");
    expect(input.getAttribute("aria-describedby")).toContain(
      error.parentElement?.id ?? "missing",
    );
    expect(error.parentElement?.querySelector("svg")).not.toBeNull();
  });

  it("shows no error while valid", () => {
    render(<TextField label="Folder name" />);
    const input = screen.getByRole("textbox", { name: "Folder name" });
    expect(input.getAttribute("aria-invalid")).toBeNull();
  });

  it("hands out the input through inputRef", () => {
    const ref = createRef<HTMLInputElement>();
    render(<TextField label="Folder name" inputRef={ref} />);
    expect(ref.current).toBe(
      screen.getByRole("textbox", { name: "Folder name" }),
    );
  });

  it("can be disabled", () => {
    render(<TextField label="Folder name" isDisabled />);
    const input = screen.getByRole("textbox", { name: "Folder name" });
    expect(input.hasAttribute("disabled")).toBe(true);
  });
});
