import type { UserRole } from "@cheaperdrive/api";
import { type JSX, type ReactNode, useEffect, useRef } from "react";
import { type MeResult, SIGN_OUT_URL } from "./me";

/** Where the family owner finds the Cloudflare Access setup guide. */
export const ACCESS_GUIDE_URL =
  "https://github.com/AGregDev/cheaperdrive/blob/main/docs/setup/access.md";

/** What the app shows: still loading, or the result of `GET /api/me`. */
export type ViewState = { kind: "loading" } | MeResult;

/** The product name, used in the header and the document title. */
export const APP_NAME = "cheaperdrive";

/** The `<h1>` text for each view. */
export function screenHeading(state: ViewState): string {
  switch (state.kind) {
    case "loading":
      return "Opening cheaperdrive";
    case "signed-in":
      return "Welcome to cheaperdrive";
    case "unauthenticated":
      return "Please sign in";
    case "disabled":
      return "Your account is turned off";
    case "forbidden":
      return "This sign-in cannot open cheaperdrive";
    case "not-configured":
      return "Access is not set up";
    case "error":
      return "Something went wrong";
  }
}

/** The document title for each view: the heading, then the product name. */
export function documentTitle(state: ViewState): string {
  return state.kind === "signed-in" || state.kind === "loading"
    ? APP_NAME
    : `${screenHeading(state)} - ${APP_NAME}`;
}

/** "Owner" or "Member", as shown to people. */
export function roleLabel(role: UserRole): string {
  return role === "owner" ? "Owner" : "Member";
}

/** Reloads the page, which sends the browser through Access sign-in again. */
function reloadPage(): void {
  window.location.reload();
}

interface PanelProps {
  heading: string;
  focusHeading: boolean;
  children: ReactNode;
}

/** The `<h1>` and body of one screen. Moves focus to the heading on request. */
function Panel({ heading, focusHeading, children }: PanelProps): JSX.Element {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusHeading) {
      headingRef.current?.focus();
    }
  }, [focusHeading]);
  return (
    <>
      <h1 ref={headingRef} tabIndex={-1}>
        {heading}
      </h1>
      {children}
    </>
  );
}

/** Props of {@link Screen}. */
export interface ScreenProps {
  /** What to show. */
  state: ViewState;
  /** Loads `/api/me` again; used by the error screen's "Try again" button. */
  onRetry: () => void;
  /** Move keyboard focus to the heading, after a retry replaced the screen. */
  focusHeading: boolean;
}

/** The header and main content for one {@link ViewState}. */
export function Screen({
  state,
  onRetry,
  focusHeading,
}: ScreenProps): JSX.Element {
  const heading = screenHeading(state);
  return (
    <>
      <header className="site-header">
        <p className="site-name">{APP_NAME}</p>
        {state.kind === "signed-in" && (
          <nav aria-label="Account">
            <a href={SIGN_OUT_URL}>Sign out</a>
          </nav>
        )}
      </header>
      <main>
        <Panel heading={heading} focusHeading={focusHeading}>
          <ScreenBody state={state} onRetry={onRetry} />
        </Panel>
      </main>
    </>
  );
}

/** The text and actions under the heading. */
function ScreenBody({
  state,
  onRetry,
}: Pick<ScreenProps, "state" | "onRetry">): JSX.Element {
  switch (state.kind) {
    case "loading":
      return <p role="status">Checking who you are…</p>;
    case "signed-in": {
      const { user, homeFolder } = state.me;
      return (
        <>
          <p>{`Signed in as ${user.displayName} (${user.email})`}</p>
          <dl className="facts">
            <dt>Role</dt>
            <dd>{roleLabel(user.role)}</dd>
            <dt>Home folder</dt>
            <dd>{homeFolder.name}</dd>
          </dl>
          <p>
            Your home folder is ready. Uploading and browsing files come in a
            later version.
          </p>
        </>
      );
    }
    case "unauthenticated":
      return (
        <>
          <p>
            cheaperdrive could not tell who you are. Your sign-in may have
            ended.
          </p>
          <p>
            Reload the page. Cloudflare Access will ask you to sign in again.
          </p>
          <button type="button" onClick={reloadPage}>
            Reload the page
          </button>
        </>
      );
    case "disabled":
      return (
        <>
          <p>
            The family owner has turned off your cheaperdrive account, so you
            cannot open your files right now. Your files have not been deleted.
          </p>
          <p>Ask the family owner to turn your account back on.</p>
        </>
      );
    case "forbidden":
      return (
        <>
          <p>
            You are signed in, but this sign-in is not allowed to use the app.
          </p>
          <p>
            Sign out, then sign in again with your own email address. If that
            does not help, ask the family owner.
          </p>
          <p>
            <a href={SIGN_OUT_URL}>Sign out</a>
          </p>
        </>
      );
    case "not-configured":
      return (
        <>
          <p>
            cheaperdrive uses Cloudflare Access to check who you are. The family
            owner has not finished setting it up, so cheaperdrive cannot open
            yet.
          </p>
          <p>
            If you are the owner, follow the{" "}
            <a href={ACCESS_GUIDE_URL}>Cloudflare Access setup guide</a>. If you
            are not, let the family owner know.
          </p>
        </>
      );
    case "error":
      return (
        <>
          <p>
            cheaperdrive could not load. Your internet connection may have
            dropped, or the service had a problem.
          </p>
          <p>
            Try again in a moment. If it keeps happening, reload the page: you
            may need to sign in again.
          </p>
          <button type="button" onClick={onRetry}>
            Try again
          </button>
        </>
      );
  }
}
