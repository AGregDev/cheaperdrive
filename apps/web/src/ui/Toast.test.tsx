// @vitest-environment happy-dom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ACTION_TOAST_TIMEOUT_MS,
  createToastQueue,
  MAX_VISIBLE_TOASTS,
  showToast,
  TOAST_TIMEOUT_MS,
  ToastRegion,
} from "./Toast";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Toast", () => {
  it("shows nothing until a toast is added", () => {
    const queue = createToastQueue();
    render(<ToastRegion queue={queue} />);
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("shows a toast in a landmark, announced politely, with a close button", async () => {
    const user = userEvent.setup();
    const queue = createToastQueue();
    const onClose = vi.fn();
    render(<ToastRegion queue={queue} />);
    act(() => {
      showToast("IMG_4021.jpg uploaded.", { onClose }, queue);
    });
    expect(screen.getByRole("region")).toBeDefined();
    const toast = screen.getByRole("alertdialog", {
      name: "IMG_4021.jpg uploaded.",
    });
    const status = toast.querySelector('[role="status"]');
    expect(status?.getAttribute("aria-live")).toBe("polite");
    expect(status?.textContent).toBe("IMG_4021.jpg uploaded.");
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("runs its action once and closes", async () => {
    const user = userEvent.setup();
    const queue = createToastQueue();
    const onPress = vi.fn();
    render(<ToastRegion queue={queue} />);
    act(() => {
      showToast("Scans moved.", { action: { label: "Undo", onPress } }, queue);
    });
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(onPress).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("stays longer when it has an action", () => {
    vi.useFakeTimers();
    const queue = createToastQueue();
    render(<ToastRegion queue={queue} />);
    act(() => {
      showToast(
        "Scans moved.",
        { action: { label: "Undo", onPress: vi.fn() } },
        queue,
      );
    });
    act(() => {
      vi.advanceTimersByTime(ACTION_TOAST_TIMEOUT_MS - 100);
    });
    expect(screen.getByRole("button", { name: "Undo" })).toBeDefined();
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it(`closes by itself after ${String(TOAST_TIMEOUT_MS)} ms`, () => {
    vi.useFakeTimers();
    const queue = createToastQueue();
    render(<ToastRegion queue={queue} />);
    act(() => {
      showToast("Folder created.", {}, queue);
    });
    act(() => {
      vi.advanceTimersByTime(TOAST_TIMEOUT_MS - 100);
    });
    expect(
      screen.getByRole("alertdialog", { name: "Folder created." }),
    ).toBeDefined();
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("stays until closed with timeout 0", () => {
    vi.useFakeTimers();
    const queue = createToastQueue();
    render(<ToastRegion queue={queue} />);
    act(() => {
      showToast(
        "Upload failed: the connection dropped.",
        { timeout: 0 },
        queue,
      );
    });
    act(() => {
      vi.advanceTimersByTime(TOAST_TIMEOUT_MS * 3);
    });
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
  });

  it("pauses the timer while the pointer is on the toasts", () => {
    const queue = createToastQueue();
    const pauseAll = vi.spyOn(queue, "pauseAll");
    const resumeAll = vi.spyOn(queue, "resumeAll");
    render(<ToastRegion queue={queue} />);
    act(() => {
      showToast("Folder created.", {}, queue);
    });
    const region = screen.getByRole("region");
    act(() => {
      region.dispatchEvent(
        new PointerEvent("pointerover", {
          bubbles: true,
          pointerType: "mouse",
        }),
      );
      region.dispatchEvent(
        new PointerEvent("pointerenter", { pointerType: "mouse" }),
      );
    });
    expect(pauseAll).toHaveBeenCalled();
    act(() => {
      region.dispatchEvent(
        new PointerEvent("pointerleave", { pointerType: "mouse" }),
      );
      region.dispatchEvent(
        new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" }),
      );
    });
    expect(resumeAll).toHaveBeenCalled();
  });

  it(`shows at most ${String(MAX_VISIBLE_TOASTS)} at once`, () => {
    const queue = createToastQueue();
    render(<ToastRegion queue={queue} />);
    act(() => {
      for (let i = 1; i <= MAX_VISIBLE_TOASTS + 2; i++) {
        showToast(`Toast ${String(i)}`, {}, queue);
      }
    });
    expect(screen.getAllByRole("alertdialog")).toHaveLength(MAX_VISIBLE_TOASTS);
  });
});
