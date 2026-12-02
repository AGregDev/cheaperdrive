import { Hono } from "hono";

const app = new Hono<{ Bindings: Env }>();

app.get("/api/health", (c) => c.json({ status: "ok" }));

const scheduled: ExportedHandlerScheduledHandler<Env> = () => {
  // Scheduled jobs (ADR 0006, 0008) come in later slices.
};

export default {
  fetch: app.fetch,
  scheduled,
} satisfies ExportedHandler<Env>;
