import { type JSX, useCallback, useEffect, useState } from "react";
import { loadMe } from "./me";
import { documentTitle, Screen, type ViewState } from "./screens";

/** The root component: loads the signed-in user and shows the matching screen. */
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
    document.title = documentTitle(state);
  }, [state]);

  const retry = useCallback(() => {
    setState({ kind: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  return <Screen state={state} onRetry={retry} focusHeading={attempt > 0} />;
}
