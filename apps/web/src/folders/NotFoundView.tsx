// "Folder not found": unknown paths and folders the API answers 404 for.

import { type JSX, type RefObject, useRef } from "react";
import { Link } from "react-aria-components";
import { useAppServices } from "../context";
import { useRouteFocus } from "../routeFocus";
import { folderPath } from "./paths";

/** The heading of the not-found view. */
export const NOT_FOUND_HEADING = "Folder not found";

/** Props of {@link NotFoundView}. */
export interface NotFoundViewProps {
  /** The `<h1>`, which the caller focuses after navigation. */
  headingRef: RefObject<HTMLHeadingElement | null>;
}

/** Says the folder does not exist or is not visible, with a way home. */
export function NotFoundView({ headingRef }: NotFoundViewProps): JSX.Element {
  const { me } = useAppServices();
  return (
    <>
      <h1 ref={headingRef} tabIndex={-1}>
        {NOT_FOUND_HEADING}
      </h1>
      <p>This folder does not exist, or you cannot open it.</p>
      <p>
        <Link href={folderPath(me.homeFolder.id)}>Go to your home folder</Link>
      </p>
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
