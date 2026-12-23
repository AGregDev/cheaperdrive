// Keeps the height of something standing over the bottom of the page in a CSS
// property on <html>, which base.css adds to `scroll-padding-bottom`. Then
// the browser scrolls a focused element above it instead of behind it
// (WCAG 2.4.11 Focus Not Obscured).

import { useEffect } from "react";
import "./base.css";

/** What stands over the bottom of the page. */
export type ClearanceSource = "pocket" | "toast" | "selection";

/**
 * The CSS custom property on `<html>` for one source.
 * @param source What stands there.
 * @returns For example `--cd-clearance-toast`.
 */
export function clearanceProperty(source: ClearanceSource): string {
  return `--cd-clearance-${source}`;
}

/**
 * How much room an element needs at the bottom of the viewport.
 * @param element The element.
 * @returns Its height in px when it is fixed or sticky to the viewport,
 *   otherwise 0 (it then scrolls with the page and covers nothing).
 */
export function bottomClearance(element: HTMLElement): number {
  const { position } = getComputedStyle(element);
  if (position !== "fixed" && position !== "sticky") return 0;
  return Math.ceil(element.getBoundingClientRect().height);
}

/**
 * Scrolls the focused element into view when the element at the bottom
 * covers it.
 * @param element The element at the bottom of the viewport.
 */
function revealFocused(element: HTMLElement): void {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement) || element.contains(focused)) return;
  const covered = element.getBoundingClientRect().top;
  if (focused.getBoundingClientRect().bottom > covered) {
    focused.scrollIntoView({ block: "nearest" });
  }
}

/**
 * Publishes an element's bottom clearance while it is mounted, and keeps it
 * up to date when it resizes or the window does.
 * @param source Which property to set.
 * @param element The element, or null while there is none.
 */
export function useBottomClearance(
  source: ClearanceSource,
  element: HTMLElement | null,
): void {
  useEffect(() => {
    if (element === null) return undefined;
    const root = document.documentElement;
    const property = clearanceProperty(source);
    const update = (): void => {
      const height = bottomClearance(element);
      root.style.setProperty(property, `${String(height)}px`);
      if (height > 0) revealFocused(element);
    };
    update();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(element);
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
      root.style.removeProperty(property);
    };
  }, [source, element]);
}
