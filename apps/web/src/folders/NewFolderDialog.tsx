// The "New folder" button and its modal dialog.

import { nameProblem, nameProblemMessages } from "@cheaperdrive/api";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type JSX,
  type SyntheticEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Button,
  Dialog,
  DialogTrigger,
  FieldError,
  Form,
  Heading,
  Input,
  Label,
  Modal,
  ModalOverlay,
  TextField,
} from "react-aria-components";
import { ApiError } from "../api/client";
import { useAppServices } from "../context";
import { refreshFolder } from "./queries";

/** Shown when creating the folder failed for a reason the field cannot show. */
export const CREATE_FOLDER_FAILED_MESSAGE =
  "The folder could not be created. Try again.";

/** Props of {@link NewFolderDialog}. */
export interface NewFolderDialogProps {
  /** The folder the new folder goes into. */
  parentId: string;
}

/** The "New folder" button, which opens a dialog asking for the name. */
export function NewFolderDialog({
  parentId,
}: NewFolderDialogProps): JSX.Element {
  return (
    <DialogTrigger>
      <Button>New folder</Button>
      <ModalOverlay className="modal-overlay" isDismissable>
        <Modal className="modal">
          <Dialog className="dialog">
            {({ close }) => (
              <NewFolderForm parentId={parentId} onDone={close} />
            )}
          </Dialog>
        </Modal>
      </ModalOverlay>
    </DialogTrigger>
  );
}

/** Props of {@link NewFolderForm}. */
interface NewFolderFormProps {
  parentId: string;
  /** Closes the dialog. */
  onDone: () => void;
}

/**
 * The dialog's form: a name field checked with the shared name rules before
 * sending, and the server's `name_conflict` or `invalid_name` message shown
 * on the field.
 */
function NewFolderForm({ parentId, onDone }: NewFolderFormProps): JSX.Element {
  const { api } = useAppServices();
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // A one-field dialog: start in the field.
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const create = useMutation({
    mutationFn: (folderName: string) =>
      api.createFolder({ parentId, name: folderName }),
    onSuccess: () => {
      void refreshFolder(queryClient, parentId);
      onDone();
    },
    onError: (error) => {
      if (
        error instanceof ApiError &&
        (error.code === "name_conflict" || error.code === "invalid_name") &&
        error.serverMessage !== undefined
      ) {
        setFieldError(error.serverMessage);
      } else {
        setFormError(CREATE_FOLDER_FAILED_MESSAGE);
      }
      inputRef.current?.focus();
    },
  });

  const submit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (create.isPending) return;
    setFormError(null);
    const problem = nameProblem(name);
    if (problem !== undefined) {
      setFieldError(nameProblemMessages[problem]);
      inputRef.current?.focus();
      return;
    }
    setFieldError(null);
    create.mutate(name);
  };

  return (
    <Form onSubmit={submit} validationBehavior="aria">
      <Heading slot="title">New folder</Heading>
      <TextField
        className="text-field"
        name="name"
        value={name}
        onChange={(value) => {
          setName(value);
          setFieldError(null);
        }}
        isInvalid={fieldError !== null}
      >
        <Label>Folder name</Label>
        <Input ref={inputRef} />
        <FieldError className="field-error">{fieldError}</FieldError>
      </TextField>
      {formError !== null && (
        <p className="form-error" role="alert">
          {formError}
        </p>
      )}
      <div className="dialog-actions">
        <Button type="submit" isPending={create.isPending}>
          Create
        </Button>
        <Button onPress={onDone}>Cancel</Button>
      </div>
    </Form>
  );
}
