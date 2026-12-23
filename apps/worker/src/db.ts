/**
 * Small D1 helpers: every row is parsed with zod, and D1 error messages are
 * read the way workerd reports them.
 */
import { z } from "zod";

/** The D1 methods the Worker uses; `env.DB` satisfies it. */
export type Db = Pick<D1Database, "prepare" | "batch">;

/** Runs `statement` and parses its first row, or returns `undefined`. */
export async function firstRow<T extends z.ZodType>(
  schema: T,
  statement: D1PreparedStatement,
): Promise<z.infer<T> | undefined> {
  const row = await statement.first();
  return row === null ? undefined : schema.parse(row);
}

/** Runs `statement` and parses every row. */
export async function allRows<T extends z.ZodType>(
  schema: T,
  statement: D1PreparedStatement,
): Promise<z.infer<T>[]> {
  const { results } = await statement.all();
  return z.array(schema).parse(results);
}

/** The error's message plus its cause's, where D1 puts the SQLite text. */
export function d1Message(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const cause = error.cause instanceof Error ? error.cause.message : "";
  return `${error.message} ${cause}`;
}

/**
 * The ways SQLite reports a name clash. It names the index only when that has
 * an expression in it, as `folders_live_name` does, else the columns. The
 * triggers that compare files with folders raise `name_conflict`.
 */
const NAME_CONFLICTS = [
  "UNIQUE constraint failed: index 'folders_live_name'",
  "UNIQUE constraint failed: files.folder_id, files.name_key",
  "name_conflict",
];

/** True when `error` says that a live file or folder already has the name. */
export function isNameConflict(error: unknown): boolean {
  const message = d1Message(error);
  return NAME_CONFLICTS.some((text) => message.includes(text));
}
