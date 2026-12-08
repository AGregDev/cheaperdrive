import { Component, type JSX, type ReactNode } from "react";
import { documentTitle, Screen, type ShellState } from "./screens";

/** What the boundary shows when the signed-in app fails to load. */
const FAILED_LOAD: ShellState = { kind: "error", reason: "network" };

/**
 * Reloads the whole page. A failed chunk load usually means a new deploy
 * replaced the hashed files this page points at, so only a fresh `index.html`
 * helps; re-rendering would reuse the same rejected import.
 */
function reloadPage(): void {
  window.location.reload();
}

/** Props of {@link AppErrorBoundary}. */
export interface AppErrorBoundaryProps {
  /** What to protect, for example the lazy signed-in app inside Suspense. */
  children: ReactNode;
}

/** State of {@link AppErrorBoundary}. */
interface AppErrorBoundaryState {
  /** True once a child threw while rendering or loading. */
  failed: boolean;
}

/**
 * Catches a failure while the signed-in app loads (a lazy chunk that 404s
 * after a deploy, or a flaky network) and shows the generic error screen
 * instead of a blank page. Its "Try again" reloads the page. React 19 still
 * needs a class component for error boundaries.
 */
export class AppErrorBoundary extends Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  override state: AppErrorBoundaryState = { failed: false };

  /** Switches to the error screen. */
  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { failed: true };
  }

  /** Sets the document title; React already logs the error itself. */
  override componentDidCatch(): void {
    document.title = documentTitle(FAILED_LOAD);
  }

  override render(): JSX.Element | ReactNode {
    if (this.state.failed) {
      return <Screen state={FAILED_LOAD} onRetry={reloadPage} focusHeading />;
    }
    return this.props.children;
  }
}
