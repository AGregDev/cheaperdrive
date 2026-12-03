/**
 * The OpenAPI 3.1 document, built from the route schemas. It is committed as
 * `apps/worker/openapi.json` and never served over HTTP; `test/openapi.test.ts`
 * fails when the committed file is stale.
 */
import { createApp } from "./app";

/** Title and version written into the document. */
export const OPENAPI_INFO = {
  title: "cheaperdrive API",
  version: "0.1.0",
  description:
    "The HTTP API of the cheaperdrive Worker. Every route except /api/health needs a Cloudflare Access token.",
};

/** Builds the OpenAPI 3.1 document of the API. */
export function buildOpenApiDocument(): ReturnType<
  ReturnType<typeof createApp>["getOpenAPI31Document"]
> {
  return createApp().getOpenAPI31Document({
    openapi: "3.1.0",
    info: OPENAPI_INFO,
  });
}

/**
 * Serialises JSON the way Prettier formats a `.json` file, so the committed
 * document passes `prettier --check`: objects always expanded, arrays of
 * primitives on one line when they fit in 80 columns.
 */
export function formatJson(value: unknown): string {
  return `${formatValue(value, 0, 0)}\n`;
}

const PRINT_WIDTH = 80;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatValue(value: unknown, indent: number, prefix: number): string {
  const pad = " ".repeat(indent + 2);
  const end = " ".repeat(indent);
  if (Array.isArray(value)) {
    const items: unknown[] = value;
    if (items.length === 0) {
      return "[]";
    }
    if (items.every((item) => !isRecord(item) && !Array.isArray(item))) {
      const inline = `[${items.map((item) => JSON.stringify(item)).join(", ")}]`;
      // +1 for a possible trailing comma after the array.
      if (prefix + inline.length + 1 <= PRINT_WIDTH) {
        return inline;
      }
    }
    const lines = items.map(
      (item) => `${pad}${formatValue(item, indent + 2, indent + 2)}`,
    );
    return `[\n${lines.join(",\n")}\n${end}]`;
  }
  if (isRecord(value)) {
    const entries = Object.entries(value).filter(
      ([, item]) => item !== undefined,
    );
    if (entries.length === 0) {
      return "{}";
    }
    const lines = entries.map(([key, item]) => {
      const head = `${pad}${JSON.stringify(key)}: `;
      return `${head}${formatValue(item, indent + 2, head.length)}`;
    });
    return `{\n${lines.join(",\n")}\n${end}}`;
  }
  return JSON.stringify(value);
}
