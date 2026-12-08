// One lucide-react icon at a token size, drawn in the text colour.

import type { LucideIcon } from "lucide-react";
import type { JSX } from "react";
import "./Icon.css";

/** The icon sizes, in px: `--size-icon-sm`, `-md` and `-lg` in tokens.css. */
export type IconSize = 16 | 20 | 24;

/** The stroke width of every icon, in px at 24 px (lucide scales it). */
export const ICON_STROKE_WIDTH = 1.75;

/** The CSS class that sets the width and height from the size tokens. */
const SIZE_CLASS: Readonly<Record<IconSize, string>> = {
  16: "cd-icon--sm",
  20: "cd-icon--md",
  24: "cd-icon--lg",
};

/** Props of {@link Icon}. */
export interface IconProps {
  /** The icon component, imported by name from `lucide-react`. */
  icon: LucideIcon;
  /** The size in px. Default 20. */
  size?: IconSize;
  /**
   * The icon's accessible name. Without it (the default) the icon is
   * decorative and hidden from assistive technology: put the name in the
   * text next to it, or on the button that holds it.
   */
  label?: string;
  /** Extra class names. */
  className?: string;
}

/**
 * Draws a lucide icon in `currentColor` with a 1.75 stroke, `aria-hidden`
 * unless it has a `label`.
 */
export function Icon({
  icon: Glyph,
  size = 20,
  label,
  className,
}: IconProps): JSX.Element {
  const classes = ["cd-icon", SIZE_CLASS[size], className]
    .filter((name) => name !== undefined && name !== "")
    .join(" ");
  const a11y =
    label === undefined
      ? { "aria-hidden": true, focusable: false }
      : { role: "img", "aria-label": label };
  return (
    <Glyph
      className={classes}
      size={size}
      strokeWidth={ICON_STROKE_WIDTH}
      color="currentColor"
      {...a11y}
    />
  );
}
