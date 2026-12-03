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
 * True when `error` is a name clash: a UNIQUE failure on `index` or the
 * `name_conflict` raised by the file-versus-folder triggers.
 */
export function isNameConflict(error: unknown, index: string): boolean {
  const message = d1Message(error);
  return (
    message.includes(`UNIQUE constraint failed: index '${index}'`) ||
    message.includes("name_conflict")
  );
}
