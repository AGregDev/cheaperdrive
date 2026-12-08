/// <reference types="node" />
// Checks the colour tokens in tokens.css: WCAG AA contrast for every pair the
// app uses, in the light and the dark theme.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "./contrast";

const tokensFile = readFileSync(
  new URL("./tokens.css", import.meta.url),
  "utf8",
);

/** The two sides of one colour token. */
interface ThemedColour {
  readonly light: string;
  readonly dark: string;
}

/**
 * Every `--color-*: light-dark(#a, #b)` declaration in tokens.css.
 * @returns The colours by token name without `--color-`.
 */
function colourTokens(): Map<string, ThemedColour> {
  const tokens = new Map<string, ThemedColour>();
  const declaration =
    /--color-([a-z0-9-]+)\s*:\s*light-dark\(\s*(#[0-9a-f]+)\s*,\s*(#[0-9a-f]+)\s*\)/giu;
  for (const match of tokensFile.matchAll(declaration)) {
    const [, name, light, dark] = match;
    if (name !== undefined && light !== undefined && dark !== undefined) {
      tokens.set(name, { light, dark });
    }
  }
  return tokens;
}

const tokens = colourTokens();

/** WCAG 1.4.3: normal text. */
const TEXT = 4.5;
/** WCAG 1.4.11: control edges, focus rings, the primary button's fill. */
const NON_TEXT = 3;

/** Foreground token, the backgrounds it is used on, and the minimum ratio. */
const PAIRS: readonly (readonly [string, readonly string[], number])[] = [
  [
    "ink",
    [
      "ground",
      "sheet",
      "pocket",
      "control",
      "row-hover",
      "accent-soft",
      "selection",
      "drop",
    ],
    TEXT,
  ],
  ["ink-2", ["sheet", "tab-idle", "pocket", "row-hover", "control"], TEXT],
  [
    "muted",
    ["ground", "sheet", "pocket", "control", "row-hover", "drop"],
    TEXT,
  ],
  ["accent-ink", ["accent", "accent-deep"], TEXT],
  ["link", ["sheet", "pocket", "row-hover", "drop"], TEXT],
  ["danger", ["sheet", "pocket", "control", "row-hover"], TEXT],
  ["danger-ink", ["danger"], TEXT],
  [
    "edge",
    ["ground", "sheet", "pocket", "control", "drop", "row-hover", "tab-idle"],
    NON_TEXT,
  ],
  [
    "focus",
    ["ground", "sheet", "pocket", "drop", "row-hover", "tab-idle"],
    NON_TEXT,
  ],
  ["accent", ["ground", "sheet", "pocket", "drop"], NON_TEXT],
];

const THEMES: readonly (keyof ThemedColour)[] = ["light", "dark"];

describe("tokens.css", () => {
  it("declares every colour token the contrast pairs name", () => {
    const named = new Set(PAIRS.flatMap(([fg, bgs]) => [fg, ...bgs]));
    const missing = [...named].filter((name) => !tokens.has(name));
    expect(missing, "tokens missing from tokens.css").toEqual([]);
  });

  it("writes every colour token as light-dark() with two hex colours", () => {
    const declared = [...tokensFile.matchAll(/--color-([a-z0-9-]+)\s*:/giu)]
      .map((match) => match[1])
      .filter((name) => name !== undefined);
    expect(declared.length).toBeGreaterThan(0);
    expect(declared.filter((name) => !tokens.has(name))).toEqual([]);
  });

  for (const theme of THEMES) {
    for (const [fg, bgs, minimum] of PAIRS) {
      for (const bg of bgs) {
        it(`${fg} on ${bg} reaches ${String(minimum)}:1 in the ${theme} theme`, () => {
          const fore = tokens.get(fg);
          const back = tokens.get(bg);
          expect(fore, `--color-${fg}`).toBeDefined();
          expect(back, `--color-${bg}`).toBeDefined();
          if (fore === undefined || back === undefined) return;
          const ratio = contrastRatio(fore[theme], back[theme]);
          expect(
            ratio,
            `--color-${fg} on --color-${bg} (${theme}): ${ratio.toFixed(2)}:1, needs ${String(minimum)}:1`,
          ).toBeGreaterThanOrEqual(minimum);
        });
      }
    }
  }
});
