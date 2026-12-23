// Code-based routes (no file-based router plugin):
//   /                    redirects to the home folder
//   /folders/$folderId   the folder view
//   /settings/storage    where files are kept, for the owner
//   /settings/shared-links  the share links that work
//   /settings/pcs        the PCs a person has connected
//   /trash               what the person put in the trash
//   anything else        "Folder not found"
// The app never uses paths under /api/ or /s/: the Worker serves those.

import {
  createRootRoute,
  createRoute,
  createRouter,
  Navigate,
  Outlet,
  type RouterHistory,
  useLocation,
  useRouter,
} from "@tanstack/react-router";
import { type JSX, useState } from "react";
import { RouterProvider as AriaRouterProvider } from "react-aria-components";
import { useAppServices } from "./context";
import { DevicesView } from "./devices/DevicesView";
import { FolderView } from "./folders/FolderView";
import { NotFoundPage } from "./folders/NotFoundView";
import { RouteFocusContext, RouteFocusTracker } from "./routeFocus";
import { SiteHeader } from "./screens";
import {
  DEVICES_PATH,
  SHARED_LINKS_PATH,
  STORAGE_SETTINGS_PATH,
  TRASH_PATH,
} from "./settings/paths";
import { StorageView } from "./settings/StorageView";
import { SharedLinksView } from "./shares/SharedLinksView";
import { TrashView } from "./trash/TrashView";
import { ToastRegion } from "./ui/Toast";
import {
  ConflictDialog,
  UploadAnnouncer,
  UploadList,
  useWarnBeforeUnload,
} from "./uploads/UploadList";

/** The layout around every signed-in page. */
function RootLayout(): JSX.Element {
  const { me, focusFirstHeading } = useAppServices();
  const router = useRouter();
  const [focusTracker] = useState(
    () => new RouteFocusTracker(focusFirstHeading),
  );
  useWarnBeforeUnload();
  return (
    <AriaRouterProvider
      navigate={(href) => {
        router.history.push(href);
      }}
    >
      <RouteFocusContext value={focusTracker}>
        <SiteHeader me={me} />
        <main>
          <Outlet />
          <UploadList />
        </main>
        <ConflictDialog />
        <UploadAnnouncer />
        <ToastRegion />
      </RouteFocusContext>
    </AriaRouterProvider>
  );
}

/** `/`: sends the person to their home folder. */
function HomeRedirect(): JSX.Element {
  const { me } = useAppServices();
  return (
    <Navigate
      to="/folders/$folderId"
      params={{ folderId: me.homeFolder.id }}
      replace
    />
  );
}

/** Unknown paths. */
function UnknownPath(): JSX.Element {
  const pathname = useLocation({ select: (location) => location.pathname });
  return <NotFoundPage pageKey={pathname} />;
}

const rootRoute = createRootRoute({
  component: RootLayout,
  notFoundComponent: UnknownPath,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: HomeRedirect,
});

const folderRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/folders/$folderId",
  component: FolderRoute,
});

/** `/folders/$folderId`. */
function FolderRoute(): JSX.Element {
  const { folderId } = folderRoute.useParams();
  return <FolderView folderId={folderId} />;
}

const storageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: STORAGE_SETTINGS_PATH,
  component: StorageView,
});

const sharedLinksRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: SHARED_LINKS_PATH,
  component: SharedLinksView,
});

const devicesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: DEVICES_PATH,
  component: DevicesView,
});

const trashRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: TRASH_PATH,
  component: TrashView,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  folderRoute,
  storageRoute,
  sharedLinksRoute,
  devicesRoute,
  trashRoute,
]);

/**
 * Creates the router for one signed-in session.
 * @param history The history; the browser's by default, a memory history in tests.
 * @returns The router.
 */
export function createAppRouter(history?: RouterHistory) {
  return createRouter({
    routeTree,
    ...(history === undefined ? {} : { history }),
  });
}

/** The app's router type. */
export type AppRouter = ReturnType<typeof createAppRouter>;

declare module "@tanstack/react-router" {
  interface Register {
    router: AppRouter;
  }
}
