// The owner's storage settings: where files are kept, the state of a move
// between buckets, and the form to choose another bucket.

import {
  b2Region,
  normalizeEndpoint,
  S3StorageInput,
  type SaveStorageRequest,
  type StorageSettings,
} from "@cheaperdrive/api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleExclamationPoint } from "lucide-react";
import { type JSX, type ReactNode, useRef, useState } from "react";
import { Form } from "react-aria-components";
import { ApiError } from "../api/client";
import { useAppServices } from "../context";
import { folderPath } from "../folders/paths";
import { retryListing } from "../folders/queries";
import { formatDateTime, formatSize } from "../format";
import { useRouteFocus } from "../routeFocus";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { FolderTabs } from "../ui/FolderTabs";
import { Icon } from "../ui/Icon";
import { Link } from "../ui/Link";
import { Radio, RadioGroup } from "../ui/RadioGroup";
import { Sheet } from "../ui/Sheet";
import { TextField } from "../ui/TextField";
import { STORAGE_SETTINGS_PATH } from "./paths";
import "../folders/FolderView.css";
import "./StorageView.css";

/** The heading of the storage settings page. */
export const STORAGE_HEADING = "Storage";

/** The owner's guide to choosing and preparing a bucket. */
export const STORAGE_GUIDE_URL =
  "https://github.com/AGregDev/cheaperdrive/blob/main/docs/setup/storage.md";

/** Shown when a request failed for a reason the server did not explain. */
export const STORAGE_FAILED_MESSAGE =
  "The storage settings could not be saved. Try again.";

/** How often the page reads the state of a running move. */
const MOVE_REFRESH_MS = 60_000;

const STORAGE_QUERY_KEY = ["settings", "storage"] as const;

/** `/settings/storage`. Members see only that the owner manages this. */
export function StorageView(): JSX.Element {
  const { me } = useAppServices();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useRouteFocus("settings:storage", STORAGE_HEADING, headingRef);
  return (
    <>
      <FolderTabs
        path={[
          {
            id: me.homeFolder.id,
            name: me.homeFolder.name,
            href: folderPath(me.homeFolder.id),
          },
          {
            id: "settings-storage",
            name: STORAGE_HEADING,
            href: STORAGE_SETTINGS_PATH,
          },
        ]}
      />
      <Sheet className="storage-view">
        <div className="folder-view__head">
          <h1 ref={headingRef} tabIndex={-1} className="folder-view__title">
            {STORAGE_HEADING}
          </h1>
        </div>
        <div className="storage-view__body">
          {me.user.role === "owner" ? (
            <OwnerStorage />
          ) : (
            <p>Only the family owner can change where files are kept.</p>
          )}
        </div>
      </Sheet>
    </>
  );
}

function OwnerStorage(): JSX.Element {
  const { api } = useAppServices();
  const settings = useQuery({
    queryKey: STORAGE_QUERY_KEY,
    queryFn: ({ signal }) => api.getStorageSettings(signal),
    retry: retryListing,
    refetchInterval: (query) =>
      query.state.data?.move == null ? false : MOVE_REFRESH_MS,
  });
  if (settings.data !== undefined) {
    return (
      <>
        <CurrentStorage settings={settings.data} />
        <StorageForm settings={settings.data} />
      </>
    );
  }
  if (settings.isError) {
    return (
      <>
        <p role="alert">The storage settings could not be loaded.</p>
        <div>
          <Button
            onPress={() => {
              void settings.refetch();
            }}
            isPending={settings.isFetching}
          >
            Try again
          </Button>
        </div>
      </>
    );
  }
  return <p role="status">Loading the storage settings…</p>;
}

/** "1 file" or "1,204 files". */
function fileCount(count: number): string {
  return `${new Intl.NumberFormat().format(count)} ${count === 1 ? "file" : "files"}`;
}

/** Where files are now, and what the move job is doing. */
function CurrentStorage({
  settings,
}: {
  settings: StorageSettings;
}): JSX.Element {
  const { active, move, oldCopies } = settings;
  return (
    <section className="storage-view__section" aria-labelledby="storage-now">
      <h2 id="storage-now" className="storage-view__title">
        Where new files go
      </h2>
      {active.backend === "r2" ? (
        <p>Cloudflare R2, in the bucket that was set up with cheaperdrive.</p>
      ) : (
        <>
          <p>
            {active.preset === "b2" ? "Backblaze B2" : active.endpoint}, in the
            bucket <strong>{active.bucket}</strong>.
          </p>
          <p className="storage-view__note">
            Key ending in {active.accessKeyHint}, saved{" "}
            {formatDateTime(active.updatedAt)}.
          </p>
        </>
      )}
      {move !== null && (
        <p>
          Moving {fileCount(move.filesLeft)} ({formatSize(move.bytesLeft)}) here
          from the previous bucket. Everyone can keep using them meanwhile.
        </p>
      )}
      {move !== null && move.filesFailing > 0 && (
        <Message kind="error">
          {fileCount(move.filesFailing)} could not be copied yet. cheaperdrive
          keeps trying. If this stays, check that the keys of both buckets still
          work.
        </Message>
      )}
      {oldCopies !== null && (
        <p className="storage-view__note">
          {oldCopies.deleteAfter === null
            ? `The previous bucket still has copies of ${fileCount(oldCopies.files)}. They are deleted 7 days after the last file has moved.`
            : `The previous bucket still has copies of ${fileCount(oldCopies.files)}. They are deleted from ${formatDateTime(oldCopies.deleteAfter)}.`}
        </p>
      )}
    </section>
  );
}

/** A result under the form: an icon and words, never colour alone. */
function Message({
  kind,
  children,
}: {
  kind: "error" | "success";
  children: ReactNode;
}): JSX.Element {
  return (
    <p className={`storage-view__message storage-view__message--${kind}`}>
      <Icon
        icon={kind === "error" ? CircleExclamationPoint : CircleCheck}
        size={16}
      />
      <span>{children}</span>
    </p>
  );
}

/** The form's choices. */
type Choice = "r2" | "b2" | "custom";

/** What the person typed. */
interface Fields {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

type FieldErrors = Partial<Record<keyof Fields, string>>;

const FIELD_ERRORS: Record<keyof Fields, string> = {
  endpoint: "Enter the endpoint, for example s3.us-west-004.backblazeb2.com.",
  bucket: "Enter the bucket's name: letters, digits, hyphens and full stops.",
  region: "Enter the region your provider gives for this bucket.",
  accessKeyId: "Enter the key ID, without spaces.",
  secretAccessKey: "Enter the secret key, without spaces.",
};

const FIELD_ORDER = [
  "endpoint",
  "bucket",
  "region",
  "accessKeyId",
  "secretAccessKey",
] as const;

/**
 * Checks the fields and builds the request.
 * @param choice The kind of bucket.
 * @param fields What the person typed.
 * @returns The request, or a message for each field that needs a change.
 */
export function readForm(
  choice: "b2" | "custom",
  fields: Fields,
): { input: S3StorageInput } | { errors: FieldErrors } {
  const endpoint = normalizeEndpoint(fields.endpoint) ?? "";
  const region = choice === "b2" ? b2Region(endpoint) : fields.region.trim();
  if (choice === "b2" && region === undefined) {
    return { errors: { endpoint: FIELD_ERRORS.endpoint } };
  }
  const parsed = S3StorageInput.safeParse({
    backend: "s3",
    preset: choice,
    endpoint,
    region,
    bucket: fields.bucket.trim(),
    accessKeyId: fields.accessKeyId.trim(),
    secretAccessKey: fields.secretAccessKey.trim(),
  });
  if (parsed.success) {
    return { input: parsed.data };
  }
  const wrong = new Set(parsed.error.issues.map((issue) => issue.path[0]));
  const errors: FieldErrors = {};
  for (const name of FIELD_ORDER) {
    if (wrong.has(name)) errors[name] = FIELD_ERRORS[name];
  }
  return { errors };
}

/** Whether saving `request` starts a move, or only replaces the key. */
function changesBucket(
  request: SaveStorageRequest,
  { active }: StorageSettings,
): boolean {
  if (request.backend === "r2" || active.backend === "r2") {
    return request.backend !== active.backend;
  }
  return (
    request.endpoint !== active.endpoint || request.bucket !== active.bucket
  );
}

function failureText(error: unknown): string {
  return error instanceof ApiError &&
    error.code !== "internal" &&
    error.serverMessage !== undefined
    ? error.serverMessage
    : STORAGE_FAILED_MESSAGE;
}

/** The form to test and save a bucket. The key fields never show a saved key. */
function StorageForm({ settings }: { settings: StorageSettings }): JSX.Element {
  const { api } = useAppServices();
  const queryClient = useQueryClient();
  const { active } = settings;
  const formRef = useRef<HTMLFormElement>(null);
  const [choice, setChoice] = useState<Choice>(
    active.backend === "r2" ? "r2" : active.preset,
  );
  const [fields, setFields] = useState<Fields>({
    endpoint: active.backend === "s3" ? active.endpoint : "",
    bucket: active.backend === "s3" ? active.bucket : "",
    region: active.backend === "s3" ? active.region : "",
    accessKeyId: "",
    secretAccessKey: "",
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [confirming, setConfirming] = useState<SaveStorageRequest | null>(null);
  const [result, setResult] = useState<{
    kind: "error" | "success";
    text: string;
  } | null>(null);

  const test = useMutation({
    mutationFn: (input: S3StorageInput) => api.testStorage(input),
    onSuccess: () => {
      setResult({
        kind: "success",
        text: "The connection works. Nothing has been saved yet.",
      });
    },
    onError: (error) => {
      setResult({ kind: "error", text: failureText(error) });
    },
    // Keeps the secret out of the mutation cache once the request is done.
    gcTime: 0,
  });
  const save = useMutation({
    mutationFn: (request: SaveStorageRequest) => api.saveStorage(request),
    onSuccess: (saved) => {
      queryClient.setQueryData(STORAGE_QUERY_KEY, saved);
      setFields((old) => ({ ...old, accessKeyId: "", secretAccessKey: "" }));
      setResult({
        kind: "success",
        text:
          saved.move === null
            ? "Saved."
            : "Saved. cheaperdrive is now moving the files.",
      });
    },
    onError: (error) => {
      setResult({ kind: "error", text: failureText(error) });
    },
    gcTime: 0,
  });
  const busy = test.isPending || save.isPending;

  /** Saves, and then forgets the request: it holds the secret key. */
  const submit = (request: SaveStorageRequest): void => {
    save.mutate(request, {
      onSettled: () => {
        save.reset();
      },
    });
  };

  /** Reads the form, or shows what to fix and focuses the first such field. */
  const read = (): SaveStorageRequest | null => {
    setResult(null);
    if (choice === "r2") {
      return { backend: "r2" };
    }
    const form = readForm(choice, fields);
    if ("input" in form) {
      setErrors({});
      return form.input;
    }
    setErrors(form.errors);
    const first = FIELD_ORDER.find((name) => form.errors[name] !== undefined);
    formRef.current
      ?.querySelector<HTMLInputElement>(`input[name="${first ?? ""}"]`)
      ?.focus();
    return null;
  };

  const field = (
    name: keyof Fields,
    label: string,
    extra: { description?: string; type?: "password" } = {},
  ): JSX.Element => (
    <TextField
      label={label}
      name={name}
      value={fields[name]}
      onChange={(value) => {
        setFields((old) => ({ ...old, [name]: value }));
        setErrors((old) => ({ ...old, [name]: undefined }));
      }}
      autoComplete="off"
      spellCheck="false"
      {...extra}
      {...(errors[name] === undefined ? {} : { errorMessage: errors[name] })}
    />
  );

  const unchanged = choice === "r2" && active.backend === "r2";
  const blocked = choice !== "r2" && !settings.canStoreKeys;
  return (
    <section className="storage-view__section" aria-labelledby="storage-change">
      <h2 id="storage-change" className="storage-view__title">
        Change the storage
      </h2>
      <Form
        ref={formRef}
        className="storage-form"
        validationBehavior="aria"
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || unchanged || blocked) return;
          const request = read();
          if (request === null) return;
          if (changesBucket(request, settings)) {
            setConfirming(request);
          } else {
            submit(request);
          }
        }}
      >
        <RadioGroup
          label="Keep files in"
          value={choice}
          isDisabled={busy}
          onChange={(value) => {
            if (value === "r2" || value === "b2" || value === "custom") {
              setChoice(value);
              setErrors({});
              setResult(null);
            }
          }}
        >
          <Radio
            value="r2"
            description="Set up with cheaperdrive. Nothing to configure."
          >
            Cloudflare R2
          </Radio>
          <Radio
            value="b2"
            description="Needs a Backblaze account, a bucket and a key."
          >
            Backblaze B2
          </Radio>
          <Radio
            value="custom"
            description="Any provider with an S3-compatible address."
          >
            Another S3-compatible service
          </Radio>
        </RadioGroup>

        {blocked && (
          <Message kind="error">
            Keys cannot be saved yet: the MASTER_KEY secret is missing from the
            Worker.{" "}
            <Link variant="inline" href={STORAGE_GUIDE_URL}>
              See the storage guide
            </Link>
          </Message>
        )}
        {choice !== "r2" && !blocked && (
          <>
            <p className="storage-view__note">
              The{" "}
              <Link variant="inline" href={STORAGE_GUIDE_URL}>
                storage guide
              </Link>{" "}
              shows how to create the bucket and the key.
            </p>
            {field("endpoint", "Endpoint", {
              description:
                choice === "b2"
                  ? "On the bucket's page at Backblaze, for example s3.us-west-004.backblazeb2.com."
                  : "The address your provider gives for its S3 API.",
            })}
            {field("bucket", "Bucket name")}
            {choice === "custom" && field("region", "Region")}
            {field("accessKeyId", choice === "b2" ? "keyID" : "Access key ID")}
            {field(
              "secretAccessKey",
              choice === "b2" ? "applicationKey" : "Secret access key",
              {
                type: "password",
                description:
                  "Stored encrypted. cheaperdrive never shows it again.",
              },
            )}
          </>
        )}

        <div className="storage-form__actions">
          {choice !== "r2" && (
            <Button
              isDisabled={blocked || save.isPending}
              isPending={test.isPending}
              onPress={() => {
                const request = read();
                if (request?.backend === "s3") {
                  test.mutate(request, {
                    onSettled: () => {
                      test.reset();
                    },
                  });
                }
              }}
            >
              Test connection
            </Button>
          )}
          <Button
            type="submit"
            variant="primary"
            isDisabled={unchanged || blocked || test.isPending}
            isPending={save.isPending}
          >
            Save
          </Button>
        </div>
        <div role="status">
          {result !== null && (
            <Message kind={result.kind}>{result.text}</Message>
          )}
        </div>
      </Form>
      <Dialog
        title="Move all files?"
        role="alertdialog"
        isOpen={confirming !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setConfirming(null);
        }}
        actions={({ close }) => (
          <>
            <Button onPress={close}>Cancel</Button>
            <Button
              variant="primary"
              onPress={() => {
                if (confirming !== null) submit(confirming);
                close();
              }}
            >
              Move files
            </Button>
          </>
        )}
      >
        <p>
          New files go to{" "}
          {confirming?.backend === "s3" ? (
            <strong>{confirming.bucket}</strong>
          ) : (
            "Cloudflare R2"
          )}{" "}
          at once. cheaperdrive then copies the existing files there in the
          background, which can take hours or days.
        </p>
        <p>
          7 days after the last file has moved, the copies in the previous
          bucket are deleted. Until then you may pay for both.
        </p>
      </Dialog>
    </section>
  );
}
