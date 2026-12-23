// The form that asks for one name: a new folder's, or a new one for something.

import { nameProblem, nameProblemMessages } from "@cheaperdrive/api";
import { useMutation } from "@tanstack/react-query";
import { CircleExclamationPoint } from "lucide-react";
import {
  type JSX,
  type SyntheticEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { Form } from "react-aria-components";
import { ApiError } from "../api/client";
import { Button } from "../ui/Button";
import { DialogActions } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { TextField } from "../ui/TextField";
import "./NewFolderDialog.css";

/** Props of {@link NameForm}. */
export interface NameFormProps {
  /** The field's label. */
  label: string;
  /** The name to start from. Default empty. */
  initialName?: string;
  /** How much of `initialName` starts out selected, from its first letter. */
  selectedLength?: number;
  /** The label of the button that sends the form. */
  submitLabel: string;
  /** Shown when saving failed for a reason the field cannot show. */
  failedMessage: string;
  /** Why a name cannot be used, or undefined. Default: the rules for items. */
  problemWith?: (name: string) => string | undefined;
  /** Saves the name; rejects with an {@link ApiError}. */
  save: (name: string) => Promise<unknown>;
  /** Closes the dialog. */
  onDone: () => void;
}

/** What the shared rules for files and folders say about a name. */
function itemNameProblem(name: string): string | undefined {
  const problem = nameProblem(name);
  return problem === undefined ? undefined : nameProblemMessages[problem];
}

/**
 * A name field checked with the shared name rules before sending, and the
 * server's `name_conflict` or `invalid_name` message shown on the field.
 */
export function NameForm({
  label,
  initialName = "",
  selectedLength = 0,
  submitLabel,
  failedMessage,
  problemWith = itemNameProblem,
  save,
  onDone,
}: NameFormProps): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(initialName);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // A one-field dialog: start in the field.
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.setSelectionRange(0, selectedLength);
  }, [selectedLength]);

  const saving = useMutation({
    mutationFn: save,
    onSuccess: onDone,
    onError: (error) => {
      if (
        error instanceof ApiError &&
        (error.code === "name_conflict" || error.code === "invalid_name") &&
        error.serverMessage !== undefined
      ) {
        setFieldError(error.serverMessage);
      } else {
        setFormError(failedMessage);
      }
      inputRef.current?.focus();
    },
  });

  const submit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (saving.isPending) return;
    setFormError(null);
    const problem = problemWith(name);
    if (problem !== undefined) {
      setFieldError(problem);
      inputRef.current?.focus();
      return;
    }
    setFieldError(null);
    saving.mutate(name);
  };

  return (
    // "aria": the field's error shows without the browser's own bubble.
    <Form
      onSubmit={submit}
      validationBehavior="aria"
      className="new-folder-form"
    >
      <TextField
        label={label}
        name="name"
        value={name}
        onChange={(value) => {
          setName(value);
          setFieldError(null);
        }}
        inputRef={inputRef}
        {...(fieldError === null ? {} : { errorMessage: fieldError })}
      />
      {formError !== null && (
        <p className="new-folder-form__error" role="alert">
          <Icon icon={CircleExclamationPoint} size={16} />
          <span>{formError}</span>
        </p>
      )}
      <DialogActions>
        <Button onPress={onDone}>Cancel</Button>
        <Button type="submit" variant="primary" isPending={saving.isPending}>
          {submitLabel}
        </Button>
      </DialogActions>
    </Form>
  );
}
