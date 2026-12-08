// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LogOut } from "lucide-react";
import { useState } from "react";
import type { Selection } from "react-aria-components";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "./Button";
import {
  Menu,
  MenuItem,
  MenuList,
  MenuSection,
  MenuSeparator,
  MenuTrigger,
} from "./Menu";

afterEach(() => {
  cleanup();
});

/** The account menu: a theme choice and Sign out. */
function AccountMenu({ onSignOut }: { onSignOut: () => void }) {
  const [theme, setTheme] = useState<Selection>(new Set(["system"]));
  return (
    <MenuTrigger>
      <Button>Account</Button>
      <Menu aria-label="Account">
        <MenuSection
          title="Theme"
          aria-label="Theme"
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={theme}
          onSelectionChange={setTheme}
        >
          <MenuItem id="system">System</MenuItem>
          <MenuItem id="light">Light</MenuItem>
          <MenuItem id="dark">Dark</MenuItem>
        </MenuSection>
        <MenuSeparator />
        <MenuSection aria-label="Session">
          <MenuItem id="sign-out" icon={LogOut} onAction={onSignOut}>
            Sign out
          </MenuItem>
        </MenuSection>
      </Menu>
    </MenuTrigger>
  );
}

describe("Menu", () => {
  it("opens with Enter", async () => {
    const user = userEvent.setup();
    render(<AccountMenu onSignOut={vi.fn()} />);
    const trigger = screen.getByRole("button", { name: "Account" });
    trigger.focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("menu", { name: "Account" })).toBeDefined();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
  });

  it("opens with ArrowDown and moves between items with the arrow keys", async () => {
    const user = userEvent.setup();
    render(<AccountMenu onSignOut={vi.fn()} />);
    screen.getByRole("button", { name: "Account" }).focus();
    await user.keyboard("{ArrowDown}");
    await screen.findByRole("menu", { name: "Account" });
    // happy-dom leaves focus on the popover where a browser moves it to the
    // first item (the gallery check in Chromium covers that); start there.
    const system = screen.getByRole("menuitemradio", { name: "System" });
    act(() => {
      system.focus();
    });
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(
      screen.getByRole("menuitemradio", { name: "Light" }),
    );
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(document.activeElement).toBe(
      screen.getByRole("menuitem", { name: "Sign out" }),
    );
    await user.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(
      screen.getByRole("menuitemradio", { name: "Dark" }),
    );
  });

  it("opens with ArrowDown and closes with Escape, back on the trigger", async () => {
    const user = userEvent.setup();
    render(<AccountMenu onSignOut={vi.fn()} />);
    const trigger = screen.getByRole("button", { name: "Account" });
    trigger.focus();
    await user.keyboard("{ArrowDown}");
    await screen.findByRole("menu");
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
    });
    expect(document.activeElement).toBe(trigger);
  });

  it("marks the selected theme with aria-checked and a drawn check", async () => {
    const user = userEvent.setup();
    render(<AccountMenu onSignOut={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Account" }));
    const system = await screen.findByRole("menuitemradio", { name: "System" });
    expect(system.getAttribute("aria-checked")).toBe("true");
    expect(system.querySelector(".cd-menu-item__check svg")).not.toBeNull();
    const dark = screen.getByRole("menuitemradio", { name: "Dark" });
    expect(dark.getAttribute("aria-checked")).toBe("false");
    expect(dark.querySelector(".cd-menu-item__check svg")).toBeNull();

    await user.click(dark);
    await user.click(screen.getByRole("button", { name: "Account" }));
    const darkAgain = await screen.findByRole("menuitemradio", {
      name: "Dark",
    });
    expect(darkAgain.getAttribute("aria-checked")).toBe("true");
  });

  it("runs an item's action and has groups and a separator", async () => {
    const user = userEvent.setup();
    const onSignOut = vi.fn();
    render(<AccountMenu onSignOut={onSignOut} />);
    await user.click(screen.getByRole("button", { name: "Account" }));
    await screen.findByRole("menu");
    expect(screen.getByRole("group", { name: "Theme" })).toBeDefined();
    expect(screen.getByRole("separator")).toBeDefined();
    await user.click(screen.getByRole("menuitem", { name: "Sign out" }));
    expect(onSignOut).toHaveBeenCalledOnce();
  });

  it("renders in place as a MenuList", () => {
    render(
      <MenuList aria-label="Folder actions">
        <MenuItem id="rename">Rename</MenuItem>
      </MenuList>,
    );
    expect(screen.getByRole("menu", { name: "Folder actions" })).toBeDefined();
    expect(screen.getByRole("menuitem", { name: "Rename" })).toBeDefined();
  });
});
