import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** WCAG 2.2 level A and AA rules, as tagged by axe-core. */
export const wcag22aa = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22aa",
];

/**
 * Resolves when every animation that ends has ended. Endless ones, such as a
 * spinner, are left out. A cancelled animation counts as ended.
 */
const animationsEnded = `Promise.allSettled(
  document
    .getAnimations()
    .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
    .map((a) => a.finished),
).then(() => undefined)`;

/**
 * Runs axe with the WCAG 2.2 AA rules and expects no violations. It waits for
 * animations first: half-faded text has a contrast nobody is left to read.
 * React Aria's announcer is left out: for some seconds it keeps an image named
 * after a button that finished loading, also when that button is gone.
 */
export async function expectNoAxeViolations(page: Page): Promise<void> {
  await page.evaluate(animationsEnded);
  const results = await new AxeBuilder({ page })
    .withTags(wcag22aa)
    .exclude("[data-live-announcer]")
    .analyze();
  expect(results.violations).toEqual([]);
}
