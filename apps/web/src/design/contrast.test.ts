import { describe, expect, it } from "vitest";
import {
  contrastRatio,
  InvalidHexColourError,
  relativeLuminance,
} from "./contrast";

describe("relativeLuminance", () => {
  it("is 0 for black and 1 for white", () => {
    expect(relativeLuminance("#000000")).toBe(0);
    expect(relativeLuminance("#ffffff")).toBe(1);
  });

  it("reads short and upper-case hex", () => {
    expect(relativeLuminance("#FFF")).toBe(1);
    expect(relativeLuminance("#f00")).toBeCloseTo(0.2126, 4);
  });

  it("matches known values", () => {
    // Mid grey #777777 (WCAG technique examples).
    expect(relativeLuminance("#777777")).toBeCloseTo(0.1845, 4);
    expect(relativeLuminance("#00ff00")).toBeCloseTo(0.7152, 4);
  });

  it("rejects values that are not opaque hex colours", () => {
    for (const bad of ["#12345", "#ffffff80", "fff", "red", "#ggg"]) {
      expect(() => relativeLuminance(bad)).toThrow(InvalidHexColourError);
    }
  });
});

describe("contrastRatio", () => {
  it("is 21 for black on white, in either order", () => {
    expect(contrastRatio("#000", "#fff")).toBe(21);
    expect(contrastRatio("#ffffff", "#000000")).toBe(21);
  });

  it("is 1 for a colour on itself", () => {
    expect(contrastRatio("#0f7a4a", "#0f7a4a")).toBe(1);
  });

  it("matches known values", () => {
    // #777 on white is the classic just-below-AA grey.
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
    expect(contrastRatio("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
    expect(contrastRatio("#0000ff", "#ffffff")).toBeCloseTo(8.59, 2);
  });
});
