// Everything after sign-in: the query client, the upload queue, the router.

import type { Me } from "@cheaperdrive/api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type RouterHistory, RouterProvider } from "@tanstack/react-router";
import { type JSX, useState } from "react";
import { type ApiClient, createApiClient } from "./api/client";
import { type AppServices, AppServicesContext } from "./context";
import { refreshFolder } from "./folders/queries";
import { hashFile } from "./hash/hashFile";
import { createAppRouter } from "./router";
import { UploadQueue, type UploadQueueDeps } from "./uploads/queue";
import { sendPart } from "./uploads/xhr";

/** Props of {@link SignedInApp}. Everything but `me` is for tests. */
export interface SignedInAppProps {
  /** The signed-in user, from `GET /api/me`. */
  me: Me;
  /** Move focus to the first page's heading, as after "Try again". */
  focusHeading?: boolean;
  /** The API client; the real one by default. */
  api?: ApiClient;
  /** The router history; the browser's by default. */
  history?: RouterHistory;
  /** The query client; a new one by default. */
  queryClient?: QueryClient;
  /** Replaces the part sender, hashing or retry timing of the upload queue. */
  uploadDeps?: Partial<
    Pick<UploadQueueDeps, "sendPart" | "hash" | "wait" | "random">
  >;
}

/** The signed-in app: the folder views and the upload queue. */
export function SignedInApp({
  me,
  focusHeading = false,
  api,
  history,
  queryClient,
  uploadDeps,
}: SignedInAppProps): JSX.Element {
  const [client] = useState(() => queryClient ?? new QueryClient());
  const [services] = useState((): AppServices => {
    const apiClient = api ?? createApiClient();
    const uploads = new UploadQueue({
      api: apiClient,
      sendPart,
      hash: (blob, { signal }) => hashFile(blob, { signal }),
      onFileUploaded: (file) => {
        void refreshFolder(client, file.folderId);
      },
      ...uploadDeps,
    });
    return { me, api: apiClient, uploads, focusFirstHeading: focusHeading };
  });
  const [router] = useState(() => createAppRouter(history));

  return (
    <QueryClientProvider client={client}>
      <AppServicesContext value={services}>
        <RouterProvider router={router} />
      </AppServicesContext>
    </QueryClientProvider>
  );
}
