// @vitest-environment happy-dom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, type Mock, vi } from "vitest";
import {
  EmptyFolderFigure,
  type FigureLoader,
  type FigureModule,
} from "./EmptyFolderFigure";

afterEach(() => {
  cleanup();
});

/** A fake figure module: records its mount and draws one path. */
function fakeFigure(): {
  load: FigureLoader;
  mount: Mock<FigureModule["mount"]>;
  destroy: Mock<() => void>;
} {
  const destroy = vi.fn<() => void>();
  const mount = vi.fn<FigureModule["mount"]>(({ svg }) => {
    svg.append(document.createElementNS("http://www.w3.org/2000/svg", "path"));
    return { set: vi.fn(), destroy };
  });
  return {
    load: () => Promise.resolve({ mount, value: 20 }),
    mount,
    destroy,
  };
}

describe("EmptyFolderFigure", () => {
  it("renders a decorative stage with an svg and mounts the figure in it", async () => {
    const figure = fakeFigure();
    const { container } = render(<EmptyFolderFigure load={figure.load} />);
    const stage = container.querySelector("[data-hairline]");
    expect(stage?.getAttribute("aria-hidden")).toBe("true");
    const svg = stage?.querySelector(":scope > svg");
    expect(svg?.getAttribute("viewBox")).toBe("0 0 400 320");

    await waitFor(() => {
      expect(figure.mount).toHaveBeenCalledTimes(1);
    });
    const [host, value] = figure.mount.mock.calls[0] ?? [];
    expect(host?.stage).toBe(stage);
    expect(host?.svg).toBe(svg);
    expect(value).toBe(20);
    expect(svg?.querySelectorAll("path")).toHaveLength(1);
  });

  it("calls destroy on unmount", async () => {
    const figure = fakeFigure();
    const { unmount } = render(<EmptyFolderFigure load={figure.load} />);
    await waitFor(() => {
      expect(figure.mount).toHaveBeenCalledTimes(1);
    });
    expect(figure.destroy).not.toHaveBeenCalled();
    unmount();
    expect(figure.destroy).toHaveBeenCalledTimes(1);
  });

  it("does not mount a figure that loads after unmount", async () => {
    const figure = fakeFigure();
    let resolve: (module: FigureModule) => void = () => undefined;
    const late = new Promise<FigureModule>((done) => {
      resolve = done;
    });
    const { unmount } = render(<EmptyFolderFigure load={() => late} />);
    unmount();
    resolve({ mount: figure.mount, value: 20 });
    await late;
    expect(figure.mount).not.toHaveBeenCalled();
  });

  it("keeps the empty stage and logs nothing when the figure cannot load", async () => {
    const error = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const load = vi.fn<FigureLoader>(() =>
      Promise.reject(new Error("chunk failed")),
    );
    const { container } = render(<EmptyFolderFigure load={load} />);
    expect(load).toHaveBeenCalledTimes(1);
    // A task later, every promise callback has run.
    await new Promise((done) => setTimeout(done, 0));
    const svg = container.querySelector("[data-hairline] > svg");
    expect(svg?.childNodes).toHaveLength(0);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });
});
