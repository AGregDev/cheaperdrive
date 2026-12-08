// A labelled text input with an optional description and error message.

import { CircleExclamationPoint } from "lucide-react";
import type { JSX, Ref } from "react";
import {
  FieldError,
  Input,
  Label,
  TextField as RACTextField,
  type TextFieldProps as RACTextFieldProps,
  Text,
} from "react-aria-components";
import { Icon } from "./Icon";
import "./TextField.css";

/** Props of {@link TextField}. */
export interface TextFieldProps extends Omit<
  RACTextFieldProps,
  "children" | "className" | "style"
> {
  /** The visible label, in sentence case. */
  label: string;
  /** A hint under the label, read with the field. */
  description?: string;
  /**
   * The error shown under the input. Passing it marks the field invalid
   * unless `isInvalid` says otherwise; without it the browser's own
   * validation message is shown.
   */
  errorMessage?: string;
  /** The `<input>`, for moving focus to it. */
  inputRef?: Ref<HTMLInputElement>;
  /** The input's placeholder; never a replacement for the label. */
  placeholder?: string;
  /** Extra class names. */
  className?: string;
}

/**
 * A React Aria text field: label, a 44 px input, an optional description and
 * an error that shows an icon, a thicker edge and the message, so it never
 * relies on colour alone.
 */
export function TextField({
  label,
  description,
  errorMessage,
  inputRef,
  placeholder,
  className,
  ...rest
}: TextFieldProps): JSX.Element {
  const classes = ["cd-text-field", className]
    .filter((name) => name !== undefined && name !== "")
    .join(" ");
  return (
    <RACTextField
      {...rest}
      isInvalid={rest.isInvalid ?? errorMessage !== undefined}
      className={classes}
    >
      <Label className="cd-text-field__label">{label}</Label>
      {description !== undefined && (
        <Text slot="description" className="cd-text-field__description">
          {description}
        </Text>
      )}
      <Input
        className="cd-text-field__input"
        {...(inputRef === undefined ? {} : { ref: inputRef })}
        {...(placeholder === undefined ? {} : { placeholder })}
      />
      <FieldError className="cd-text-field__error">
        {({ validationErrors }) => (
          <>
            <Icon icon={CircleExclamationPoint} size={16} />
            <span>{errorMessage ?? validationErrors.join(" ")}</span>
          </>
        )}
      </FieldError>
    </RACTextField>
  );
}
