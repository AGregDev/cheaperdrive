// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { Button } from "./Button";
import { Dialog, DialogActions, DialogTrigger } from "./Dialog";

afterEach(() => {
  cleanup();
});

/** A trigger and a dismissable dialog with two actions. */
function Example({ isDismissable = true }: { isDismissable?: boolean }) {
  return (
    <DialogTrigger>
      <Button>Delete Scans</Button>
      <Dialog
        title="Delete Scans?"
        isDismissable={isDismissable}
        actions={({ close }) => (
          <>
            <Button onPress={close}>Keep it</Button>
            <Button variant="danger" onPress={close}>
              Delete
            </Button>
          </>
        )}
      >
        <p>The folder and the 12 files in it go to the bin.</p>
      </Dialog>
    </DialogTrigger>
  );
}

describe("Dialog", () => {
  it("opens from its trigger, named by its heading, actions in order", async () => {
    const user = userEvent.setup();
    render(<Example />);
    await user.click(screen.getByRole("button", { name: "Delete Scans" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete Scans?" });
    expect(dialog.textContent).toContain("12 files");
    const buttons = dialog.querySelectorAll(".cd-dialog__actions button");
    expect([...buttons].map((b) => b.textContent)).toEqual([
      "Keep it",
      "Delete",
    ]);
  });

  it("closes with Escape and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    render(<Example />);
    const trigger = screen.getByRole("button", { name: "Delete Scans" });
    await user.click(trigger);
    await screen.findByRole("dialog", { name: "Delete Scans?" });
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(document.activeElement).toBe(trigger);
  });

  it("returns focus to the trigger after an action closes it", async () => {
    const user = userEvent.setup();
    render(<Example />);
    const trigger = screen.getByRole("button", { name: "Delete Scans" });
    await user.click(trigger);
    await user.click(await screen.findByRole("button", { name: "Keep it" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(document.activeElement).toBe(trigger);
  });

  it("stays open on Escape when not dismissable", async () => {
    const user = userEvent.setup();
    render(<Example isDismissable={false} />);
    await user.click(screen.getByRole("button", { name: "Delete Scans" }));
    await screen.findByRole("dialog", { name: "Delete Scans?" });
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Delete Scans?" })).toBeDefined();
  });

  it("can be an alertdialog and controlled", () => {
    render(
      <Dialog title="Upload failed" role="alertdialog" isOpen>
        <p>The connection dropped.</p>
        <DialogActions>
          <Button>Retry</Button>
        </DialogActions>
      </Dialog>,
    );
    expect(
      screen.getByRole("alertdialog", { name: "Upload failed" }),
    ).toBeDefined();
  });
});
