/// <reference types="node" />
// Checks public/_headers, the security headers Workers Static Assets send
// with the app shell.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

const headersFile = readFileSync(
  new URL("../public/_headers", import.meta.url),
  "utf8",
);

/**
 * The headers of one rule of the `_headers` file.
 * @param pattern The rule's URL pattern, for example `/*`.
 * @returns Header names (lower case) and values.
 */
function ruleHeaders(pattern: string): Map<string, string> {
  const headers = new Map<string, string>();
  let inRule = false;
  for (const line of headersFile.split(/\r?\n/u)) {
    if (line.trim() === "" || line.startsWith("#")) continue;
    if (!/^\s/u.test(line)) {
      inRule = line.trim() === pattern;
      continue;
    }
    if (!inRule) continue;
    const colon = line.indexOf(":");
    headers.set(
      line.slice(0, colon).trim().toLowerCase(),
      line.slice(colon + 1).trim(),
    );
  }
  return headers;
}

/**
 * The text of a `<style>` element that react-aria adds itself, read from
 * the installed package: the template literal that holds `marker`, with
 * `${NAME}` replaced by the file's `NAME = '...'` constant, trimmed as the
 * library does.
 * @param file The module, relative to react-aria's `dist/private`.
 * @param marker A CSS declaration in the style.
 * @returns The style text.
 */
function reactAriaStyle(file: string, marker: string): string {
  const fromApp = createRequire(import.meta.url);
  const fromComponents = createRequire(
    fromApp.resolve("react-aria-components/package.json"),
  );
  const root = path.dirname(fromComponents.resolve("react-aria/package.json"));
  const source = readFileSync(path.join(root, "dist", "private", file), "utf8");
  const at = source.indexOf(marker);
  expect(at, `${marker} in ${file}`).toBeGreaterThan(-1);
  const raw = source.slice(
    source.lastIndexOf("`", at) + 1,
    source.indexOf("`", at),
  );
  return raw
    .replace(/\$\{([^}]+)\}/gu, (_match, name: string) => {
      const constant = new RegExp(
        `${name.replaceAll("$", "\\$")}\\s*=\\s*['"]([^'"]*)['"]`,
        "u",
      ).exec(source);
      expect(constant, `the value of ${name}`).not.toBeNull();
      return constant?.[1] ?? "";
    })
    .trim();
}

/**
 * The CSP hash source of a style text.
 * @param text The exact text of a `<style>` element.
 * @returns For example `'sha256-...'`.
 */
function hashSource(text: string): string {
  return `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;
}

describe("public/_headers", () => {
  const headers = ruleHeaders("/*");

  it("sends the security headers with every asset", () => {
    expect(headers.get("x-frame-options")).toBe("DENY");
    expect(headers.get("referrer-policy")).toBe("no-referrer");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("has a strict Content-Security-Policy", () => {
    const directives = new Map(
      (headers.get("content-security-policy") ?? "")
        .split(";")
        .map((d) => d.trim().split(/\s+/u))
        .map(([name = "", ...values]) => [name, values]),
    );
    expect(directives.get("default-src")).toEqual(["'self'"]);
    expect(directives.get("script-src")).toEqual([
      "'self'",
      "'wasm-unsafe-eval'",
    ]);
    expect(directives.get("worker-src")).toEqual(["'self'"]);
    expect(directives.get("connect-src")).toEqual(["'self'"]);
    expect(directives.get("img-src")).toEqual(["'self'", "data:"]);
    expect(directives.get("frame-ancestors")).toEqual(["'none'"]);
    expect(directives.get("base-uri")).toEqual(["'none'"]);
    expect(directives.get("form-action")).toEqual(["'self'"]);
    // Only the built stylesheet and React Aria's two fixed <style> elements.
    expect(directives.get("style-src")).toEqual([
      "'self'",
      hashSource(
        reactAriaStyle(
          "interactions/usePress.mjs",
          "touch-action: pan-x pan-y pinch-zoom;",
        ),
      ),
      hashSource(
        reactAriaStyle(
          "overlays/usePreventScroll.mjs",
          "overscroll-behavior: contain;",
        ),
      ),
    ]);
  });
});
