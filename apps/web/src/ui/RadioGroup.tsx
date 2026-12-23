// A group of radio buttons, each with a label and an optional hint.

import type { JSX, ReactNode } from "react";
import {
  Label,
  RadioGroup as RACRadioGroup,
  type RadioGroupProps as RACRadioGroupProps,
  RadioButton,
  RadioField,
  type RadioFieldProps,
  Text,
} from "react-aria-components";
import "./RadioGroup.css";

/** Props of {@link RadioGroup}. */
export interface RadioGroupProps extends Omit<
  RACRadioGroupProps,
  "children" | "className" | "style"
> {
  /** The visible label of the group, in sentence case. */
  label: string;
  /** The {@link Radio} choices. */
  children: ReactNode;
}

/** A React Aria radio group: one choice, moved with the arrow keys. */
export function RadioGroup({
  label,
  children,
  ...rest
}: RadioGroupProps): JSX.Element {
  return (
    <RACRadioGroup {...rest} className="cd-radio-group">
      <Label className="cd-radio-group__label">{label}</Label>
      {children}
    </RACRadioGroup>
  );
}

/** Props of {@link Radio}. */
export interface RadioProps extends Omit<
  RadioFieldProps,
  "children" | "className" | "style"
> {
  /** The label, in sentence case. */
  children: ReactNode;
  /** A hint under the label, read with the choice. */
  description?: string;
}

/**
 * One choice of a {@link RadioGroup}. A dot marks the selected one, so the
 * state never depends on colour alone.
 */
export function Radio({
  children,
  description,
  ...rest
}: RadioProps): JSX.Element {
  return (
    <RadioField {...rest} className="cd-radio-field">
      <RadioButton className="cd-radio">
        <span className="cd-radio__ring" aria-hidden="true" />
        <span className="cd-radio__label">{children}</span>
      </RadioButton>
      {description !== undefined && (
        <Text slot="description" className="cd-radio__description">
          {description}
        </Text>
      )}
    </RadioField>
  );
}
