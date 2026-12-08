// A checkbox with a drawn 24 px box inside a 44 px target.

import { Check, CircleExclamationPoint, Minus } from "lucide-react";
import type { JSX, ReactNode } from "react";
import {
  CheckboxButton,
  CheckboxField,
  type CheckboxFieldProps,
  FieldError,
} from "react-aria-components";
import { Icon } from "./Icon";
import "./Checkbox.css";

/** Props of {@link Checkbox}. */
export interface CheckboxProps extends Omit<
  CheckboxFieldProps,
  "children" | "className" | "style"
> {
  /** The label, in sentence case. Clicking it toggles the box. */
  children: ReactNode;
  /**
   * The error shown under the checkbox. Passing it marks the checkbox
   * invalid unless `isInvalid` says otherwise.
   */
  errorMessage?: string;
  /** Extra class names. */
  className?: string;
}

/**
 * A React Aria checkbox (CheckboxField with a CheckboxButton, which replace
 * the deprecated Checkbox in react-aria-components 1.22). The box shows a
 * check when selected and a dash when indeterminate, so the state never
 * depends on colour alone.
 */
export function Checkbox({
  children,
  errorMessage,
  className,
  ...rest
}: CheckboxProps): JSX.Element {
  const classes = ["cd-checkbox-field", className]
    .filter((name) => name !== undefined && name !== "")
    .join(" ");
  return (
    <CheckboxField
      {...rest}
      isInvalid={rest.isInvalid ?? errorMessage !== undefined}
      className={classes}
    >
      <CheckboxButton className="cd-checkbox">
        {({ isSelected, isIndeterminate }) => (
          <>
            <span className="cd-checkbox__box" aria-hidden="true">
              {isIndeterminate ? (
                <Icon icon={Minus} size={16} />
              ) : (
                isSelected && <Icon icon={Check} size={16} />
              )}
            </span>
            <span className="cd-checkbox__label">{children}</span>
          </>
        )}
      </CheckboxButton>
      <FieldError className="cd-checkbox__error">
        {({ validationErrors }) => {
          const message = errorMessage ?? validationErrors.join(" ");
          // No icon without words: the error must not be colour and a glyph alone.
          return message === "" ? null : (
            <>
              <Icon icon={CircleExclamationPoint} size={16} />
              <span>{message}</span>
            </>
          );
        }}
      </FieldError>
    </CheckboxField>
  );
}
