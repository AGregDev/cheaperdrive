// A row's Share button and its dialog: choose how long the link works, then
// copy the link, which is shown this once.

import {
  type CreateShareRequest,
  DEFAULT_SHARE_EXPIRY_DAYS,
  SHARE_EXPIRY_DAYS,
  type ShareTargetKind,
} from "@cheaperdrive/api";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CircleExclamationPoint, Share2 } from "lucide-react";
import {
  type JSX,
  type SyntheticEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { Form } from "react-aria-components";
import { useAppServices } from "../context";
import { Button } from "../ui/Button";
import { Dialog, DialogActions, DialogTrigger } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { Radio, RadioGroup } from "../ui/RadioGroup";
import { TextField } from "../ui/TextField";
import { SHARES_QUERY_KEY } from "./queries";
import "../folders/NewFolderDialog.css";

/** Shown when the server did not make the link. */
export const SHARE_FAILED_MESSAGE = "The link could not be created. Try again.";
/** Shown, and read out, once the link is on the clipboard. */
export const COPIED_MESSAGE = "Link copied.";
/** Shown when the browser refuses to write to the clipboard. */
export const COPY_FAILED_MESSAGE =
  "The browser did not allow copying. The link is selected: copy it yourself.";

/** Props of {@link ShareDialog}. */
export interface ShareDialogProps {
  /** File or folder. */
  kind: ShareTargetKind;
  /** The file's or folder's id. */
  targetId: string;
  /** Its name, which completes the button's accessible name. */
  name: string;
}

/** The Share button of one file or folder, which opens the dialog. */
export function ShareDialog({
  kind,
  targetId,
  name,
}: ShareDialogProps): JSX.Element {
  // Lives here, not in the dialog, because it decides how the dialog closes.
  const [url, setUrl] = useState<string | null>(null);
  return (
    <DialogTrigger
      onOpenChange={(isOpen) => {
        if (isOpen) setUrl(null);
      }}
    >
      <Button
        icon={Share2}
        iconOnly
        variant="quiet"
        size="small"
        aria-label={`Share ${name}`}
      />
      {/* A press beside the dialog must not lose a link shown only once. */}
      <Dialog
        title={`Share ${name}`}
        isDismissable={url === null}
        isKeyboardDismissable
      >
        {({ close }) =>
          url === null ? (
            <ExpiryForm
              target={{ kind, id: targetId }}
              onCreated={setUrl}
              onCancel={close}
            />
          ) : (
            <NewLink url={url} onDone={close} />
          )
        }
      </Dialog>
    </DialogTrigger>
  );
}

/** The radio value of a link without an end date. */
const NEVER = "never";

/** Props of {@link ExpiryForm}. */
interface ExpiryFormProps {
  target: CreateShareRequest["target"];
  /** Called with the full address of the new link. */
  onCreated: (url: string) => void;
  onCancel: () => void;
}

/** Step 1: what the link opens, and how long it works. */
function ExpiryForm({
  target,
  onCreated,
  onCancel,
}: ExpiryFormProps): JSX.Element {
  const { api } = useAppServices();
  const queryClient = useQueryClient();
  const [choice, setChoice] = useState(String(DEFAULT_SHARE_EXPIRY_DAYS));
  const create = useMutation({
    mutationFn: () =>
      api.createShare({
        target,
        expiresInDays:
          SHARE_EXPIRY_DAYS.find((days) => String(days) === choice) ?? null,
      }),
    onSuccess: ({ path }) => {
      void queryClient.invalidateQueries({ queryKey: SHARES_QUERY_KEY });
      onCreated(new URL(path, window.location.origin).href);
    },
  });
  const submit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!create.isPending) create.mutate();
  };
  return (
    <Form onSubmit={submit} className="new-folder-form">
      <p>
        {target.kind === "file"
          ? "Anyone with the link can download this file, without signing in."
          : "Anyone with the link can see and download everything in this folder, without signing in. That includes what is added later."}
      </p>
      <RadioGroup
        label="How long the link works"
        value={choice}
        onChange={setChoice}
      >
        {SHARE_EXPIRY_DAYS.map((days) => (
          <Radio key={days} value={String(days)}>
            {`${String(days)} days`}
          </Radio>
        ))}
        <Radio value={NEVER}>Until someone turns it off</Radio>
      </RadioGroup>
      {create.isError && (
        <p className="new-folder-form__error" role="alert">
          <Icon icon={CircleExclamationPoint} size={16} />
          <span>{SHARE_FAILED_MESSAGE}</span>
        </p>
      )}
      <DialogActions>
        <Button onPress={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" isPending={create.isPending}>
          Create link
        </Button>
      </DialogActions>
    </Form>
  );
}

/** Props of {@link NewLink}. */
interface NewLinkProps {
  url: string;
  onDone: () => void;
}

/** Step 2: the link, selected and ready to copy. */
function NewLink({ url, onDone }: NewLinkProps): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState("");
  const select = (): void => {
    inputRef.current?.focus();
    inputRef.current?.select();
  };
  // The button that was pressed is gone, so focus moves to the link.
  useEffect(select, []);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(url);
      setMessage(COPIED_MESSAGE);
    } catch {
      select();
      setMessage(COPY_FAILED_MESSAGE);
    }
  };
  return (
    <div className="new-folder-form">
      <TextField
        label="Link"
        description="Copy it now: it is not shown again."
        value={url}
        isReadOnly
        inputRef={inputRef}
      />
      <p>
        You can turn it off at any time under Shared links in the account menu.
      </p>
      <p role="status">{message}</p>
      <DialogActions>
        <Button onPress={onDone}>Done</Button>
        <Button
          variant="primary"
          onPress={() => {
            void copy();
          }}
        >
          Copy link
        </Button>
      </DialogActions>
    </div>
  );
}
