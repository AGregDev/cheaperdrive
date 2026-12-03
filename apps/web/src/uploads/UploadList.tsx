// The upload list, the live region for finished and failed files, and the
// same-name dialog.

import { type JSX, useEffect, useState } from "react";
import {
  Button,
  CheckboxButton,
  CheckboxField,
  Dialog,
  Heading,
  Modal,
  ModalOverlay,
  ProgressBar,
} from "react-aria-components";
import { useAppServices } from "../context";
import { formatSize } from "../format";
import type { ConflictPrompt, UploadItem } from "./queue";
import { useUploadSnapshot } from "./useUploads";

/**
 * The status shown for an upload.
 * @param item The upload.
 * @returns For example `Uploading` or `Failed: This file is too large.`
 */
export function uploadStatusText(item: UploadItem): string {
  switch (item.status) {
    case "waiting":
      return "Waiting";
    case "uploading":
      return "Uploading";
    case "finishing":
      return "Finishing";
    case "done":
      return "Done";
    case "skipped":
      return "Skipped";
    case "cancelled":
      return "Cancelled";
    case "failed":
      return `Failed: ${item.error ?? "Something went wrong."}`;
  }
}

/**
 * The progress bar's value text.
 * @param item The upload.
 * @returns For example `12 MB of 40 MB`.
 */
export function progressText(item: UploadItem): string {
  return `${formatSize(item.bytesSent)} of ${formatSize(item.size)}`;
}

/** The "Uploads" region: one row per file of this page's session. */
export function UploadList(): JSX.Element | null {
  const { items } = useUploadSnapshot();
  if (items.length === 0) return null;
  return (
    <section className="uploads" aria-labelledby="uploads-heading">
      <h2 id="uploads-heading">Uploads</h2>
      <ul className="upload-list">
        {items.map((item) => (
          <UploadRow key={item.id} item={item} />
        ))}
      </ul>
    </section>
  );
}

/** One file: name, progress, status and its action buttons. */
function UploadRow({ item }: { item: UploadItem }): JSX.Element {
  const { uploads } = useAppServices();
  return (
    <li className="upload-row">
      <span className="upload-name">{item.name}</span>
      <ProgressBar
        className="progress"
        aria-label={item.name}
        value={
          item.size === 0 ? (item.status === "done" ? 1 : 0) : item.bytesSent
        }
        maxValue={Math.max(item.size, 1)}
        valueLabel={progressText(item)}
      >
        {({ percentage, valueText }) => (
          <>
            <span className="progress-text">{valueText}</span>
            <span className="progress-track" aria-hidden="true">
              <span
                className="progress-fill"
                style={{ width: `${String(percentage ?? 0)}%` }}
              />
            </span>
          </>
        )}
      </ProgressBar>
      <span className="upload-status">{uploadStatusText(item)}</span>
      {item.savedAs !== null && item.status === "done" && (
        <span className="upload-saved-as">{`Saved as ${item.savedAs}`}</span>
      )}
      <span className="upload-actions">
        {item.status === "failed" && (
          <Button
            onPress={() => {
              uploads.retry(item.id);
            }}
          >
            Retry<span className="visually-hidden"> {item.name}</span>
          </Button>
        )}
        {/* No Cancel once the file may be stored: see UploadItem.canCancel. */}
        {item.canCancel && (
          <Button
            onPress={() => {
              void uploads.cancel(item.id);
            }}
          >
            Cancel<span className="visually-hidden"> {item.name}</span>
          </Button>
        )}
      </span>
    </li>
  );
}

/**
 * A polite live region that announces each finished or failed file once.
 * Progress is never announced. It is always in the page, so screen readers
 * pick up the first message too.
 */
export function UploadAnnouncer(): JSX.Element {
  const { announcements } = useUploadSnapshot();
  return (
    <div
      className="visually-hidden"
      aria-live="polite"
      aria-relevant="additions"
    >
      {announcements.map((a) => (
        <p key={a.id}>{a.text}</p>
      ))}
    </div>
  );
}

/**
 * Warns before leaving the page while files are still uploading, or while a
 * failed file still holds an upload session (its space stays reserved until
 * the session expires; Retry or Cancel would settle it).
 */
export function useWarnBeforeUnload(): void {
  const { busy, failedWithSession } = useUploadSnapshot();
  const warn = busy || failedWithSession;
  useEffect(() => {
    if (!warn) return;
    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [warn]);
}

/** The text of the same-name dialog. */
export function conflictMessage(name: string): string {
  return `"${name}" already exists in this folder.`;
}

/** What the two buttons of the same-name dialog do. */
export const CONFLICT_CHOICES_MESSAGE =
  "Keep both adds the new file with a number after its name. Skip leaves it out.";

/**
 * The same-name dialog. It opens while the queue waits for an answer:
 * Keep both (the server renames the new file) or Skip. Escape means Skip.
 */
export function ConflictDialog(): JSX.Element {
  const { conflict } = useUploadSnapshot();
  const { uploads } = useAppServices();
  return (
    <ModalOverlay
      className="modal-overlay"
      isOpen={conflict !== null}
      onOpenChange={(isOpen) => {
        if (!isOpen) uploads.resolveConflict("skip", false);
      }}
    >
      <Modal className="modal">
        <Dialog className="dialog" role="alertdialog">
          {conflict !== null && (
            <ConflictForm
              key={`${conflict.itemId}:${conflict.stage}`}
              conflict={conflict}
            />
          )}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

/** The dialog's content for one conflict. */
function ConflictForm({ conflict }: { conflict: ConflictPrompt }): JSX.Element {
  const { uploads } = useAppServices();
  const [applyToAll, setApplyToAll] = useState(false);
  return (
    <>
      <Heading slot="title">Name already taken</Heading>
      <p>{conflictMessage(conflict.name)}</p>
      <p>{CONFLICT_CHOICES_MESSAGE}</p>
      {conflict.othersInBatch > 0 && (
        <CheckboxField isSelected={applyToAll} onChange={setApplyToAll}>
          <CheckboxButton className="checkbox">
            {({ isSelected }) => (
              <>
                <span className="checkbox-box" aria-hidden="true">
                  {isSelected ? "✓" : ""}
                </span>
                Do this for the other files too
              </>
            )}
          </CheckboxButton>
        </CheckboxField>
      )}
      <div className="dialog-actions">
        <Button
          onPress={() => {
            uploads.resolveConflict("rename", applyToAll);
          }}
        >
          Keep both
        </Button>
        <Button
          onPress={() => {
            uploads.resolveConflict("skip", applyToAll);
          }}
        >
          Skip
        </Button>
      </div>
    </>
  );
}
