import { type JSX, useCallback, useEffect, useState } from "react";
import { loadMe } from "./me";
import { documentTitle, Screen, type ViewState } from "./screens";
import { SignedInApp } from "./SignedInApp";

/**
 * The root component: loads the signed-in user, then shows the folder views
 * or the screen that explains why it cannot.
 */
export function App(): JSX.Element {
  const [state, setState] = useState<ViewState>({ kind: "loading" });
  // Counts "Try again" clicks. Each change reloads, and any value above 0
  // moves focus to the new screen's heading.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void loadMe(fetch, controller.signal).then((result) => {
      if (!controller.signal.aborted) {
        setState(result);
      }
    });
    return () => {
      controller.abort();
    };
  }, [attempt]);

  useEffect(() => {
    // Signed in, the folder views set the title.
    if (state.kind !== "signed-in") {
      document.title = documentTitle(state);
    }
  }, [state]);

  const retry = useCallback(() => {
    setState({ kind: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  if (state.kind === "signed-in") {
    return <SignedInApp me={state.me} focusHeading={attempt > 0} />;
  }
  return <Screen state={state} onRetry={retry} focusHeading={attempt > 0} />;
}
