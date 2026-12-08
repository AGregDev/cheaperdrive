// The empty folder's line figure: an empty expanding file whose pocket
// nearest the pointer opens (Hairline, ADR 0020). Decorative only.

import { type JSX, useEffect, useRef } from "react";
import type { FigureHandle, FigureHost } from "./pocketFigure";
import "./hairline.css";

/** A figure module: what {@link EmptyFolderFigure} mounts. */
export interface FigureModule {
  /** Draws the figure into the host and starts it. */
  mount: (host: FigureHost, value: number) => FigureHandle;
  /** The value to mount it with. */
  value: number;
}

/** Loads a figure module. */
export type FigureLoader = () => Promise<FigureModule>;

/** Loads the pocket figure and the kernel, in a chunk of their own. */
const loadPocketFigure: FigureLoader = () => import("./pocketFigure");

/** Props of {@link EmptyFolderFigure}. */
export interface EmptyFolderFigureProps {
  /** Loads the figure. Default: the pocket figure; tests pass a fake. */
  load?: FigureLoader;
}

/**
 * The stage and svg of the empty folder's figure, hidden from screen
 * readers. The figure's code loads after the first paint; if it cannot load,
 * the stage stays empty and nothing is logged.
 */
export function EmptyFolderFigure({
  load = loadPocketFigure,
}: EmptyFolderFigureProps): JSX.Element {
  const stageRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const stage = stageRef.current;
    const svg = svgRef.current;
    if (stage === null || svg === null) return undefined;
    let unmounted = false;
    let figure: FigureHandle | null = null;
    void load().then(
      (module) => {
        if (unmounted) return;
        // The read-out names the open pocket; nobody needs to hear it.
        const read: FigureHost["read"] = { textContent: null };
        figure = module.mount({ stage, svg, read }, module.value);
      },
      () => {
        // Decorative: without its code the figure is simply not drawn.
      },
    );
    return () => {
      unmounted = true;
      figure?.destroy();
    };
  }, [load]);

  return (
    <div
      ref={stageRef}
      className="empty-folder-figure"
      data-hairline="pocket"
      aria-hidden="true"
    >
      <svg ref={svgRef} viewBox="0 0 400 320" focusable="false" />
    </div>
  );
}
