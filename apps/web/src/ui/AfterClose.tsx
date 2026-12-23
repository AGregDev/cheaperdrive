// Looks after keyboard focus when a dialog closes over a row that is gone.

import { useEffect, useRef } from "react";
import { whenFocusIsLost } from "../routeFocus";

/** Props of {@link AfterClose}. */
export interface AfterCloseProps {
  /** Moves focus to somewhere sensible, such as the page's heading. */
  onFocusLost: () => void;
}

/** Calls back once the dialog it is in is gone, if focus is lost then. */
export function AfterClose({ onFocusLost }: AfterCloseProps): null {
  const callback = useRef(onFocusLost);
  useEffect(() => {
    callback.current = onFocusLost;
  });
  useEffect(
    () => () => {
      whenFocusIsLost(() => {
        callback.current();
      });
    },
    [],
  );
  return null;
}
