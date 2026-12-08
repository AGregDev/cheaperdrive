// Links: standalone, inside running text, or quiet (a row's name).

import type { JSX } from "react";
import {
  Link as RACLink,
  type LinkProps as RACLinkProps,
} from "react-aria-components";
import "./Link.css";

/**
 * - `standalone`: link colour, underlined under the pointer.
 * - `inline`: inside running text, always underlined.
 * - `quiet`: ink colour, underlined under the pointer; for a row's name.
 */
export type LinkVariant = "standalone" | "inline" | "quiet";

/** Props of {@link Link}. */
export interface LinkProps extends Omit<RACLinkProps, "className" | "style"> {
  /** Default `standalone`. */
  variant?: LinkVariant;
  /** Extra class names. */
  className?: string;
}

/**
 * A React Aria link. With the app's RouterProvider an `href` inside the app
 * navigates on the client.
 */
export function Link({
  variant = "standalone",
  className,
  ...rest
}: LinkProps): JSX.Element {
  const classes = ["cd-link", `cd-link--${variant}`, className]
    .filter((name) => name !== undefined && name !== "")
    .join(" ");
  return <RACLink {...rest} className={classes} />;
}
