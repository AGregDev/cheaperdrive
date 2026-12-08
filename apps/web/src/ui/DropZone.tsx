// An area that takes dropped or pasted files, with a visible drop state.

import type { JSX, ReactNode } from "react";
import {
  DropZone as RACDropZone,
  type DropZoneProps as RACDropZoneProps,
} from "react-aria-components";
import "./DropZone.css";

/** Props of {@link DropZone}. */
export interface DropZoneProps extends Omit<
  RACDropZoneProps,
  "children" | "className" | "style" | "aria-label"
> {
  /**
   * The accessible name, for example "Drop or paste files to upload them to
   * Family photos". React Aria's hidden drop button for keyboard and screen
   * reader users carries it.
   */
  label: string;
  /** Shown over the content while files are dragged over the zone. */
  dropHint?: string;
  /** What the zone wraps: the listing, or an empty state. */
  children: ReactNode;
  /** Extra class names. */
  className?: string;
}

/**
 * A React Aria drop zone around content. While files are dragged over it,
 * it shows a dashed accent edge, a pale green fill and the `dropHint`, so
 * the state does not rest on colour alone.
 */
export function DropZone({
  label,
  dropHint,
  children,
  className,
  ...rest
}: DropZoneProps): JSX.Element {
  const classes = ["cd-drop-zone", className]
    .filter((name) => name !== undefined && name !== "")
    .join(" ");
  return (
    <RACDropZone {...rest} aria-label={label} className={classes}>
      {({ isDropTarget }) => (
        <>
          {children}
          {isDropTarget && dropHint !== undefined && (
            <p className="cd-drop-zone__hint" aria-hidden="true">
              {dropHint}
            </p>
          )}
        </>
      )}
    </RACDropZone>
  );
}
