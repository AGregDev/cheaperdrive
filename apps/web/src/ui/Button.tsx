// The moulded button: four variants, an optional leading icon, an icon-only
// mode, and React Aria's pending state.

import { LoaderCircle, type LucideIcon } from "lucide-react";
import type { JSX, ReactNode } from "react";
import {
  ProgressBar,
  Button as RACButton,
  type ButtonProps as RACButtonProps,
} from "react-aria-components";
import { Icon } from "./Icon";
import "./Button.css";

/**
 * How much a button stands out.
 * - `primary`: the green filled button, for the one main action of a view.
 * - `secondary`: the clear moulded button, for other actions.
 * - `quiet`: no rim, for low-emphasis actions.
 * - `danger`: outlined in the danger colour until hovered or focused, for
 *   Cancel-type and destructive actions.
 */
export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger";

/** Height: `regular` is 48 px, `small` 44 px (still a full target). */
export type ButtonSize = "regular" | "small";

/** What a pending button adds to its name by default: "Create, in progress". */
export const DEFAULT_PENDING_LABEL = "in progress";

/** Props every button takes. */
interface ButtonBaseProps extends Omit<
  RACButtonProps,
  "children" | "className" | "style"
> {
  /** Default `secondary`. */
  variant?: ButtonVariant;
  /** Default `regular`. */
  size?: ButtonSize;
  /** Extra class names. */
  className?: string;
  /**
   * The progress bar's name while `isPending`; screen readers hear the
   * button's label and then this.
   */
  pendingLabel?: string;
}

/** A button with a visible text label and an optional leading icon. */
export interface TextButtonProps extends ButtonBaseProps {
  iconOnly?: false;
  /** A lucide icon before the label. */
  icon?: LucideIcon;
  /** The label, in sentence case. */
  children: ReactNode;
}

/** A button that shows only an icon; its name must come from `aria-label`. */
export interface IconOnlyButtonProps extends ButtonBaseProps {
  iconOnly: true;
  /** The icon that stands for the action. */
  icon: LucideIcon;
  /** The accessible name, required because nothing visible names it. */
  "aria-label": string;
  children?: never;
}

/** Props of {@link Button}. */
export type ButtonProps = TextButtonProps | IconOnlyButtonProps;

/**
 * A React Aria button in the cheaperdrive style. Pressing sinks it 2 px;
 * while `isPending` it keeps its width, shows a small spinner (a React Aria
 * progress bar, so the state is announced) and ignores presses.
 */
export function Button(props: ButtonProps): JSX.Element {
  const {
    variant = "secondary",
    size = "regular",
    className,
    pendingLabel = DEFAULT_PENDING_LABEL,
    icon,
    iconOnly,
    children,
    isPending,
    ...rest
  } = props;
  const classes = [
    "cd-button",
    `cd-button--${variant}`,
    size === "small" ? "cd-button--small" : undefined,
    iconOnly === true ? "cd-button--icon-only" : undefined,
    className,
  ]
    .filter((name) => name !== undefined && name !== "")
    .join(" ");
  return (
    <RACButton
      {...rest}
      {...(isPending === undefined ? {} : { isPending })}
      className={classes}
    >
      <span className="cd-button__content">
        {icon !== undefined && <Icon icon={icon} />}
        {iconOnly !== true && (
          <span className="cd-button__label">{children}</span>
        )}
      </span>
      {isPending === true && (
        <ProgressBar
          aria-label={pendingLabel}
          isIndeterminate
          className="cd-button__spinner"
        >
          <Icon icon={LoaderCircle} className="cd-button__spinner-icon" />
        </ProgressBar>
      )}
    </RACButton>
  );
}
