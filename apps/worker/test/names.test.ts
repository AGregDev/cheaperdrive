import { describe, expect, it } from "vitest";
import { nameKey } from "../src/names";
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
