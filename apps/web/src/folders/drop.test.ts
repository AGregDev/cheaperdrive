import { describe, expect, it } from "vitest";
import {
  DROPPED_FOLDERS_MESSAGE,
  dropStatusText,
  readDroppedFiles,
  UNREADABLE_DROP_MESSAGE,
} from "./drop";

/** A drop item that reads to `file`. */
function readable(file: File) {
  return { getFile: () => Promise.resolve(file) };
}

/** A drop item whose file cannot be read. */
function unreadable() {
  return {
    getFile: (): Promise<File> =>
      Promise.reject(new DOMException("Gone", "NotFoundError")),
  };
}

describe("readDroppedFiles", () => {
  it("keeps the files that could be read and counts the rest", async () => {
    const a = new File(["a"], "a.txt");
    const c = new File(["c"], "c.txt");
    const result = await readDroppedFiles([
      readable(a),
      unreadable(),
      readable(c),
    ]);
    expect(result.files).toEqual([a, c]);
    expect(result.unreadable).toBe(1);
  });

  it("does not reject when getFile throws at once", async () => {
    const throwing = {
      getFile: (): Promise<File> => {
        throw new Error("Broken item.");
      },
    };
    await expect(readDroppedFiles([throwing])).resolves.toEqual({
      files: [],
      unreadable: 1,
    });
  });

  it("reads nothing from an empty drop", async () => {
    await expect(readDroppedFiles([])).resolves.toEqual({
      files: [],
      unreadable: 0,
    });
  });
});

describe("dropStatusText", () => {
  it("is empty when every item went in", () => {
    expect(dropStatusText(false, 0)).toBe("");
  });

  it("names left-out folders and unreadable items", () => {
    expect(UNREADABLE_DROP_MESSAGE).toBe(
      "Some dropped items could not be read and were left out.",
    );
    expect(dropStatusText(true, 0)).toBe(DROPPED_FOLDERS_MESSAGE);
    expect(dropStatusText(false, 2)).toBe(UNREADABLE_DROP_MESSAGE);
    expect(dropStatusText(true, 1)).toBe(
      `${DROPPED_FOLDERS_MESSAGE} ${UNREADABLE_DROP_MESSAGE}`,
    );
  });
});
