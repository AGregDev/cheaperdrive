// A labelled progress bar with its value text, or an indeterminate one.

import type { JSX } from "react";
import {
  Label,
  ProgressBar as RACProgressBar,
  type ProgressBarProps as RACProgressBarProps,
} from "react-aria-components";
import "./base.css";
import "./ProgressBar.css";

/** Props of {@link ProgressBar}. */
export interface ProgressBarProps extends Omit<
  RACProgressBarProps,
  "children" | "className" | "style"
> {
  /** The visible label, for example the file name or "Uploading". */
  label: string;
  /** Hide the label visually but keep it as the accessible name. */
  hideLabel?: boolean;
  /** Extra class names. */
  className?: string;
}

/**
 * A React Aria progress bar: the label and value text (React Aria's
 * percentage unless `valueLabel` is given, for example "12 MB of 40 MB")
 * above a track with the accent fill. `isIndeterminate` shows a moving
 * bar and no value.
 */
export function ProgressBar({
  label,
  hideLabel = false,
  className,
  ...rest
}: ProgressBarProps): JSX.Element {
  const classes = ["cd-progress", className]
    .filter((name) => name !== undefined && name !== "")
    .join(" ");
  return (
    <RACProgressBar {...rest} className={classes}>
      {({ percentage, valueText, isIndeterminate }) => (
        <>
          <span className="cd-progress__head">
            <Label
              className={
                hideLabel
                  ? "cd-progress__label cd-visually-hidden"
                  : "cd-progress__label"
              }
            >
              {label}
            </Label>
            {!isIndeterminate && (
              <span className="cd-progress__value">{valueText}</span>
            )}
          </span>
          <span className="cd-progress__track" aria-hidden="true">
            <span
              className={
                isIndeterminate
                  ? "cd-progress__fill cd-progress__fill--indeterminate"
                  : "cd-progress__fill"
              }
              // The one dynamic value: the fill's width.
              style={
                isIndeterminate
                  ? undefined
                  : { width: `${String(percentage ?? 0)}%` }
              }
            />
          </span>
        </>
      )}
    </RACProgressBar>
  );
}
