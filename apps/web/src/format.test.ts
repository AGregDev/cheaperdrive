import { describe, expect, it } from "vitest";
import { formatDateTime, formatSize } from "./format";

describe("formatSize (decimal units)", () => {
  it.each([
    [0, "0 bytes"],
    [1, "1 byte"],
    [999, "999 bytes"],
    [1000, "1 kB"],
    [1500, "1.5 kB"],
    [12_000_000, "12 MB"],
    [20 * 1024 * 1024, "21 MB"],
    [40_000_000, "40 MB"],
    [999_960, "1 MB"],
    [1_200_000_000, "1.2 GB"],
    [3e15, "3 PB"],
  ])("%i bytes is %s", (bytes, text) => {
    expect(formatSize(bytes, "en-US")).toBe(text);
  });
});

describe("formatDateTime", () => {
  it("shows a medium date and a short time", () => {
    expect(formatDateTime(0, "en-US", "UTC")).toBe("Jan 1, 1970, 12:00 AM");
  });
});
