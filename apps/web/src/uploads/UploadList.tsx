// The Uploads pocket, the live region for finished and failed files, and the
// same-name dialog.

import { Check, CircleExclamationPoint } from "lucide-react";
import {
  type JSX,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { useAppServices } from "../context";
import { formatSize } from "../format";
import { Button } from "../ui/Button";
import { Checkbox } from "../ui/Checkbox";
import { Dialog } from "../ui/Dialog";
import { fileIconFor } from "../ui/FileTable";
import { Icon } from "../ui/Icon";
import { ProgressBar } from "../ui/ProgressBar";
import { Pocket } from "../ui/Sheet";
import {
  type ConflictChoice,
  type ConflictPrompt,
  isFinished,
  type UploadItem,
} from "./queue";
import { useUploadSnapshot } from "./useUploads";
import "./UploadList.css";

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

/** An action a row offers. */
export type RowAction = "retry" | "cancel";

/**
 * A row's actions, in order: Retry and Cancel for a failed file (Cancel
 * ends its session); Cancel while it waits, uploads or finishes, until the
 * complete request is sent ({@link UploadItem.canCancel}); none once it is
 * finished with.
 * @param item The upload.
 * @returns The actions, possibly none.
 */
export function rowActions(item: UploadItem): readonly RowAction[] {
  const actions: RowAction[] = [];
  if (item.status === "failed") actions.push("retry");
  if (item.canCancel) actions.push("cancel");
  return actions;
}

/** Where keyboard focus goes when the focused action leaves the page. */
export type FocusTarget =
  | {
      readonly kind: "action";
      readonly itemId: string;
      readonly action: RowAction;
    }
  | { readonly kind: "clear-finished" }
  | { readonly kind: "heading" };

/**
 * The focus rule of the Uploads pocket. When the focused action button
 * leaves the page (Cancel turning into Cancelled, Retry into uploading, a
 * file reaching Finishing or Done, Clear finished clearing), focus goes to
 * the same row's remaining action; else the next row's action, then the
 * previous row's; else Clear finished; else the page's h1.
 * @param from The row whose action had focus, or null for Clear finished,
 *   which stands before the first row.
 * @param before The rows when it had focus.
 * @param after The rows now.
 * @returns Where focus goes.
 */
export function focusTargetAfter(
  from: string | null,
  before: readonly UploadItem[],
  after: readonly UploadItem[],
): FocusTarget {
  const firstAction = (item: UploadItem): FocusTarget | null => {
    const action = rowActions(item)[0];
    return action === undefined
      ? null
      : { kind: "action", itemId: item.id, action };
  };
  const same = after.find((item) => item.id === from);
  const sameTarget = same === undefined ? null : firstAction(same);
  if (sameTarget !== null) return sameTarget;

  // Rows keep their order; a row added since stands after the others.
  const order = new Map(before.map((item, index) => [item.id, index]));
  const at = from === null ? -1 : (order.get(from) ?? -1);
  const others = after.filter((item) => item.id !== from);
  const isAfter = (item: UploadItem): boolean =>
    (order.get(item.id) ?? Number.POSITIVE_INFINITY) > at;
  const candidates = [
    ...others.filter(isAfter),
    ...others.filter((item) => !isAfter(item)).reverse(),
  ];
  for (const item of candidates) {
    const target = firstAction(item);
    if (target !== null) return target;
  }
  if (after.some((item) => isFinished(item.status))) {
    return { kind: "clear-finished" };
  }
  return { kind: "heading" };
}

/**
 * The DOM id of a row's action button.
 * @param prefix The list's `useId` prefix.
 * @param itemId The row.
 * @param action The action.
 * @returns A unique id.
 */
function actionId(prefix: string, itemId: string, action: RowAction): string {
  return `${prefix}-${itemId}-${action}`;
}

/**
 * The element a {@link FocusTarget} names.
 * @param prefix The list's `useId` prefix.
 * @param target The target.
 * @returns The element, or null when it is not in the page.
 */
function targetElement(
  prefix: string,
  target: FocusTarget,
): HTMLElement | null {
  switch (target.kind) {
    case "action":
      return document.getElementById(
        actionId(prefix, target.itemId, target.action),
      );
    case "clear-finished":
      return document.getElementById(`${prefix}-clear-finished`);
    case "heading":
      return document.querySelector("h1");
  }
}

/**
 * Whether keyboard focus is lost: on `<body>`, or on an element that has
 * left the page.
 * @returns True when nothing in the page has focus.
 */
function focusIsLost(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || !active.isConnected;
}

/** The focused action button of the pocket, and the rows at that moment. */
interface FocusedAction {
  /** Its row, or null for Clear finished. */
  readonly from: string | null;
  readonly element: Element;
  readonly items: readonly UploadItem[];
}

/** Records the pocket's focused action, for the focus rule. */
interface FocusTracking {
  /**
   * An action button got focus.
   * @param from Its row, or null for Clear finished.
   * @param element The button.
   */
  focus: (from: string | null, element: Element) => void;
  /**
   * An action button lost focus.
   * @param relatedTarget Where focus went; null when it went nowhere (the
   *   window lost focus, or the button left the page), which keeps the
   *   record.
   */
  blur: (relatedTarget: Element | null) => void;
}

/**
 * The "Uploads" pocket at the foot of the page, one row per file of this
 * page's session, with Clear finished while there is something to clear.
 * Nothing while the list is empty. Keyboard focus is never lost when an
 * action leaves the page: see {@link focusTargetAfter}.
 */
export function UploadList(): JSX.Element | null {
  const { items } = useUploadSnapshot();
  const { uploads } = useAppServices();
  const prefix = useId();
  const focused = useRef<FocusedAction | null>(null);

  // After each change: if the focused action left the page and took focus
  // with it, apply the focus rule.
  useEffect(() => {
    const last = focused.current;
    if (last === null || last.element.isConnected) return;
    focused.current = null;
    if (!focusIsLost()) return;
    targetElement(
      prefix,
      focusTargetAfter(last.from, last.items, items),
    )?.focus();
  }, [items, prefix]);

  if (items.length === 0) return null;

  const tracking: FocusTracking = {
    focus: (from, element) => {
      focused.current = { from, element, items };
    },
    blur: (relatedTarget) => {
      if (relatedTarget !== null) focused.current = null;
    },
  };
  const canClear = items.some((item) => isFinished(item.status));

  return (
    <Pocket
      title="Uploads"
      {...(canClear
        ? {
            actions: (
              <Button
                id={`${prefix}-clear-finished`}
                size="small"
                onPress={() => {
                  uploads.clearFinished();
                }}
                onFocus={(event) => {
                  tracking.focus(null, event.target);
                }}
                onBlur={(event) => {
                  tracking.blur(event.relatedTarget);
                }}
              >
                Clear finished
              </Button>
            ),
          }
        : {})}
    >
      <ScrollingList>
        <ul className="upload-queue">
          {items.map((item) => (
            <UploadRow
              key={item.id}
              item={item}
              prefix={prefix}
              tracking={tracking}
            />
          ))}
        </ul>
      </ScrollingList>
    </Pocket>
  );
}

/**
 * The box the list scrolls in on phones (UploadList.css gives it a maximum
 * height there). While its content overflows, it is a keyboard-focusable
 * region named "Upload list", so a keyboard user can scroll it even when no
 * row holds a button. Where nothing overflows (always on 600 px and up) it
 * is a plain box and adds no tab stop.
 */
function ScrollingList({ children }: { children: ReactNode }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);

  const measure = useCallback((): void => {
    const element = box.current;
    if (element === null) return;
    setScrolls(element.scrollHeight > element.clientHeight);
  }, []);

  // After each render, since rows come and go.
  useEffect(measure);

  // And whenever the box or the list changes size without a render: the
  // window's width or height, a web font arriving, a larger text setting.
  useEffect(() => {
    const element = box.current;
    window.addEventListener("resize", measure);
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    if (element !== null) {
      observer?.observe(element);
      if (element.firstElementChild !== null) {
        observer?.observe(element.firstElementChild);
      }
    }
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [measure]);

  return (
    <div
      ref={box}
      className="upload-queue-scroll"
      {...(scrolls
        ? { role: "region", "aria-label": "Upload list", tabIndex: 0 }
        : {})}
    >
      {children}
    </div>
  );
}

/** Props of {@link UploadRow}. */
interface UploadRowProps {
  item: UploadItem;
  /** The list's `useId` prefix, for the action buttons' ids. */
  prefix: string;
  /** Records which action has focus, for the focus rule. */
  tracking: FocusTracking;
}

/**
 * One file, on one line: icon and name, its status in words (with a check
 * for Done and an exclamation mark for Failed), then its actions. The
 * progress bar while it uploads or finishes, and the name it was saved as,
 * go under the line on phones.
 */
function UploadRow({ item, prefix, tracking }: UploadRowProps): JSX.Element {
  const { uploads } = useAppServices();
  const actions = rowActions(item);
  const inProgress = item.status === "uploading" || item.status === "finishing";
  return (
    <li className="upload-queue__item">
      <span className="upload-queue__name">
        <Icon icon={fileIconFor("file", item.name)} />
        <span>{item.name}</span>
      </span>
      <div className="upload-queue__state">
        <p className="upload-queue__status">
          {item.status === "done" && (
            <Icon
              icon={Check}
              size={16}
              className="upload-queue__status-icon upload-queue__status-icon--done"
            />
          )}
          {item.status === "failed" && (
            <Icon
              icon={CircleExclamationPoint}
              size={16}
              className="upload-queue__status-icon upload-queue__status-icon--failed"
            />
          )}
          <span>{uploadStatusText(item)}</span>
        </p>
        {inProgress && (
          <ProgressBar
            label={item.name}
            hideLabel
            value={item.bytesSent}
            maxValue={Math.max(item.size, 1)}
            valueLabel={progressText(item)}
          />
        )}
        {item.savedAs !== null && item.status === "done" && (
          <p className="upload-queue__saved-as">{`Saved as ${item.savedAs}`}</p>
        )}
      </div>
      {actions.length > 0 && (
        <span className="upload-queue__actions">
          {actions.map((action) => (
            <Button
              key={action}
              id={actionId(prefix, item.id, action)}
              size="small"
              variant={action === "cancel" ? "danger" : "secondary"}
              onPress={() => {
                if (action === "retry") uploads.retry(item.id);
                else void uploads.cancel(item.id);
              }}
              onFocus={(event) => {
                tracking.focus(item.id, event.target);
              }}
              onBlur={(event) => {
                tracking.blur(event.relatedTarget);
              }}
            >
              {action === "cancel" ? "Cancel" : "Retry"}
              <span className="cd-visually-hidden"> {item.name}</span>
            </Button>
          ))}
        </span>
      )}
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
      className="cd-visually-hidden"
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
  return `“${name}” already exists in this folder.`;
}

/** What the two buttons of the same-name dialog do. */
export const CONFLICT_CHOICES_MESSAGE =
  "Keep both adds the new file with a number after its name. Skip leaves it out.";

/** The question the same-name dialog shows, and its checkbox. */
interface ShownConflict {
  readonly prompt: ConflictPrompt;
  /** "Do this for the other files too". */
  readonly applyToAll: boolean;
}

/**
 * The same-name dialog, an alert dialog. It opens while the queue waits for
 * an answer: Keep both (the server renames the new file) or Skip, for this
 * file or, with the checkbox, for the rest of the batch too. Escape means
 * Skip, for this file only; a press on the scrim does nothing.
 */
export function ConflictDialog(): JSX.Element {
  const { conflict } = useUploadSnapshot();
  const { uploads } = useAppServices();
  // The question on screen. It stays while the dialog closes; each new
  // question (a new prompt object) starts with the checkbox clear.
  const [shown, setShown] = useState<ShownConflict | null>(null);
  if (conflict !== null && conflict !== shown?.prompt) {
    setShown({ prompt: conflict, applyToAll: false });
  }
  const answer = (choice: ConflictChoice): void => {
    uploads.resolveConflict(choice, shown?.applyToAll ?? false);
  };

  return (
    <Dialog
      title="Name already taken"
      role="alertdialog"
      isDismissable={false}
      isKeyboardDismissable
      isOpen={conflict !== null}
      onOpenChange={(isOpen) => {
        // Only Escape closes it this way; the buttons answer directly.
        if (!isOpen) uploads.resolveConflict("skip", false);
      }}
      actions={
        <>
          <Button
            onPress={() => {
              answer("skip");
            }}
          >
            Skip
          </Button>
          <Button
            variant="primary"
            onPress={() => {
              answer("rename");
            }}
          >
            Keep both
          </Button>
        </>
      }
    >
      {shown !== null && (
        <>
          <p>{conflictMessage(shown.prompt.name)}</p>
          <p>{CONFLICT_CHOICES_MESSAGE}</p>
          {shown.prompt.othersInBatch > 0 && (
            <Checkbox
              isSelected={shown.applyToAll}
              onChange={(isSelected) => {
                setShown({ prompt: shown.prompt, applyToAll: isSelected });
              }}
            >
              Do this for the other files too
            </Checkbox>
          )}
        </>
      )}
    </Dialog>
  );
}
