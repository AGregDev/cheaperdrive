// Focus and title handling when the person moves between folders: focus goes
// to the new page's <h1>, so screen readers announce it, and the document
// title follows. The first page after loading the app keeps the browser's
// default focus.

import { createContext, type RefObject, useContext, useEffect } from "react";
import { APP_NAME } from "./screens";

/** Remembers which page last took focus; one per router. */
export class RouteFocusTracker {
  private lastKey: string | null;

  /** @param focusFirstPage Whether the first page shown takes focus too. */
  constructor(focusFirstPage = false) {
    // An empty key differs from every page key.
    this.lastKey = focusFirstPage ? "" : null;
  }

  /**
   * Records that page `key` is shown.
   * @param key Identifies the page.
   * @returns True when it is a different page than before, not the first.
   */
  claim(key: string): boolean {
    const moved = this.lastKey !== null && this.lastKey !== key;
    this.lastKey = key;
    return moved;
  }
}

/** Provided by the root layout. */
export const RouteFocusContext = createContext(new RouteFocusTracker());

/**
 * Moves focus to `headingRef` when a new page is ready, unless it is the
 * first page shown, and sets the document title.
 * @param key Identifies the page, for example `folder:<id>`.
 * @param title The page title without the product name, or null while loading.
 * @param headingRef The page's `<h1>`, which needs `tabIndex={-1}`.
 */
export function useRouteFocus(
  key: string,
  title: string | null,
  headingRef: RefObject<HTMLHeadingElement | null>,
): void {
  const tracker = useContext(RouteFocusContext);
  useEffect(() => {
    document.title = title === null ? APP_NAME : `${title} - ${APP_NAME}`;
  }, [title]);

  const ready = title !== null;
  useEffect(() => {
    if (ready && tracker.claim(key)) {
      headingRef.current?.focus();
    }
  }, [ready, key, tracker, headingRef]);
}

/**
 * Whether keyboard focus is lost: on `<body>`, or on an element that has
 * left the page.
 * @returns True when nothing in the page has focus.
 */
export function focusIsLost(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || !active.isConnected;
}

/**
 * Calls back once React Aria has given focus back after a menu or dialog
 * closed, which it does in the next frame.
 * @param callback What to do then.
 */
export function afterFocusReturns(callback: () => void): void {
  requestAnimationFrame(() => {
    requestAnimationFrame(callback);
  });
}

/**
 * Calls back if keyboard focus is lost after a list has changed or a dialog
 * has closed.
 * @param onLost Moves focus to somewhere sensible.
 */
export function whenFocusIsLost(onLost: () => void): void {
  afterFocusReturns(() => {
    if (focusIsLost()) onLost();
  });
}
