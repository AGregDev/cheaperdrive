// What a view shows when there is nothing in it yet.

import type { JSX, ReactNode } from "react";
import "./EmptyState.css";

/** Props of {@link EmptyState}. */
export interface EmptyStateProps {
  /** The heading, for example "This folder is empty". */
  heading: string;
  /** The heading level. Default 2. */
  headingLevel?: 2 | 3;
  /** One sentence: what to do next. */
  children: ReactNode;
  /** An optional action, usually one button. */
  action?: ReactNode;
  /** A decorative line figure above the heading; hidden from screen readers. */
  figure?: ReactNode;
}

/** A heading, one sentence, an optional action and an optional figure. */
export function EmptyState({
  heading,
  headingLevel = 2,
  children,
  action,
  figure,
}: EmptyStateProps): JSX.Element {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <div className="cd-empty">
      {figure !== undefined && (
        <div className="cd-empty__figure" aria-hidden="true">
          {figure}
        </div>
      )}
      <Heading className="cd-empty__heading">{heading}</Heading>
      <p className="cd-empty__text">{children}</p>
      {action !== undefined && <div className="cd-empty__action">{action}</div>}
    </div>
  );
}
