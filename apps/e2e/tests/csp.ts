import type { Page } from "@playwright/test";

/** The Content-Security-Policy that apps/web/public/_headers sets. */
export const APP_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'sha256-38RhXrc7EdReTKsOm23ZPOCUgniTUUcjky8QOOrQx6o=' 'sha256-gYiS/BvZvRcK27JIXTuwhZ3hs2+VJ1X+2gUlE+farlg='; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

/** The hash worker's script, as Vite names it in the build. */
const HASH_WORKER_SCRIPT = /\/assets\/hash\.worker-[^/]+\.js$/u;

/**
 * Put in front of the hash worker's script: logs every CSP violation in the
 * worker. The browser does not report those to the page itself, but
 * Playwright passes a worker's console messages on to the page. The worker
 * is one bundled file without imports, so this runs before its own code.
 */
const WORKER_WATCHER = `self.addEventListener("securitypolicyviolation", (event) => {
  console.error("Content Security Policy violation in a worker: " +
    event.violatedDirective + " blocked " + event.blockedURI + " at " +
    event.sourceFile + ":" + event.lineNumber);
});
`;

/**
 * Whether a route handler failed because its request went away: a reload
 * or the end of the test while the worker's script was in flight makes
 * Playwright dispose the fetched response or close the page. No page is
 * left to run that script, so nothing is lost.
 * @param error What the route handler caught.
 * @returns True for a dropped request; any other error is real.
 */
function isDroppedRequest(error: unknown): boolean {
  return (
    error instanceof Error &&
    /has been disposed|has been closed/u.test(error.message)
  );
}

/**
 * Records every Content-Security-Policy violation of a page from now on:
 * `securitypolicyviolation` events in the page and in the hash worker, and
 * the browser's CSP console errors. Call it before the first `goto`.
 * @param page The page to watch.
 * @returns The list the violations are added to, one line each.
 */
export async function watchCspViolations(page: Page): Promise<string[]> {
  const violations: string[] = [];
  await page.exposeFunction("cheaperdriveCspViolation", (line: string) => {
    violations.push(line);
  });
  // The response keeps its own headers, so the worker runs under the CSP.
  await page.route(HASH_WORKER_SCRIPT, async (route) => {
    try {
      const response = await route.fetch();
      await route.fulfill({
        response,
        body: WORKER_WATCHER + (await response.text()),
      });
    } catch (error) {
      if (!isDroppedRequest(error)) throw error;
    }
  });
  await page.addInitScript({
    content: `document.addEventListener("securitypolicyviolation", (event) => {
      window.cheaperdriveCspViolation(
        "securitypolicyviolation: " + event.violatedDirective + " blocked " +
          event.blockedURI + " at " + event.sourceFile + ":" + event.lineNumber,
      );
    }, true);`,
  });
  page.on("console", (message) => {
    if (/Content.Security.Policy/iu.test(message.text())) {
      violations.push(`console ${message.type()}: ${message.text()}`);
    }
  });
  return violations;
}
