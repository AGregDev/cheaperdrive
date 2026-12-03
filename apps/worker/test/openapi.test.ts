/**
 * The committed OpenAPI document and the API contract.
 *
 * `openapi.json` must equal the document built from the route schemas.
 * Regenerate it with `pnpm --filter @cheaperdrive/worker openapi`, which runs
 * this file with `--update` so Vitest rewrites the file snapshot.
 */
import { ErrorBody, Me } from "@cheaperdrive/api";
import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildOpenApiDocument, formatJson } from "../src/openapi";
import { accessHeaders, PROD_ORIGIN, resetUsers, userToken } from "./helpers";

const REGENERATE = "pnpm --filter @cheaperdrive/worker openapi";

const document = buildOpenApiDocument();

const Ref = z.object({ $ref: z.string() });
const JsonResponse = z.object({
  content: z.object({ "application/json": z.object({ schema: Ref }) }),
});
const Document = z.object({
  openapi: z.literal("3.1.0"),
  paths: z.record(
    z.string(),
    z.record(
      z.string(),
      z.object({
        responses: z.record(z.string(), JsonResponse),
        security: z.array(z.record(z.string(), z.array(z.string()))).optional(),
      }),
    ),
  ),
  components: z.object({
    schemas: z.record(z.string(), z.unknown()),
    securitySchemes: z.record(z.string(), z.unknown()),
  }),
});

beforeEach(resetUsers);

describe("OpenAPI document", () => {
  it("matches the committed apps/worker/openapi.json", async () => {
    await expect(
      formatJson(document),
      `apps/worker/openapi.json is stale: regenerate with \`${REGENERATE}\``,
    ).toMatchFileSnapshot("../openapi.json");
  });

  it("lists /api/me and /api/health with the shared schemas", () => {
    const parsed = Document.parse(document);
    const me = parsed.paths["/api/me"]?.get;
    expect(me?.security).toEqual([{ cloudflareAccess: [] }]);
    expect(
      Object.fromEntries(
        Object.entries(me?.responses ?? {}).map(([status, response]) => [
          status,
          response.content["application/json"].schema.$ref,
        ]),
      ),
    ).toEqual({
      200: "#/components/schemas/Me",
      401: "#/components/schemas/ErrorBody",
      403: "#/components/schemas/ErrorBody",
      500: "#/components/schemas/ErrorBody",
      503: "#/components/schemas/ErrorBody",
    });
    expect(
      parsed.paths["/api/health"]?.get?.responses["200"]?.content[
        "application/json"
      ].schema.$ref,
    ).toBe("#/components/schemas/Health");
    expect(Object.keys(parsed.components.schemas).sort()).toEqual([
      "ErrorBody",
      "Health",
      "Me",
    ]);
    expect(Object.keys(parsed.components.securitySchemes)).toEqual([
      "cloudflareAccess",
    ]);
  });
});

describe("contract: real /api/me responses", () => {
  it("200 matches Me", async () => {
    const response = await exports.default.fetch(`${PROD_ORIGIN}/api/me`, {
      headers: accessHeaders(await userToken("contract@example.com")),
    });
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    // zod strips unknown keys, so equality also proves there are no extra fields.
    expect(body).toEqual(Me.parse(body));
    expect(Me.parse(body).user.role).toBe("owner");
  });

  it("401 matches ErrorBody", async () => {
    const response = await exports.default.fetch(`${PROD_ORIGIN}/api/me`);
    expect(response.status).toBe(401);
    const body: unknown = await response.json();
    expect(body).toEqual(ErrorBody.parse(body));
  });
});
