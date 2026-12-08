// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UploadButton } from "./UploadButton";

afterEach(() => {
  cleanup();
});

describe("UploadButton", () => {
  it("is a primary button that opens a multi-file picker", () => {
    const { container } = render(<UploadButton onSelect={vi.fn()} />);
    const button = screen.getByRole("button", { name: "Upload files" });
    expect(button.classList.contains("cd-button--primary")).toBe(true);
    const input = container.querySelector('input[type="file"]');
    expect(input?.hasAttribute("multiple")).toBe(true);
  });

  it("passes the chosen files on", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const { container } = render(
      <UploadButton onSelect={onSelect} acceptedFileTypes={["image/*"]} />,
    );
    const input =
      container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input?.getAttribute("accept")).toBe("image/*");
    if (input === null) return;
    const photo = new File(["x"], "IMG_4021.jpg", { type: "image/jpeg" });
    await user.upload(input, photo);
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onSelect).toHaveBeenCalledWith([photo]);
  });

  it("can be disabled", () => {
    render(
      <UploadButton onSelect={vi.fn()} isDisabled label="Upload photos" />,
    );
    expect(
      screen
        .getByRole("button", { name: "Upload photos" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });
});
