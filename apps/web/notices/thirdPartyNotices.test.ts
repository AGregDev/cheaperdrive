/// <reference types="node" />
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Plugin } from "vite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bundlerPackageRoot,
  isStylesheet,
  MissingLicenseError,
  NOTICES_FILE_NAME,
  type PackageNotice,
  packageRootOf,
  packageRootsInBundle,
  readPackageNotice,
  renderPackageNotices,
  thirdPartyNotices,
  UnknownVirtualModuleError,
} from "./thirdPartyNotices";

const MIT = "MIT License\n\nCopyright (c) Someone";

/** A chunk with the given modules, all with code. */
function chunk(...ids: string[]): {
  type: "chunk";
  modules: Record<string, { renderedLength: number }>;
} {
  return {
    type: "chunk",
    modules: Object.fromEntries(ids.map((id) => [id, { renderedLength: 10 }])),
  };
}

describe("packageRootOf", () => {
  it("finds the package in pnpm's layout", () => {
    expect(
      packageRootOf(
        "C:/repo/node_modules/.pnpm/react@19.3.1/node_modules/react/cjs/react.js",
      ),
    ).toBe("C:/repo/node_modules/.pnpm/react@19.3.1/node_modules/react");
  });

  it("keeps the scope of a scoped package", () => {
    expect(
      packageRootOf(
        "/r/node_modules/.pnpm/@tanstack+query-core@5/node_modules/@tanstack/query-core/build/index.js",
      ),
    ).toBe(
      "/r/node_modules/.pnpm/@tanstack+query-core@5/node_modules/@tanstack/query-core",
    );
  });

  it("handles Windows separators and query strings", () => {
    expect(
      packageRootOf("C:\\r\\node_modules\\zod\\v4\\index.js?commonjs-proxy"),
    ).toBe("C:/r/node_modules/zod");
  });

  it("returns null for the app's own code", () => {
    expect(packageRootOf("C:/repo/apps/web/src/main.tsx")).toBeNull();
    expect(packageRootOf("C:/repo/packages/api/src/index.ts")).toBeNull();
  });
});

describe("packageRootsInBundle", () => {
  it("collects every chunk's packages and skips assets and empty modules", () => {
    const roots = packageRootsInBundle(
      {
        "index.js": chunk(
          "/r/node_modules/react/index.js",
          "/r/node_modules/react/cjs/react.js",
          "/r/src/main.tsx",
        ),
        "worker.js": {
          type: "chunk",
          modules: {
            "/r/node_modules/zod/index.js": { renderedLength: 5 },
            "/r/node_modules/shaken/index.js": { renderedLength: 0 },
          },
        },
        "a.css": { type: "asset" },
      },
      () => "unused",
    );
    expect([...roots].sort()).toEqual([
      "/r/node_modules/react",
      "/r/node_modules/zod",
    ]);
  });

  it("counts the bundler's helper modules as vite and rolldown code", () => {
    const roots = packageRootsInBundle(
      {
        "index.js": chunk(
          "\0vite/modulepreload-polyfill.js",
          "\0rolldown/runtime.js",
        ),
      },
      (name) => `/pkgs/${name}`,
    );
    expect([...roots].sort()).toEqual(["/pkgs/rolldown", "/pkgs/vite"]);
  });

  it("rejects an unknown virtual module", () => {
    expect(() =>
      packageRootsInBundle({ "index.js": chunk("\0mystery") }, () => ""),
    ).toThrow(UnknownVirtualModuleError);
  });

  it("counts stylesheet modules, which render no JavaScript", () => {
    const roots = packageRootsInBundle(
      {
        "index.js": {
          type: "chunk",
          modules: {
            "/r/node_modules/@fontsource-variable/font/wght.css": {
              renderedLength: 0,
            },
            "/r/node_modules/theme/dist/theme.scss?inline": {
              renderedLength: 0,
            },
            "/r/node_modules/shaken/index.js": { renderedLength: 0 },
            "/r/src/styles.css": { renderedLength: 0 },
          },
        },
      },
      () => "unused",
    );
    expect([...roots].sort()).toEqual([
      "/r/node_modules/@fontsource-variable/font",
      "/r/node_modules/theme",
    ]);
  });

  it("counts assets from a package by their source paths, relative to the root", () => {
    const root = path.resolve(tmpdir(), "repo", "apps", "web");
    const store = path
      .resolve(
        root,
        "../../node_modules/.pnpm/@fontsource-variable+font@5/node_modules/@fontsource-variable/font",
      )
      .replaceAll("\\", "/");
    const roots = packageRootsInBundle(
      {
        // Vite gives source paths relative to its root...
        "assets/font-latin-abc.woff2": {
          type: "asset",
          originalFileNames: [
            "../../node_modules/.pnpm/@fontsource-variable+font@5/node_modules/@fontsource-variable/font/files/latin.woff2",
          ],
        },
        // ...and the same package seen through its stylesheet is one entry.
        "index.js": chunk(`${store}/wght.css`),
        // The app's own files and generated assets name no package.
        "assets/logo.svg": {
          type: "asset",
          originalFileNames: ["src/logo.svg"],
        },
        "assets/index.css": {
          type: "asset",
          originalFileNames: ["index.html"],
        },
        "THIRD-PARTY-NOTICES.txt": { type: "asset", originalFileNames: [] },
      },
      () => "unused",
      root,
    );
    expect([...roots]).toEqual([store]);
  });
});

describe("isStylesheet", () => {
  it("knows stylesheet extensions, query strings ignored", () => {
    expect(isStylesheet("/r/node_modules/a/index.css")).toBe(true);
    expect(isStylesheet("/r/node_modules/a/index.SCSS")).toBe(true);
    expect(isStylesheet("/r/src/styles.css?inline")).toBe(true);
    expect(isStylesheet("/r/node_modules/a/index.js")).toBe(false);
    expect(isStylesheet("/r/node_modules/a/css.js")).toBe(false);
    expect(isStylesheet("/r/node_modules/a/process")).toBe(false);
    expect(isStylesheet("/r/node_modules/a/xcss")).toBe(false);
  });
});

describe("bundlerPackageRoot", () => {
  it("finds the installed vite and rolldown", () => {
    for (const name of ["vite", "rolldown"]) {
      expect(bundlerPackageRoot(name)).toMatch(
        new RegExp(`/node_modules/${name}$`),
      );
    }
  });
});

describe("readPackageNotice", () => {
  let dir = "";
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "notices-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /** Writes a package with `files` (name to content) into a new folder. */
  function pkg(json: object, files: Record<string, string> = {}): string {
    const root = path.join(dir, String(Math.random()).slice(2));
    mkdirSync(root);
    writeFileSync(path.join(root, "package.json"), JSON.stringify(json));
    for (const [name, text] of Object.entries(files)) {
      writeFileSync(path.join(root, name), text);
    }
    return root;
  }

  it("reads the name, version, license and LICENSE text", () => {
    const root = pkg(
      { name: "a", version: "1.0.0", license: "MIT" },
      { "LICENSE.md": `${MIT}\r\n\r\n`, "README.md": "Not a license" },
    );
    expect(readPackageNotice(root)).toEqual({
      name: "a",
      version: "1.0.0",
      license: "MIT",
      text: MIT,
    });
  });

  it("adds every license file and the NOTICE file", () => {
    const root = pkg(
      { name: "b", version: "2.0.0", license: "MIT OR Apache-2.0" },
      { "LICENSE-MIT": "mit", "LICENSE-APACHE": "apache", NOTICE: "notice" },
    );
    expect(readPackageNotice(root).text).toBe("apache\n\nmit\n\nnotice");
  });

  it("reads the old license object and licenses array", () => {
    expect(
      readPackageNotice(
        pkg({ name: "c", version: "1", license: { type: "ISC" } }),
      ).license,
    ).toBe("ISC");
    expect(
      readPackageNotice(
        pkg({
          name: "d",
          version: "1",
          licenses: [{ type: "MIT" }, { type: "GPL-2.0" }],
        }),
      ).license,
    ).toBe("MIT OR GPL-2.0");
  });

  it("gives an empty text when there is no license file", () => {
    expect(
      readPackageNotice(pkg({ name: "e", version: "1", license: "MIT" })).text,
    ).toBe("");
  });

  it("rejects a package.json without a name", () => {
    expect(() => readPackageNotice(pkg({ version: "1" }))).toThrow();
  });
});

describe("renderPackageNotices", () => {
  const notice = (name: string, text = MIT): PackageNotice => ({
    name,
    version: "1.0.0",
    license: "MIT",
    text,
  });

  it("lists packages by name and prints each distinct text once", () => {
    const out = renderPackageNotices([
      notice("zod", "zod text"),
      notice("react"),
      notice("react-dom"),
    ]);
    expect(out).toContain("react 1.0.0\n  License: MIT\n  Text: [1] below");
    expect(out).toContain("zod 1.0.0\n  License: MIT\n  Text: [2] below");
    expect(out).toContain("[1] react 1.0.0, react-dom 1.0.0\n");
    expect(out.split(MIT)).toHaveLength(2);
    expect(out.indexOf("react 1.0.0")).toBeLessThan(out.indexOf("zod 1.0.0"));
  });

  it("fails when a package has no license text", () => {
    expect(() =>
      renderPackageNotices([notice("ok"), notice("bare", "")]),
    ).toThrow(new MissingLicenseError(["bare@1.0.0"]));
  });
});

describe("thirdPartyNotices", () => {
  let dir = "";
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "notices-plugin-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /** A package root under a fake node_modules folder. */
  function installed(name: string, license: string | null): string {
    const root = path.join(dir, "node_modules", name);
    mkdirSync(root, { recursive: true });
    writeFileSync(
      path.join(root, "package.json"),
      JSON.stringify({ name, version: "1.0.0", license: "MIT" }),
    );
    if (license !== null) writeFileSync(path.join(root, "LICENSE"), license);
    return root.replaceAll("\\", "/");
  }

  /** Calls a plugin's `generateBundle` with a fake plugin context. */
  function generate(plugin: Plugin, bundle: object) {
    const context = {
      emitFile: vi.fn(),
      error: vi.fn((message: string) => {
        throw new Error(message);
      }),
    };
    const hook = plugin.generateBundle;
    if (typeof hook !== "function") throw new Error("no generateBundle");
    Reflect.apply(hook, context, [{}, bundle, false]);
    return context;
  }

  it("writes the header, then the packages of the worker and main builds", () => {
    const header = path.join(dir, "header.txt");
    writeFileSync(header, "WASM crates\r\n\r\n");
    const react = installed("react", "react license");
    const zod = installed("zod", "zod license");
    const { main, worker } = thirdPartyNotices({ headerFile: header });
    expect(main.apply).toBe("build");

    generate(worker, { "w.js": chunk(`${zod}/index.js`) });
    const context = generate(main, { "i.js": chunk(`${react}/index.js`) });

    expect(context.emitFile).toHaveBeenCalledTimes(1);
    const emitted: unknown = context.emitFile.mock.calls[0]?.[0];
    expect(emitted).toMatchObject({
      type: "asset",
      fileName: NOTICES_FILE_NAME,
    });
    const source = String(Reflect.get(Object(emitted), "source"));
    expect(source.startsWith("WASM crates\n\n\nnpm packages")).toBe(true);
    expect(source).toContain("react 1.0.0");
    expect(source).toContain("zod 1.0.0");
    expect(source).toContain("zod license");
  });

  it("lists a node_modules package whatever its name, and skips workspace code", () => {
    const header = path.join(dir, "header.txt");
    writeFileSync(header, "WASM crates");
    const lookalike = installed("@cheaperdrive/lookalike", "lookalike license");
    const { main } = thirdPartyNotices({ headerFile: header });
    const context = generate(main, {
      "i.js": chunk(
        `${lookalike}/index.js`,
        // A workspace package, as Vite resolves it: its real path.
        `${dir.replaceAll("\\", "/")}/packages/api/src/index.ts`,
      ),
    });
    const emitted: unknown = context.emitFile.mock.calls[0]?.[0];
    const source = String(Reflect.get(Object(emitted), "source"));
    expect(source).toContain("@cheaperdrive/lookalike 1.0.0");
    expect(source).toContain("lookalike license");
    expect(source).not.toContain("packages/api");
  });

  it("lists a package whose stylesheet and font files are bundled, from the Vite root", () => {
    const header = path.join(dir, "header.txt");
    writeFileSync(header, "WASM crates");
    const font = installed(
      "@fontsource-variable/font",
      "SIL OPEN FONT LICENSE Version 1.1",
    );
    const { main } = thirdPartyNotices({ headerFile: header });
    const configResolved = main.configResolved;
    if (typeof configResolved !== "function") {
      throw new Error("no configResolved");
    }
    const appRoot = path.join(dir, "apps", "web");
    Reflect.apply(configResolved, {}, [{ root: appRoot }]);
    const context = generate(main, {
      "i.js": chunk(`${dir.replaceAll("\\", "/")}/apps/web/src/main.tsx`),
      "assets/latin-abc.woff2": {
        type: "asset",
        originalFileNames: [
          path.relative(appRoot, path.join(font, "files", "latin.woff2")),
        ],
      },
    });
    const emitted: unknown = context.emitFile.mock.calls[0]?.[0];
    const source = String(Reflect.get(Object(emitted), "source"));
    expect(source).toContain("@fontsource-variable/font 1.0.0");
    expect(source).toContain("SIL OPEN FONT LICENSE Version 1.1");
  });

  it("fails the build when a bundled package has no license text", () => {
    const header = path.join(dir, "header.txt");
    writeFileSync(header, "WASM crates");
    const bare = installed("bare", null);
    const { main } = thirdPartyNotices({ headerFile: header });
    expect(() => generate(main, { "i.js": chunk(`${bare}/index.js`) })).toThrow(
      /No license text for bundled package\(s\): bare@1\.0\.0/,
    );
  });
});
