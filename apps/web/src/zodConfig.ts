// Turns off zod's JIT, which builds parsers with `new Function`. The app's
// Content-Security-Policy (public/_headers) has no 'unsafe-eval', and zod 4
// probes `new Function("")` when it builds an object schema unless `jitless`
// is set; under the CSP that probe reports a policy violation.
//
// zod reads the setting when a schema is built, so this module must run
// before any module that builds one: import it first in every entry point
// (main.tsx and hash/hash.worker.ts). ES modules run their imports in order.

import { z } from "zod";

z.config({ jitless: true });
