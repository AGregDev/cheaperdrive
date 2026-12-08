// Applies the stored theme choice before the first paint, so a page set to
// Light or Dark never flashes in the device's theme first. index.html loads
// this classic script in <head> from the same origin (CSP script-src 'self';
// no inline script). Keep the key in step with THEME_STORAGE_KEY in
// src/design/theme.ts (src/design/themeInit.test.ts checks it). Anything but
// exactly "light" or "dark", or storage that cannot be read, leaves the page
// on System: no data-theme, so tokens.css follows the device.
{
  try {
    const choice = globalThis.localStorage.getItem("cheaperdrive.theme");
    if (choice === "light" || choice === "dark") {
      globalThis.document.documentElement.setAttribute("data-theme", choice);
    }
  } catch {
    // Storage is blocked (privacy settings): stay on System.
  }
}
