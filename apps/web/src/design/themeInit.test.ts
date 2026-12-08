/// <reference types="node" />
// Checks public/theme-init.js, the classic script that applies the stored
// theme before the first paint: same key as theme.ts, loaded by index.html,
// and the same rules as readThemeChoice.

import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { THEME_STORAGE_KEY } from "./theme";

const script = readFileSync(
  new URL("../../public/theme-init.js", import.meta.url),
  "utf8",
);
const indexHtml = readFileSync(
  new URL("../../index.html", import.meta.url),
  "utf8",
);

/**
 * Runs theme-init.js in a fresh context with a fake storage and `<html>`.
 * @param getItem What `localStorage.getItem` does.
 * @returns The `data-theme` the script set, or null.
 */
function runScript(getItem: (key: string) => string | null): string | null {
  let theme: string | null = null;
  const context = {
    localStorage: { getItem },
    document: {
      documentElement: {
        setAttribute: (name: string, value: string) => {
          if (name === "data-theme") theme = value;
        },
      },
    },
  };
  runInNewContext(script, context);
  return theme;
}

describe("public/theme-init.js", () => {
  it("reads the same storage key as theme.ts", () => {
    expect(script).toContain(JSON.stringify(THEME_STORAGE_KEY));
  });

  it("is loaded from index.html's head as a same-origin classic script", () => {
    const head = indexHtml.slice(0, indexHtml.indexOf("</head>"));
    expect(head).toContain('<script src="/theme-init.js"></script>');
  });

  it("sets data-theme for exactly light or dark", () => {
    const stored = new Map([[THEME_STORAGE_KEY, "dark"]]);
    expect(runScript((key) => stored.get(key) ?? null)).toBe("dark");
    stored.set(THEME_STORAGE_KEY, "light");
    expect(runScript((key) => stored.get(key) ?? null)).toBe("light");
  });

  it("leaves data-theme alone for anything else", () => {
    for (const value of [null, "", "system", "Dark", "blue"]) {
      expect(
        runScript(() => value),
        String(value),
      ).toBeNull();
    }
  });

  it("does not throw when the storage throws", () => {
    expect(
      runScript(() => {
        throw new Error("SecurityError");
      }),
    ).toBeNull();
  });
});
