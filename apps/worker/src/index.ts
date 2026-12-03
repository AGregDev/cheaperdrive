import { createApp } from "./app";

const app = createApp();

const scheduled: ExportedHandlerScheduledHandler<Env> = () => {
  // Scheduled jobs (ADR 0006, 0008) come in later slices.
};

export default {
  fetch: app.fetch,
  scheduled,
} satisfies ExportedHandler<Env>;
