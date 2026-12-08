import { afterEach, describe, expect, it } from "vitest";
import {
  applyThemeChoice,
  browserStorage,
  readThemeChoice,
  saveThemeChoice,
  THEME_STORAGE_KEY,
  ThemeChoice,
  type ThemeRoot,
  type ThemeStorage,
} from "./theme";

/** An in-memory storage with the Web Storage methods the module uses. */
function memoryStorage(initial: Record<string, string> = {}): ThemeStorage & {
  readonly items: Map<string, string>;
} {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
    removeItem: (key) => {
      items.delete(key);
    },
  };
}

/** A storage whose every method throws, like a blocked localStorage. */
const throwingStorage: ThemeStorage = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
  removeItem: () => {
    throw new Error("SecurityError");
  },
};

/** A stand-in for `<html>` that records its attributes. */
function fakeRoot(): ThemeRoot & { readonly attributes: Map<string, string> } {
  const attributes = new Map<string, string>();
  return {
    attributes,
    setAttribute: (name, value) => {
      attributes.set(name, value);
    },
    removeAttribute: (name) => {
      attributes.delete(name);
    },
  };
}

describe("ThemeChoice", () => {
  it("has the three choices", () => {
    expect(ThemeChoice.options).toEqual(["system", "light", "dark"]);
  });
});

describe("THEME_STORAGE_KEY", () => {
  it("is namespaced to cheaperdrive", () => {
    expect(THEME_STORAGE_KEY).toBe("cheaperdrive.theme");
  });
});

describe("readThemeChoice", () => {
  it("returns a stored light or dark choice", () => {
    expect(
      readThemeChoice(memoryStorage({ [THEME_STORAGE_KEY]: "light" })),
    ).toBe("light");
    expect(
      readThemeChoice(memoryStorage({ [THEME_STORAGE_KEY]: "dark" })),
    ).toBe("dark");
  });

  it("returns system when nothing is stored", () => {
    expect(readThemeChoice(memoryStorage())).toBe("system");
  });

  it("returns system for an invalid stored value", () => {
    for (const value of ["", "Dark", " dark", "blue", "null", '"dark"']) {
      expect(
        readThemeChoice(memoryStorage({ [THEME_STORAGE_KEY]: value })),
        JSON.stringify(value),
      ).toBe("system");
    }
  });

  it("returns system when the storage throws, without throwing", () => {
    expect(readThemeChoice(throwingStorage)).toBe("system");
  });

  it("returns system when there is no storage", () => {
    expect(readThemeChoice(null)).toBe("system");
  });
});

describe("saveThemeChoice", () => {
  it("stores light and dark", () => {
    const storage = memoryStorage();
    expect(saveThemeChoice(storage, "dark")).toBe(true);
    expect(storage.items.get(THEME_STORAGE_KEY)).toBe("dark");
    expect(saveThemeChoice(storage, "light")).toBe(true);
    expect(storage.items.get(THEME_STORAGE_KEY)).toBe("light");
  });

  it("removes the key for system", () => {
    const storage = memoryStorage({ [THEME_STORAGE_KEY]: "dark", other: "x" });
    expect(saveThemeChoice(storage, "system")).toBe(true);
    expect(storage.items.has(THEME_STORAGE_KEY)).toBe(false);
    expect(storage.items.get("other")).toBe("x");
  });

  it("round-trips through readThemeChoice", () => {
    const storage = memoryStorage();
    for (const choice of ThemeChoice.options) {
      saveThemeChoice(storage, choice);
      expect(readThemeChoice(storage)).toBe(choice);
    }
  });

  it("returns false when the storage throws, without throwing", () => {
    expect(saveThemeChoice(throwingStorage, "dark")).toBe(false);
    expect(saveThemeChoice(throwingStorage, "system")).toBe(false);
    expect(saveThemeChoice(null, "light")).toBe(false);
  });
});

describe("applyThemeChoice", () => {
  it("sets data-theme for light and dark", () => {
    const root = fakeRoot();
    applyThemeChoice(root, "light");
    expect(root.attributes.get("data-theme")).toBe("light");
    applyThemeChoice(root, "dark");
    expect(root.attributes.get("data-theme")).toBe("dark");
  });

  it("removes data-theme for system", () => {
    const root = fakeRoot();
    applyThemeChoice(root, "dark");
    applyThemeChoice(root, "system");
    expect(root.attributes.has("data-theme")).toBe(false);
  });
});

describe("browserStorage", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

  afterEach(() => {
    if (original === undefined) {
      Reflect.deleteProperty(globalThis, "localStorage");
    } else {
      Object.defineProperty(globalThis, "localStorage", original);
    }
  });

  it("returns the page's localStorage", () => {
    const storage = memoryStorage();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get: () => storage,
    });
    expect(browserStorage()).toBe(storage);
  });

  it("returns null when touching localStorage throws", () => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get: () => {
        throw new Error("SecurityError");
      },
    });
    expect(browserStorage()).toBeNull();
    expect(readThemeChoice(browserStorage())).toBe("system");
  });
});
