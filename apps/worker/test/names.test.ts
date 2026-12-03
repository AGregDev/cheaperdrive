import { describe, expect, it } from "vitest";
import {
  nameKey,
  nameProblem,
  numberedName,
  splitExtension,
  utf8Length,
} from "../src/names";
import {
  displayNameFromEmail,
  homeFolderBaseName,
  pickHomeFolderName,
} from "../src/users";

describe("nameKey", () => {
  it("lower-cases beyond ASCII", () => {
    expect(nameKey("Ärger ÉTÉ")).toBe("ärger été");
  });

  it("normalises to NFC first", () => {
    const decomposed = "Café";
    expect(nameKey(decomposed)).toBe("café");
    expect(nameKey(decomposed)).toBe(nameKey("Café"));
  });

  it("strips trailing dots and spaces only", () => {
    expect(nameKey("Report. . ")).toBe("report");
    expect(nameKey(" .hidden")).toBe(" .hidden");
    expect(nameKey("a.b")).toBe("a.b");
  });

  it("can be empty", () => {
    expect(nameKey("...")).toBe("");
    expect(nameKey("")).toBe("");
  });
});

describe("home folder names", () => {
  it("uses the email's local part as display name", () => {
    expect(displayNameFromEmail("alex@example.com")).toBe("alex");
    expect(displayNameFromEmail("a.b+tag@example.com")).toBe("a.b+tag");
  });

  it("falls back to Home when the name key would be empty", () => {
    expect(homeFolderBaseName("...")).toBe("Home");
    expect(homeFolderBaseName("alex")).toBe("alex");
  });

  it("replaces slashes and control characters", () => {
    expect(homeFolderBaseName("a/b\u0001c")).toBe("a_b_c");
    expect(homeFolderBaseName("a\u0085b‮c")).toBe("a_b_c");
  });

  it("adds the first free number, keeping the display name's casing", () => {
    expect(pickHomeFolderName("Alex", new Set())).toBe("Alex");
    expect(pickHomeFolderName("Alex", new Set(["alex"]))).toBe("Alex 2");
    expect(pickHomeFolderName("Alex", new Set(["alex", "alex 2"]))).toBe(
      "Alex 3",
    );
    expect(pickHomeFolderName("Alex", new Set(["alex 2"]))).toBe("Alex");
  });
});

describe("nameProblem", () => {
  it("accepts ordinary names, also with Windows-invalid characters", () => {
    for (const name of [
      "a.txt",
      "Why?.jpg",
      "CON",
      ".bashrc",
      "a b",
      "\u{1f600}",
    ]) {
      expect(nameProblem(name)).toBeUndefined();
    }
  });

  it("rejects each rule", () => {
    expect(nameProblem("")).toBe("empty");
    expect(nameProblem(".")).toBe("dot");
    expect(nameProblem("..")).toBe("dot");
    expect(nameProblem("a/b")).toBe("slash");
    expect(nameProblem("a\u0000b")).toBe("control");
    expect(nameProblem("a\u001fb")).toBe("control");
    expect(nameProblem("a\u007fb")).toBe("control");
    expect(nameProblem("a\nb")).toBe("control");
    expect(nameProblem("a\ud800b")).toBe("control");
    expect(nameProblem("...")).toBe("blank_key");
    expect(nameProblem(" . ")).toBe("blank_key");
  });

  it("rejects C1 and bidi controls", () => {
    for (const code of [
      0x80, 0x85, 0x9f, 0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d,
      0x202e, 0x2066, 0x2067, 0x2068, 0x2069,
    ]) {
      expect(nameProblem(`a${String.fromCodePoint(code)}b.txt`)).toBe(
        "control",
      );
    }
    // An invoice whose name reads as a PDF but ends in .exe.
    expect(nameProblem("invoice‮fdp.exe")).toBe("control");
  });

  it("allows the neighbours of the controls and other zero-width characters", () => {
    for (const code of [
      0x7e, 0xa0, 0x061b, 0x061d, 0x200b, 0x200c, 0x200d, 0x2029, 0x202f,
      0x2065, 0x206a, 0xfeff,
    ]) {
      expect(
        nameProblem(`a${String.fromCodePoint(code)}b.txt`),
      ).toBeUndefined();
    }
    // A family emoji, joined with U+200D.
    expect(nameProblem("\u{1f468}‍\u{1f469}‍\u{1f467}.jpg")).toBe(undefined);
  });

  it("checks the NFC form", () => {
    // "e" plus a combining acute accent becomes one 2-byte code point in NFC.
    const decomposed = "é".repeat(127);
    expect(utf8Length(decomposed)).toBe(381);
    expect(utf8Length(decomposed.normalize("NFC"))).toBe(254);
    expect(nameProblem(decomposed)).toBeUndefined();
    expect(nameProblem("é".repeat(128))).toBe("too_long");
  });

  it("allows 255 UTF-8 bytes, also with multi-byte characters", () => {
    expect(nameProblem("a".repeat(255))).toBeUndefined();
    expect(nameProblem("a".repeat(256))).toBe("too_long");
    // 85 x 3 bytes = 255.
    expect(nameProblem("€".repeat(85))).toBeUndefined();
    expect(nameProblem(`${"€".repeat(85)}a`)).toBe("too_long");
    // 63 x 4 bytes + 3 = 255.
    expect(nameProblem(`${"\u{1f600}".repeat(63)}abc`)).toBeUndefined();
    expect(nameProblem("\u{1f600}".repeat(64))).toBe("too_long");
  });
});

describe("numbered names", () => {
  it("splits before the last dot, never at the first character", () => {
    expect(splitExtension("a.txt")).toEqual({ base: "a", ext: ".txt" });
    expect(splitExtension("archive.tar.gz")).toEqual({
      base: "archive.tar",
      ext: ".gz",
    });
    expect(splitExtension(".bashrc")).toEqual({ base: ".bashrc", ext: "" });
    expect(splitExtension("README")).toEqual({ base: "README", ext: "" });
  });

  it("adds the number before the extension", () => {
    expect(numberedName("a.txt", 2)).toBe("a (2).txt");
    expect(numberedName(".bashrc", 2)).toBe(".bashrc (2)");
    expect(numberedName("archive.tar.gz", 3)).toBe("archive.tar (3).gz");
    expect(numberedName("Photos", 10)).toBe("Photos (10)");
  });

  it("trims the base to stay within 255 UTF-8 bytes", () => {
    const renamed = numberedName(`${"a".repeat(251)}.txt`, 2);
    expect(renamed).toBe(`${"a".repeat(247)} (2).txt`);
    expect(utf8Length(renamed)).toBe(255);

    // 83 x 3 + 4 = 253 bytes; " (2)" needs 4 more, so one 3-byte character goes.
    const trimmed = numberedName(`${"€".repeat(83)}.txt`, 2);
    expect(trimmed).toBe(`${"€".repeat(82)} (2).txt`);
    expect(utf8Length(trimmed)).toBe(254);
    expect(nameProblem(trimmed)).toBeUndefined();
  });

  it("numbers the whole name when the extension leaves no room", () => {
    const renamed = numberedName(`a.${"b".repeat(253)}`, 2);
    expect(utf8Length(renamed)).toBeLessThanOrEqual(255);
    expect(renamed.endsWith(" (2)")).toBe(true);
  });
});
