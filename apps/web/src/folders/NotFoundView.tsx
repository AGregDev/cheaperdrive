// "Folder not found": unknown paths and folders the API answers 404 for. It
// is drawn as a folder: tabs (the home folder, then "Not found") standing on
// a sheet that holds the heading, the sentence and the way home.

import { House } from "lucide-react";
import { type JSX, type RefObject, useRef } from "react";
import { useAppServices } from "../context";
import { useRouteFocus } from "../routeFocus";
import { FolderTabs } from "../ui/FolderTabs";
import { Icon } from "../ui/Icon";
import { Link } from "../ui/Link";
import { Sheet } from "../ui/Sheet";
import { folderPath } from "./paths";
import "./FolderView.css";
import "./NotFoundView.css";

/** The heading of the not-found view. */
export const NOT_FOUND_HEADING = "Folder not found";

/** The name of the not-found view's current tab. */
export const NOT_FOUND_TAB = "Not found";

/** Props of {@link NotFoundView}. */
export interface NotFoundViewProps {
  /** The `<h1>`, which the caller focuses after navigation. */
  headingRef: RefObject<HTMLHeadingElement | null>;
}

/** Says the folder does not exist or is not visible, with a way home. */
export function NotFoundView({ headingRef }: NotFoundViewProps): JSX.Element {
  const { me } = useAppServices();
  const homePath = folderPath(me.homeFolder.id);
  return (
    <>
      <FolderTabs
        path={[
          { id: me.homeFolder.id, name: me.homeFolder.name, href: homePath },
          // The current tab is not a link: its href is never used.
          { id: "not-found", name: NOT_FOUND_TAB, href: "" },
        ]}
      />
      <Sheet className="not-found-view">
        <div className="folder-view__head">
          <h1 ref={headingRef} tabIndex={-1} className="folder-view__title">
            {NOT_FOUND_HEADING}
          </h1>
        </div>
        <p className="folder-view__hint">
          This folder does not exist, or you cannot open it.
        </p>
        <p className="not-found-view__actions">
          <Link href={homePath}>
            <Icon icon={House} />
            Go to your home folder
          </Link>
        </p>
      </Sheet>
    </>
  );
}

/** Props of {@link NotFoundPage}. */
export interface NotFoundPageProps {
  /** Identifies the page for focus handling: the path. */
  pageKey: string;
}

/** The page for unknown paths: {@link NotFoundView} with focus and title. */
export function NotFoundPage({ pageKey }: NotFoundPageProps): JSX.Element {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useRouteFocus(`not-found:${pageKey}`, NOT_FOUND_HEADING, headingRef);
  return <NotFoundView headingRef={headingRef} />;
}
