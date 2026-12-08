import { describe, expect, it } from "vitest";
import { fnv1a32, tintClass, tintFor, TINTS } from "./tint";

describe("fnv1a32", () => {
  it("matches the published FNV-1a test vectors", () => {
    expect(fnv1a32("")).toBe(0x811c9dc5);
    expect(fnv1a32("a")).toBe(0xe40c292c);
    expect(fnv1a32("foobar")).toBe(0xbf9cf968);
  });
});

describe("tintFor", () => {
  const ids = Array.from(
    { length: 600 },
    (_, i) => `01938a6e-7a00-7000-8000-${i.toString(16).padStart(12, "0")}`,
  );

  it("is stable: an ID keeps its tint across sessions and devices", () => {
    // Pinned values: changing the hash would repaint every family's folders.
    expect(tintFor("01938a6e-7a00-7000-8000-000000000002")).toBe("lilac");
    expect(tintFor("01938a6e-7a00-7000-8000-000000000010")).toBe("butter");
    expect(tintFor("family-photos")).toBe("apricot");
    expect(tintFor("grandmas-80th")).toBe("mint");
    for (const id of ids.slice(0, 50)) {
      expect(tintFor(id)).toBe(tintFor(id.slice(0)));
    }
  });

  it("always returns one of the six tints", () => {
    for (const id of ids) {
      expect(TINTS).toContain(tintFor(id));
    }
    expect(TINTS).toContain(tintFor(""));
  });

  it("uses every tint over many folders", () => {
    const used = new Set(ids.map(tintFor));
    expect(used.size).toBe(TINTS.length);
  });

  it("names the class that sets the tint", () => {
    expect(tintClass("rose")).toBe("cd-tint--rose");
  });
});
