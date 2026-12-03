/**
 * The shared API schemas from `@cheaperdrive/api`, with OpenAPI component
 * names attached. Routes use these so the document gets `$ref`s.
 */
import { ErrorBody, Me } from "@cheaperdrive/api";
import { z } from "@hono/zod-openapi";

/** {@link Me} as the `Me` component. */
export const MeSchema = Me.openapi("Me");

/** {@link ErrorBody} as the `ErrorBody` component. */
export const ErrorBodySchema = ErrorBody.openapi("ErrorBody");

/** `GET /api/health`: the Worker is up. */
export const HealthSchema = z
  .object({ status: z.literal("ok") })
  .openapi("Health");
