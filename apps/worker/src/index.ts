import { createApp } from "./app";
import { HOURLY_CRON, runHourlyJobs } from "./jobs";
import { storageFor } from "./storage";

const app = createApp();

/**
 * Cron Triggers: the hourly run expires stale uploads and deletes queued
 * objects. The daily run (`0 3 * * *`) has no jobs yet (ADR 0006, 0008).
 */
const scheduled: ExportedHandlerScheduledHandler<Env> = (
  controller,
  env,
  ctx,
) => {
  if (controller.cron === HOURLY_CRON) {
    ctx.waitUntil(runHourlyJobs(env.DB, storageFor(env), Date.now()));
  }
};

export default {
  fetch: app.fetch,
  scheduled,
} satisfies ExportedHandler<Env>;
