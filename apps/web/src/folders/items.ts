// Words for files and folders, and putting them in the trash with an Undo.

import type { ItemRef, ItemResult } from "@cheaperdrive/api";
import type { QueryClient } from "@tanstack/react-query";
import type { ApiClient } from "../api/client";
import { showToast } from "../ui/Toast";
import { refreshItems } from "./queries";

/** A file or folder with the name people know it by. */
export interface NamedItem extends ItemRef {
  readonly name: string;
}

/** What the functions here need from the app. */
interface ItemServices {
  readonly api: ApiClient;
  readonly queryClient: QueryClient;
}

/**
 * Names one item, or counts several.
 * @param items At least one item.
 * @returns For example "Scans", or "3 items".
 */
export function describeItems(items: readonly { name: string }[]): string {
  const [first] = items;
  return items.length === 1 && first !== undefined
    ? first.name
    : countItems(items.length);
}

/**
 * Counts items in words.
 * @param count How many.
 * @returns "1 item" or "3 items".
 */
export function countItems(count: number): string {
  return count === 1 ? "1 item" : `${String(count)} items`;
}

/**
 * The items a request changed.
 * @param items The items it was sent.
 * @param results The answer.
 * @returns Those with the outcome `done`, under the names they have now.
 */
export function doneItems(
  items: readonly NamedItem[],
  results: readonly ItemResult[],
): NamedItem[] {
  const done = new Map(
    results
      .filter((result) => result.outcome === "done")
      .map((result) => [result.id, result.name]),
  );
  return items
    .filter((item) => done.has(item.id))
    .map((item) => ({ ...item, name: done.get(item.id) ?? item.name }));
}

/**
 * Puts items in the trash and says so in a toast with Undo. Never rejects: a
 * failure is a toast too.
 * @param services The API client and the query client.
 * @param items At most `MAX_ITEMS` items.
 */
export async function trashItems(
  services: ItemServices,
  items: readonly NamedItem[],
): Promise<void> {
  const { api, queryClient } = services;
  try {
    const { results } = await api.trashItems(items);
    const done = doneItems(items, results);
    const failed = items.length - done.length;
    if (done.length > 0) {
      showToast(`${describeItems(done)} moved to the trash.`, {
        action: {
          label: "Undo",
          onPress: () => {
            void undoTrash(services, done);
          },
        },
      });
    }
    if (failed > 0) {
      showToast(`${countItems(failed)} could not be moved to the trash.`);
    }
  } catch {
    showToast(
      `${describeItems(items)} could not be moved to the trash. Try again.`,
    );
  }
  await refreshItems(queryClient);
}

/** Takes items out of the trash again. Never rejects. */
async function undoTrash(
  { api, queryClient }: ItemServices,
  items: readonly NamedItem[],
): Promise<void> {
  try {
    const { results } = await api.restoreItems(items);
    const done = doneItems(items, results);
    const failed = items.length - done.length;
    if (done.length > 0) showToast(`${describeItems(done)} restored.`);
    if (failed > 0) {
      showToast(`${countItems(failed)} could not be restored.`);
    }
  } catch {
    showToast(
      `${describeItems(items)} could not be restored. You can try again from the Trash page.`,
    );
  }
  await refreshItems(queryClient);
}
