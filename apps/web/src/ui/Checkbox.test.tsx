// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Checkbox } from "./Checkbox";

afterEach(() => {
  cleanup();
});

describe("Checkbox", () => {
  it("is a checkbox named by its label", () => {
    render(<Checkbox>Use for all files</Checkbox>);
    const box = screen.getByRole("checkbox", { name: "Use for all files" });
    expect(box).toBeDefined();
  });

  it("toggles with the pointer and Space, and draws a check when selected", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { container } = render(
      <Checkbox onChange={onChange}>Use for all files</Checkbox>,
    );
    const box = screen.getByRole("checkbox", { name: "Use for all files" });
    expect(container.querySelector(".cd-checkbox__box svg")).toBeNull();
    await user.click(box);
    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(container.querySelector(".cd-checkbox__box svg")).not.toBeNull();
    await user.keyboard(" ");
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it("draws a dash when indeterminate", () => {
    const { container } = render(
      <Checkbox isIndeterminate>Select all</Checkbox>,
    );
    expect(container.querySelector(".cd-checkbox__box svg")).not.toBeNull();
  });

  it("ignores presses while disabled", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Checkbox isDisabled onChange={onChange}>
        Use for all files
      </Checkbox>,
    );
    const box = screen.getByRole("checkbox", { name: "Use for all files" });
    expect(box.hasAttribute("disabled")).toBe(true);
    await user.click(box);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("shows the error message with its icon and marks the box invalid", () => {
    const { container } = render(
      <Checkbox errorMessage="Tick this to delete the files.">
        I have a copy of these files
      </Checkbox>,
    );
    expect(screen.getByText("Tick this to delete the files.")).not.toBeNull();
    expect(container.querySelector(".cd-checkbox__error svg")).not.toBeNull();
    expect(
      container
        .querySelector(".cd-checkbox-field")
        ?.hasAttribute("data-invalid"),
    ).toBe(true);
  });

  it("shows no error icon when invalid without a message", () => {
    const { container } = render(
      <Checkbox isInvalid>I have a copy of these files</Checkbox>,
    );
    expect(container.querySelector(".cd-checkbox__error svg")).toBeNull();
  });
});
