// Claude Code PostToolUse hook: formats the file Claude just wrote or edited.
//
// Prettier handles the files it knows (TS, JS, JSON, Markdown, YAML, CSS,
// HTML) and respects .gitignore and .prettierignore. rustfmt handles Rust and
// reads rustfmt.toml. Files outside this repository are left alone.
//
// The hook never blocks Claude: a formatter error (for example a syntax error
// in a half-written file) is ignored here and caught by `just ci` instead.

import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { text } from "node:stream/consumers";
import * as prettier from "prettier";

const projectDir = path.resolve(
  process.env.CLAUDE_PROJECT_DIR ?? path.join(import.meta.dirname, "..", ".."),
);

/**
 * Returns the edited file's path from the hook's stdin payload.
 * @param {unknown} payload Parsed hook input.
 * @returns {string | undefined} Absolute path, or undefined if there is none.
 */
function editedFile(payload) {
  if (typeof payload !== "object" || payload === null) return undefined;
  if (!("tool_input" in payload)) return undefined;
  const toolInput = payload.tool_input;
  if (typeof toolInput !== "object" || toolInput === null) return undefined;
  if (!("file_path" in toolInput)) return undefined;
  const filePath = toolInput.file_path;
  return typeof filePath === "string" ? path.resolve(filePath) : undefined;
}

/**
 * Tells whether a path lies inside this repository.
 * @param {string} filePath Absolute path.
 * @returns {boolean} True if the path is inside the project directory.
 */
function isInsideProject(filePath) {
  const relative = path.relative(projectDir, filePath);
  return (
    relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
  );
}

/**
 * Formats one file with Prettier, if Prettier knows the file type.
 * @param {string} filePath Absolute path.
 * @returns {Promise<void>}
 */
async function formatWithPrettier(filePath) {
  const info = await prettier.getFileInfo(filePath, {
    ignorePath: [
      path.join(projectDir, ".gitignore"),
      path.join(projectDir, ".prettierignore"),
    ],
  });
  if (info.ignored || info.inferredParser === null) return;
  const options = await prettier.resolveConfig(filePath, {
    editorconfig: true,
  });
  const source = await readFile(filePath, "utf8");
  const formatted = await prettier.format(source, {
    ...options,
    filepath: filePath,
  });
  if (formatted !== source) await writeFile(filePath, formatted);
}

/**
 * Formats one Rust file with rustfmt, which reads rustfmt.toml.
 * @param {string} filePath Absolute path.
 * @returns {void}
 */
function formatWithRustfmt(filePath) {
  spawnSync("rustfmt", [filePath], { cwd: projectDir, stdio: "ignore" });
}

try {
  const filePath = editedFile(JSON.parse(await text(process.stdin)));
  if (filePath !== undefined && isInsideProject(filePath)) {
    if (filePath.endsWith(".rs")) formatWithRustfmt(filePath);
    else await formatWithPrettier(filePath);
  }
} catch {
  // Never block the edit; `just ci` reports formatting problems.
}
