// Short notices at the bottom of the screen, on React Aria's toast
// components (still UNSTABLE_-prefixed in react-aria-components 1.22.1).

import { X } from "lucide-react";
import { type JSX, useState } from "react";
import {
  Text,
  UNSTABLE_Toast as RACToast,
  UNSTABLE_ToastContent as ToastContent,
  UNSTABLE_ToastQueue as ToastQueue,
  UNSTABLE_ToastRegion as RACToastRegion,
} from "react-aria-components";
import { Button } from "./Button";
import { useBottomClearance } from "./clearance";
import "./Toast.css";

/** How long a toast stays, in ms. Hovering or focusing the toasts pauses it. */
export const TOAST_TIMEOUT_MS = 6000;

/** How long a toast with an action stays, in ms: time to read it and to act. */
export const ACTION_TOAST_TIMEOUT_MS = 12_000;

/** At most this many toasts show at once; the rest wait their turn. */
export const MAX_VISIBLE_TOASTS = 3;

/** The content of one toast. */
export interface ToastMessage {
  /** One short sentence, for example "IMG_4021.jpg uploaded." */
  readonly message: string;
  /** A button in the toast, for example Undo. Pressing it closes the toast. */
  readonly action?: ToastAction;
}

/** The button in a toast. */
export interface ToastAction {
  /** One or two words. */
  readonly label: string;
  /** What it does. */
  readonly onPress: () => void;
}

/** Options of {@link showToast}. */
export interface ShowToastOptions {
  /**
   * Milliseconds before the toast closes by itself. Default
   * {@link TOAST_TIMEOUT_MS}, or {@link ACTION_TOAST_TIMEOUT_MS} with an
   * action; 0 keeps it until the close button is pressed.
   */
  timeout?: number;
  /** A button in the toast. */
  action?: ToastAction;
  /** Called when the toast closes, by timeout or by the close button. */
  onClose?: () => void;
}

/**
 * Makes a toast queue. The app uses the one {@link toastQueue}; tests make
 * their own.
 * @returns An empty queue showing up to {@link MAX_VISIBLE_TOASTS} toasts.
 */
export function createToastQueue(): ToastQueue<ToastMessage> {
  return new ToastQueue<ToastMessage>({ maxVisibleToasts: MAX_VISIBLE_TOASTS });
}

/** The app's toast queue, shown by the one {@link ToastRegion}. */
export const toastQueue = createToastQueue();

/**
 * Shows a toast.
 * @param message One short sentence.
 * @param options The timeout and a close handler.
 * @param queue The queue; the app's {@link toastQueue} by default.
 * @returns The toast's key, for `queue.close(key)`.
 */
export function showToast(
  message: string,
  options: ShowToastOptions = {},
  queue: ToastQueue<ToastMessage> = toastQueue,
): string {
  const { action } = options;
  const timeout =
    options.timeout ??
    (action === undefined ? TOAST_TIMEOUT_MS : ACTION_TOAST_TIMEOUT_MS);
  return queue.add(
    { message, ...(action === undefined ? {} : { action }) },
    {
      ...(timeout > 0 ? { timeout } : {}),
      ...(options.onClose === undefined ? {} : { onClose: options.onClose }),
    },
  );
}

/** Props of {@link ToastRegion}. */
export interface ToastRegionProps {
  /** The queue to show; the app's {@link toastQueue} by default. */
  queue?: ToastQueue<ToastMessage>;
}

/**
 * The landmark region where toasts appear: bottom-right on wider screens,
 * along the bottom on phones. Render it once, near the root. Each toast is
 * announced politely, has a close button, and closes after
 * {@link TOAST_TIMEOUT_MS} unless the pointer or focus is on the toasts.
 * While toasts show, the page keeps a focused element above them.
 */
export function ToastRegion({
  queue = toastQueue,
}: ToastRegionProps): JSX.Element {
  const [region, setRegion] = useState<HTMLDivElement | null>(null);
  useBottomClearance("toast", region);
  return (
    <RACToastRegion queue={queue} className="cd-toast-region" ref={setRegion}>
      {({ toast }) => (
        <RACToast toast={toast} className="cd-toast">
          {/* role="status" makes the announcement polite; React Aria's
              default (role="alert") would interrupt. */}
          <ToastContent
            className="cd-toast__content"
            role="status"
            aria-live="polite"
          >
            <Text slot="title" className="cd-toast__message">
              {toast.content.message}
            </Text>
          </ToastContent>
          {toast.content.action !== undefined && (
            <Button
              size="small"
              onPress={() => {
                toast.content.action?.onPress();
                queue.close(toast.key);
              }}
            >
              {toast.content.action.label}
            </Button>
          )}
          <Button
            slot="close"
            iconOnly
            icon={X}
            aria-label="Close"
            variant="quiet"
            size="small"
          />
        </RACToast>
      )}
    </RACToastRegion>
  );
}
