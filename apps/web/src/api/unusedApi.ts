// For tests only: an API client in which every call fails.

import { type ApiClient, createApiClient } from "./client";

/** Spread it into a fake client, then replace the calls the test uses. */
export const unusedApi: ApiClient = createApiClient(() =>
  Promise.reject(new Error("The test did not expect this request.")),
);
