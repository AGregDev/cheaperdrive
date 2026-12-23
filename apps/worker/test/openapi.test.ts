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
const ResponseObject = z.object({
  content: z
    .record(z.string(), z.object({ schema: z.record(z.string(), z.unknown()) }))
    .optional(),
});
const Document = z.object({
  openapi: z.literal("3.1.0"),
  paths: z.record(
    z.string(),
    z.record(
      z.string(),
      z.object({
        responses: z.record(z.string(), ResponseObject),
        security: z.array(z.record(z.string(), z.array(z.string()))).optional(),
      }),
    ),
  ),
  components: z.object({
    schemas: z.record(z.string(), z.unknown()),
    securitySchemes: z.record(z.string(), z.unknown()),
  }),
});

/** The `$ref` of each JSON response, by status. */
function jsonRefs(
  responses: Record<string, z.infer<typeof ResponseObject>>,
): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(responses).map(([status, response]) => {
      const schema = response.content?.["application/json"]?.schema;
      return [
        status,
        schema === undefined ? undefined : Ref.parse(schema).$ref,
      ];
    }),
  );
}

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
    expect(jsonRefs(me?.responses ?? {})).toEqual({
      200: "#/components/schemas/Me",
      401: "#/components/schemas/ErrorBody",
      403: "#/components/schemas/ErrorBody",
      500: "#/components/schemas/ErrorBody",
      503: "#/components/schemas/ErrorBody",
    });
    expect(
      jsonRefs(parsed.paths["/api/health"]?.get?.responses ?? {})["200"],
    ).toBe("#/components/schemas/Health");
    expect(Object.keys(parsed.components.schemas).sort()).toEqual([
      "CompleteUploadRequest",
      "ConnectedDevice",
      "CreateFolderRequest",
      "CreateShareRequest",
      "CreateUploadRequest",
      "CreatedFolder",
      "CreatedShare",
      "Device",
      "DeviceList",
      "DeviceRequest",
      "EmptyTrashRequest",
      "ErrorBody",
      "FileEntry",
      "FolderListing",
      "Health",
      "ItemResults",
      "ItemsRequest",
      "Me",
      "MoveItemsRequest",
      "RenameRequest",
      "S3StorageInput",
      "SaveStorageRequest",
      "ShareList",
      "StorageSettings",
      "StorageTestResult",
      "TrashList",
      "UploadSession",
      "UploadedPart",
    ]);
    expect(Object.keys(parsed.components.securitySchemes)).toEqual([
      "cloudflareAccess",
    ]);
  });
});

describe("slice 2 routes", () => {
  const parsed = Document.parse(document);
  const error = "#/components/schemas/ErrorBody";

  it.each([
    ["/api/folders/{id}", "get", "FolderListing", ["400", "404"]],
    ["/api/folders", "post", "CreatedFolder", ["400", "404", "409"]],
    ["/api/uploads", "post", "UploadSession", ["400", "404", "409", "413"]],
    ["/api/uploads/{id}", "get", "UploadSession", ["400", "404"]],
    [
      "/api/uploads/{id}/parts/{partNumber}",
      "put",
      "UploadedPart",
      ["400", "404", "409", "411"],
    ],
    [
      "/api/uploads/{id}/complete",
      "post",
      "FileEntry",
      ["400", "404", "409", "413"],
    ],
    ["/api/uploads/{id}", "delete", undefined, ["400", "404", "409"]],
    ["/api/shares", "post", "CreatedShare", ["400", "404"]],
    ["/api/shares", "get", "ShareList", ["400"]],
    ["/api/shares/{id}", "delete", undefined, ["400", "404"]],
    ["/api/devices", "post", "ConnectedDevice", ["400"]],
    ["/api/devices", "get", "DeviceList", []],
    ["/api/devices/{id}", "patch", "Device", ["400", "404"]],
    ["/api/devices/{id}", "delete", undefined, ["400", "404"]],
    ["/api/files/{id}", "get", "FileEntry", ["400", "404"]],
    ["/api/files/{id}/raw", "get", undefined, ["400", "404", "416"]],
  ])("documents %s %s", (path, method, success, errors) => {
    const operation = parsed.paths[path]?.[method];
    expect(operation?.security).toEqual([{ cloudflareAccess: [] }]);
    const refs = jsonRefs(operation?.responses ?? {});
    if (success !== undefined) {
      expect(Object.values(refs)).toContain(`#/components/schemas/${success}`);
    }
    for (const status of [...errors, "401", "403", "500", "503"]) {
      expect(refs[status], `${method} ${path} ${status}`).toBe(error);
    }
  });

  it("documents the part body and raw responses as binary, not JSON", () => {
    const PartBody = z.object({
      paths: z.object({
        "/api/uploads/{id}/parts/{partNumber}": z.object({
          put: z.object({
            requestBody: z.object({
              content: z.record(z.string(), z.unknown()),
            }),
          }),
        }),
      }),
    });
    expect(
      Object.keys(
        PartBody.parse(document).paths["/api/uploads/{id}/parts/{partNumber}"]
          .put.requestBody.content,
      ),
    ).toEqual(["application/octet-stream"]);
    const raw = parsed.paths["/api/files/{id}/raw"]?.get;
    expect(Object.keys(raw?.responses["200"]?.content ?? {})).toEqual([
      "application/octet-stream",
    ]);
    expect(raw?.responses["304"]?.content).toBeUndefined();
    expect(
      parsed.paths["/api/uploads/{id}"]?.delete?.responses["204"]?.content,
    ).toBeUndefined();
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
