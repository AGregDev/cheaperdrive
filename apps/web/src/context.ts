// React contexts for what every signed-in screen needs.

import type { Me } from "@cheaperdrive/api";
import { createContext, useContext } from "react";
import type { ApiClient } from "./api/client";
import type { UploadQueue } from "./uploads/queue";

/** What the signed-in part of the app shares. */
export interface AppServices {
  /** The signed-in user and their home folder. */
  me: Me;
  /** The JSON API client. */
  api: ApiClient;
  /** The upload queue for this page. */
  uploads: UploadQueue;
  /** Focus the first page's heading too, not only after navigation. */
  focusFirstHeading: boolean;
}

/** Provided by SignedInApp. */
export const AppServicesContext = createContext<AppServices | null>(null);

/**
 * The signed-in user, the API client and the upload queue.
 * @returns The services from the nearest SignedInApp.
 * @throws {Error} Outside SignedInApp.
 */
export function useAppServices(): AppServices {
  const services = useContext(AppServicesContext);
  if (services === null) {
    throw new Error("useAppServices must be used inside SignedInApp.");
  }
  return services;
}
