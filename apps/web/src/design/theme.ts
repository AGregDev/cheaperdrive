// The theme setting: System (follow the device), Light or Dark. The choice is
// kept in localStorage and shown as data-theme on <html>, which picks the
// side of every light-dark() token in tokens.css. public/theme-init.js
// applies it before the first paint with the same key.

import { z } from "zod";

/** The theme a person chose: follow the device, or always light or dark. */
export const ThemeChoice = z.enum(["system", "light", "dark"]);

/** One of `system`, `light` or `dark`. */
export type ThemeChoice = z.infer<typeof ThemeChoice>;

/** The localStorage key; public/theme-init.js reads the same key. */
export const THEME_STORAGE_KEY = "cheaperdrive.theme";

/** The part of the Web Storage API the theme setting uses. */
export type ThemeStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The part of an element the theme setting uses (`<html>` in the app). */
export type ThemeRoot = Pick<Element, "setAttribute" | "removeAttribute">;

/**
 * The page's localStorage. Only touching `window.localStorage` can throw
 * already (a `SecurityError` when the browser blocks site data).
 * @returns The storage, or null when the browser refuses it.
 */
export function browserStorage(): ThemeStorage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

/**
 * Reads the stored theme choice.
 * @param storage Usually {@link browserStorage}; reading it may throw.
 * @returns The stored choice, or `system` when there is no storage, nothing
 *   valid is stored or the storage cannot be read. Never throws.
 */
export function readThemeChoice(storage: ThemeStorage | null): ThemeChoice {
  if (storage === null) return "system";
  try {
    const parsed = ThemeChoice.safeParse(storage.getItem(THEME_STORAGE_KEY));
    return parsed.success ? parsed.data : "system";
  } catch {
    return "system";
  }
}

/**
 * Stores a theme choice. `system` removes the key, so the device decides
 * again. Never throws: a blocked or full storage only means the choice
 * lasts until the page is closed.
 * @param storage Usually {@link browserStorage}.
 * @param choice The choice to keep.
 * @returns Whether the storage took the change.
 */
export function saveThemeChoice(
  storage: ThemeStorage | null,
  choice: ThemeChoice,
): boolean {
  if (storage === null) return false;
  try {
    if (choice === "system") {
      storage.removeItem(THEME_STORAGE_KEY);
    } else {
      storage.setItem(THEME_STORAGE_KEY, choice);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Shows a theme choice on the page: `data-theme` set to `light` or `dark`,
 * or removed for `system`.
 * @param root Usually `document.documentElement`.
 * @param choice The choice to show.
 */
export function applyThemeChoice(root: ThemeRoot, choice: ThemeChoice): void {
  if (choice === "system") {
    root.removeAttribute("data-theme");
  } else {
    root.setAttribute("data-theme", choice);
  }
}
