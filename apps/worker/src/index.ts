import { createApp } from "./app";
import { HOURLY_CRON, runHourlyJobs } from "./jobs";
import { MOVE_CRON, runStorageMove } from "./storageMove";
import { storagesFor } from "./storages";

const app = createApp();

/**
 * Cron Triggers: the hourly run expires stale uploads and deletes queued
 * objects. The run every minute moves files after the owner switched to
 * another bucket (ADR 0021). The daily run (`0 3 * * *`) has no jobs yet (ADR 0006, 0008).
 */
const scheduled: ExportedHandlerScheduledHandler<Env> = (
  controller,
  env,
  ctx,
) => {
  if (controller.cron === HOURLY_CRON) {
    ctx.waitUntil(runHourlyJobs(env.DB, storagesFor(env), Date.now()));
  } else if (controller.cron === MOVE_CRON) {
    ctx.waitUntil(runStorageMove(env.DB, storagesFor(env)));
  }
};

export default {
  fetch: app.fetch,
  scheduled,
} satisfies ExportedHandler<Env>;
