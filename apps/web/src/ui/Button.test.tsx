// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Upload, X } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button, type ButtonProps, DEFAULT_PENDING_LABEL } from "./Button";

afterEach(() => {
  cleanup();
});

describe("Button", () => {
  it("is a button named by its label, secondary by default", () => {
    render(<Button>New folder</Button>);
    const button = screen.getByRole("button", { name: "New folder" });
    expect(button.classList.contains("cd-button--secondary")).toBe(true);
    expect(button.classList.contains("cd-button--small")).toBe(false);
  });

  it.each(["primary", "secondary", "quiet", "danger"] as const)(
    "renders the %s variant",
    (variant) => {
      render(<Button variant={variant}>Go</Button>);
      expect(
        screen
          .getByRole("button", { name: "Go" })
          .classList.contains(`cd-button--${variant}`),
      ).toBe(true);
    },
  );

  it("puts a decorative leading icon before the label", () => {
    render(
      <Button icon={Upload} variant="primary">
        Upload files
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Upload files" });
    const svg = button.querySelector("svg");
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
  });

  it("presses with the pointer, Enter and Space", async () => {
    const user = userEvent.setup();
    const onPress = vi.fn();
    render(<Button onPress={onPress}>Save</Button>);
    const button = screen.getByRole("button", { name: "Save" });
    await user.click(button);
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    expect(onPress).toHaveBeenCalledTimes(3);
  });

  it("names an icon-only button by its aria-label", () => {
    render(<Button iconOnly icon={X} aria-label="Close" size="small" />);
    const button = screen.getByRole("button", { name: "Close" });
    expect(button.classList.contains("cd-button--icon-only")).toBe(true);
    expect(button.textContent).toBe("");
  });

  it("requires an aria-label for an icon-only button at the type level", () => {
    // @ts-expect-error: an icon-only button without aria-label does not type-check.
    const missing: ButtonProps = { iconOnly: true, icon: X };
    // @ts-expect-error: an icon-only button takes no text children.
    const withText: ButtonProps = {
      iconOnly: true,
      icon: X,
      "aria-label": "Close",
      children: "Close",
    };
    const valid: ButtonProps = {
      iconOnly: true,
      icon: X,
      "aria-label": "Close",
    };
    expect([missing, withText, valid]).toHaveLength(3);
  });

  it("ignores presses and reports its state while disabled", async () => {
    const user = userEvent.setup();
    const onPress = vi.fn();
    render(
      <Button isDisabled onPress={onPress}>
        Create
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Create" });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(button.hasAttribute("data-disabled")).toBe(true);
    await user.click(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  it("keeps its label, shows a named progress bar and ignores presses while pending", async () => {
    const user = userEvent.setup();
    const onPress = vi.fn();
    render(
      <Button isPending onPress={onPress}>
        Create
      </Button>,
    );
    const button = screen.getByRole("button", { name: /Create/u });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.hasAttribute("data-pending")).toBe(true);
    // The label stays in the DOM (invisible) so the width does not change.
    expect(button.textContent).toContain("Create");
    const progress = screen.getByRole("progressbar", {
      name: DEFAULT_PENDING_LABEL,
    });
    expect(button.contains(progress)).toBe(true);
    await user.click(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  it("uses a custom pending label", () => {
    render(
      <Button isPending pendingLabel="saving">
        Save
      </Button>,
    );
    expect(screen.getByRole("progressbar", { name: "saving" })).toBeDefined();
  });
});
