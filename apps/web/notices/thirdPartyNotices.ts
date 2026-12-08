/// <reference types="node" />
// A Vite plugin that writes THIRD-PARTY-NOTICES.txt into the build output.
//
// The file starts with the hand-written notices (wasm-crates.txt) for the
// Rust crates in the WebAssembly module and for code vendored into the
// source (the Hairline kernel), then lists every npm package with
// code in an output chunk, the hash worker included, or with a stylesheet
// or a file (a font, an image) in the build output, with its license text
// read from the package's own LICENSE file. ADR 0004: bundled third-party
// code keeps its notices in the build output.
//
// Packages come from the module ids of the rendered chunks in
// `generateBundle`, and from the source paths of the emitted assets. A
// stylesheet module renders no JavaScript (Vite moves its CSS into a .css
// asset), so it counts even with a rendered length of 0. The worker is a separate build, so the plugin has a
// second part for `worker.plugins`; both share one list. The worker build
// runs while the main build transforms the code that starts it, so its
// packages are known before the main build's `generateBundle`. Small
// helpers the bundler adds as virtual modules (`\0vite/...`,
// `\0rolldown/...`) count as code of the vite and rolldown packages.

import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { Plugin } from "vite";
import { z } from "zod";

/** The file name in the build output. */
export const NOTICES_FILE_NAME = "THIRD-PARTY-NOTICES.txt";

/** One bundled npm package and its notices. */
export interface PackageNotice {
  /** The package name, for example `react` or `@tanstack/query-core`. */
  readonly name: string;
  readonly version: string;
  /** The SPDX expression from `package.json`, or `UNKNOWN`. */
  readonly license: string;
  /** The text of every LICENSE, LICENCE, COPYING and NOTICE file. */
  readonly text: string;
}

/** Thrown when a bundled package has no license text. */
export class MissingLicenseError extends Error {
  /**
   * @param packages The packages without a license file, as `name@version`.
   */
  constructor(readonly packages: readonly string[]) {
    super(
      `No license text for bundled package(s): ${packages.join(", ")}. ` +
        `Each npm package in the build output needs a LICENSE file; ` +
        `see ADR 0004.`,
    );
    this.name = "MissingLicenseError";
  }
}

/** The fields of `package.json` the notices need. */
const PackageJson = z.object({
  name: z.string().min(1),
  version: z.string().min(1),
  license: z
    .union([z.string(), z.object({ type: z.string() })])
    .optional()
    .transform((value) => (typeof value === "string" ? value : value?.type)),
  // The old `licenses` array, still found in some packages.
  licenses: z.array(z.object({ type: z.string() })).optional(),
});

/** License and copyright files, for example `LICENSE`, `LICENSE-MIT.txt`. */
const LICENSE_FILE = /^(?:licen[cs]e|copying)(?:[.\-_].*)?$/i;

/** Apache-2.0 section 4(d) asks for the NOTICE file too. */
const NOTICE_FILE = /^notice(?:\..*)?$/i;

/**
 * The root folder of the npm package a module comes from.
 *
 * Handles pnpm's layout (`node_modules/.pnpm/x@1/node_modules/x/...`),
 * scoped names, Windows separators, the `\0` prefix of virtual modules and
 * query strings.
 * @param moduleId A module id from a rendered chunk.
 * @returns The package root with forward slashes, or null when the module is
 *   not in `node_modules` (the app's own code, or a workspace package).
 */
export function packageRootOf(moduleId: string): string | null {
  const id = moduleId.replace(/^\0/, "").replace(/[?#].*$/, "");
  const normalized = id.replaceAll("\\", "/");
  const marker = "/node_modules/";
  const at = normalized.lastIndexOf(marker);
  if (at === -1) return null;
  const rest = normalized.slice(at + marker.length).split("/");
  const first = rest[0];
  if (first === undefined || first === "" || first === ".pnpm") return null;
  const nameParts = first.startsWith("@") ? rest.slice(0, 2) : [first];
  if (nameParts.length === 0 || nameParts.some((p) => p === "")) return null;
  return `${normalized.slice(0, at + marker.length)}${nameParts.join("/")}`;
}

/**
 * Reads a package's name, version, license and license files.
 * @param root The package root folder.
 * @returns The notice; `text` is empty when the package has no license file.
 */
export function readPackageNotice(root: string): PackageNotice {
  const json: unknown = JSON.parse(
    readFileSync(path.join(root, "package.json"), "utf8"),
  );
  const pkg = PackageJson.parse(json);
  const license =
    pkg.license ?? pkg.licenses?.map((l) => l.type).join(" OR ") ?? "UNKNOWN";
  const files = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, "en"));
  const licenseFiles = files.filter((f) => LICENSE_FILE.test(f));
  const noticeFiles = files.filter((f) => NOTICE_FILE.test(f));
  const texts = [...licenseFiles, ...noticeFiles].map((f) =>
    readFileSync(path.join(root, f), "utf8").replace(/\r\n?/g, "\n").trim(),
  );
  return {
    name: pkg.name,
    version: pkg.version,
    license,
    text: texts.filter((t) => t !== "").join("\n\n"),
  };
}

/**
 * Builds the npm section of the notices file. Packages are sorted by name;
 * identical license texts are printed once, after the list of the packages
 * they belong to.
 * @param packages The bundled packages.
 * @returns The section, ending in a newline.
 * @throws {MissingLicenseError} When a package has no license text.
 */
export function renderPackageNotices(
  packages: readonly PackageNotice[],
): string {
  const missing = packages
    .filter((p) => p.text === "")
    .map((p) => `${p.name}@${p.version}`);
  if (missing.length > 0) throw new MissingLicenseError(missing);

  const sorted = [...packages].sort(
    (a, b) =>
      a.name.localeCompare(b.name, "en") ||
      a.version.localeCompare(b.version, "en"),
  );
  // One numbered text per distinct license text, in first-use order.
  const textIds = new Map<string, number>();
  for (const p of sorted) {
    if (!textIds.has(p.text)) textIds.set(p.text, textIds.size + 1);
  }

  const lines: string[] = [
    "npm packages bundled into the app",
    "---------------------------------",
    "",
    "Generated at build time from the modules in assets/*.js, the hash",
    "worker included, the stylesheets they import and the files in",
    "assets/ that come from a package, such as fonts. The license is the",
    "one in each package's package.json; the texts come from the",
    "package's own LICENSE (and NOTICE) files and follow the list.",
    "",
  ];
  for (const p of sorted) {
    lines.push(
      `${p.name} ${p.version}`,
      `  License: ${p.license}`,
      `  Text: [${String(textIds.get(p.text))}] below`,
      "",
    );
  }
  for (const [text, id] of textIds) {
    const users = sorted
      .filter((p) => p.text === text)
      .map((p) => `${p.name} ${p.version}`);
    const title = `[${String(id)}] ${users.join(", ")}`;
    lines.push("", title, "-".repeat(Math.min(title.length, 72)), "", text, "");
  }
  return `${lines.join("\n")}\n`;
}

/** What the rendered chunks of one build offer, by file name. */
type BundleLike = Record<
  string,
  | {
      type: "chunk";
      modules: Record<string, { renderedLength: number }>;
    }
  | {
      type: "asset";
      /** Source paths of the asset, absolute or relative to the Vite root. */
      originalFileNames?: readonly string[];
    }
>;

/** Stylesheet modules, by extension: they render no JavaScript. */
const STYLESHEET = /\.(?:css|less|sass|scss|styl|stylus|pcss|postcss|sss)$/i;

/**
 * Whether a module is a stylesheet, whose code lands in a .css asset rather
 * than in the chunk.
 * @param moduleId A module id from a rendered chunk.
 * @returns True for `.css`, `.scss` and the other stylesheet extensions,
 *   query strings ignored.
 */
export function isStylesheet(moduleId: string): boolean {
  return STYLESHEET.test(moduleId.replace(/[?#].*$/, ""));
}

/**
 * Virtual modules the bundler adds to chunks, by id prefix, and the npm
 * package whose code they are.
 */
export const BUNDLER_HELPERS: readonly (readonly [string, string])[] = [
  ["\0vite/", "vite"],
  ["\0rolldown/", "rolldown"],
];

/** Thrown for a virtual module that is not a known bundler helper. */
export class UnknownVirtualModuleError extends Error {
  /** @param moduleId The module id, `\0` prefix included. */
  constructor(readonly moduleId: string) {
    super(
      `Unknown virtual module in the build output: ${JSON.stringify(moduleId)}. ` +
        `Add the package it comes from to BUNDLER_HELPERS in ` +
        `apps/web/notices/thirdPartyNotices.ts.`,
    );
    this.name = "UnknownVirtualModuleError";
  }
}

/**
 * Finds the root of a bundler package (vite, or a package vite depends on,
 * such as rolldown), as installed for this app.
 * @param name The package name.
 * @returns The package root with forward slashes.
 */
export function bundlerPackageRoot(name: string): string {
  const vite = createRequire(import.meta.url).resolve("vite/package.json");
  const json =
    name === "vite"
      ? vite
      : createRequire(vite).resolve(`${name}/package.json`);
  return path.dirname(json).replaceAll("\\", "/");
}

/**
 * The package roots with code in any chunk of a bundle, or with an emitted
 * asset (a font, an image). Script modules that were tree-shaken to nothing
 * (rendered length 0) do not count; stylesheet modules always count,
 * because their CSS is in a .css asset.
 * @param bundle The `bundle` argument of `generateBundle`.
 * @param helperRoot Finds the root of a {@link BUNDLER_HELPERS} package.
 * @param root The Vite root, which relative asset source paths start from.
 * @returns The package roots, absolute, with forward slashes.
 * @throws {UnknownVirtualModuleError} For a virtual module with code that is
 *   not a known bundler helper.
 */
export function packageRootsInBundle(
  bundle: BundleLike,
  helperRoot: (name: string) => string = bundlerPackageRoot,
  root: string = process.cwd(),
): Set<string> {
  const roots = new Set<string>();
  for (const output of Object.values(bundle)) {
    if (output.type === "asset") {
      for (const source of output.originalFileNames ?? []) {
        const absolute = path.resolve(root, source).replaceAll("\\", "/");
        const packageRoot = packageRootOf(absolute);
        if (packageRoot !== null) roots.add(packageRoot);
      }
      continue;
    }
    for (const [id, info] of Object.entries(output.modules)) {
      if (info.renderedLength === 0 && !isStylesheet(id)) continue;
      if (id.startsWith("\0")) {
        const helper = BUNDLER_HELPERS.find(([prefix]) =>
          id.startsWith(prefix),
        );
        if (helper === undefined) throw new UnknownVirtualModuleError(id);
        roots.add(helperRoot(helper[1]));
        continue;
      }
      const root = packageRootOf(id);
      if (root !== null) roots.add(root);
    }
  }
  return roots;
}

/** Options of {@link thirdPartyNotices}. */
export interface ThirdPartyNoticesOptions {
  /** The hand-written notices that start the file (the WASM crates). */
  headerFile: string;
}

/** The two halves of the plugin. */
export interface ThirdPartyNoticesPlugins {
  /** For `plugins`: collects the main chunks and writes the file. */
  main: Plugin;
  /** For `worker.plugins`: collects the worker chunks. */
  worker: Plugin;
}

/**
 * Creates the notices plugin. Put `main` in `plugins` and `worker` in
 * `worker.plugins`. Runs only in `vite build`.
 * @param options Where the hand-written header is.
 * @returns The two plugins, sharing one package list.
 */
export function thirdPartyNotices(
  options: ThirdPartyNoticesOptions,
): ThirdPartyNoticesPlugins {
  const roots = new Set<string>();
  // Set from the resolved config before any bundle is generated.
  let viteRoot = process.cwd();
  const collect = (bundle: BundleLike): string | null => {
    try {
      for (const root of packageRootsInBundle(
        bundle,
        bundlerPackageRoot,
        viteRoot,
      )) {
        roots.add(root);
      }
      return null;
    } catch (error) {
      if (error instanceof UnknownVirtualModuleError) return error.message;
      throw error;
    }
  };
  return {
    worker: {
      name: "cheaperdrive:third-party-notices-worker",
      apply: "build",
      generateBundle(_output, bundle) {
        const problem = collect(bundle);
        if (problem !== null) this.error(problem);
      },
    },
    main: {
      name: "cheaperdrive:third-party-notices",
      apply: "build",
      configResolved(config) {
        viteRoot = config.root;
      },
      generateBundle(_output, bundle) {
        const problem = collect(bundle);
        if (problem !== null) this.error(problem);
        // The app's own workspace packages are cheaperdrive's MIT code. They
        // never get here: Vite resolves them through their symlinks to their
        // real paths under packages/ or apps/, outside node_modules, so
        // packageRootOf returns null for them. No filter by package name: a
        // third-party package could take any name, and still needs its
        // notice.
        const packages = [...roots].map(readPackageNotice);
        let npmSection: string;
        try {
          npmSection = renderPackageNotices(packages);
        } catch (error) {
          if (error instanceof MissingLicenseError) this.error(error.message);
          throw error;
        }
        const header = readFileSync(options.headerFile, "utf8")
          .replace(/\r\n?/g, "\n")
          .trimEnd();
        this.emitFile({
          type: "asset",
          fileName: NOTICES_FILE_NAME,
          source: `${header}\n\n\n${npmSection}`,
        });
      },
    },
  };
}
