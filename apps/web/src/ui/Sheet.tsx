// The folder's paper sheet, and the Uploads pocket at its foot.

import {
  type ComponentPropsWithoutRef,
  type JSX,
  type ReactNode,
  useId,
  useState,
} from "react";
import { useBottomClearance } from "./clearance";
import "./Sheet.css";

/** Props of {@link Sheet}. */
export interface SheetProps extends ComponentPropsWithoutRef<"div"> {
  /** The sheet's content. */
  children: ReactNode;
}

/**
 * The content sheet: the lighter paper the folder tabs stand on. Put
 * {@link FolderTabs} directly before it.
 */
export function Sheet({
  children,
  className,
  ...rest
}: SheetProps): JSX.Element {
  const classes = ["cd-sheet", className]
    .filter((name) => name !== undefined && name !== "")
    .join(" ");
  return (
    <div {...rest} className={classes}>
      {children}
    </div>
  );
}

/** Props of {@link Pocket}. */
export interface PocketProps {
  /** The heading, for example "Uploads". */
  title: string;
  /** Actions beside the heading, for example "Clear finished". */
  actions?: ReactNode;
  /** The pocket's content. */
  children: ReactNode;
}

/**
 * The pocket at the sheet's foot (the Uploads panel). On phones it is a
 * bottom sheet with a moulded handle, sticky to the bottom of the screen;
 * the page then keeps a focused element above it.
 */
export function Pocket({ title, actions, children }: PocketProps): JSX.Element {
  const headingId = useId();
  const [element, setElement] = useState<HTMLElement | null>(null);
  useBottomClearance("pocket", element);
  return (
    <section ref={setElement} className="cd-pocket" aria-labelledby={headingId}>
      <span className="cd-pocket__handle" aria-hidden="true" />
      <div className="cd-pocket__head">
        <h2 id={headingId} className="cd-pocket__title">
          {title}
        </h2>
        {actions !== undefined && (
          <div className="cd-pocket__actions">{actions}</div>
        )}
      </div>
      <div className="cd-pocket__body">{children}</div>
    </section>
  );
}
