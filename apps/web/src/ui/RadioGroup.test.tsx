// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Radio, RadioGroup } from "./RadioGroup";

afterEach(() => {
  cleanup();
});

describe("RadioGroup", () => {
  it("names the group and its choices, and reads each hint", () => {
    render(
      <RadioGroup label="Keep files in" defaultValue="a">
        <Radio value="a" description="Nothing to configure.">
          Cloudflare R2
        </Radio>
        <Radio value="b">Backblaze B2</Radio>
      </RadioGroup>,
    );
    expect(
      screen.getByRole("radiogroup", { name: "Keep files in" }),
    ).toBeDefined();
    const first = screen.getByRole<HTMLInputElement>("radio", {
      name: "Cloudflare R2",
      description: "Nothing to configure.",
    });
    expect(first.checked).toBe(true);
  });

  it("changes with the pointer and the arrow keys", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <RadioGroup label="Keep files in" defaultValue="a" onChange={onChange}>
        <Radio value="a">A</Radio>
        <Radio value="b">B</Radio>
      </RadioGroup>,
    );
    await user.click(screen.getByRole("radio", { name: "B" }));
    expect(onChange).toHaveBeenLastCalledWith("b");
    await user.keyboard("{ArrowUp}");
    expect(onChange).toHaveBeenLastCalledWith("a");
  });
});
