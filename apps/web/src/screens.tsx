import type { Me, UserRole } from "@cheaperdrive/api";
import { HardDrive, Link2, LogOut, Monitor, Trash2 } from "lucide-react";
import {
  type JSX,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import type { Selection } from "react-aria-components";
import {
  applyThemeChoice,
  browserStorage,
  readThemeChoice,
  saveThemeChoice,
  ThemeChoice,
} from "./design/theme";
import { type MeResult, SIGN_OUT_URL } from "./me";
import {
  DEVICES_PATH,
  SHARED_LINKS_PATH,
  STORAGE_SETTINGS_PATH,
  TRASH_PATH,
} from "./settings/paths";
import { Button } from "./ui/Button";
import { Icon } from "./ui/Icon";
import { Link } from "./ui/Link";
import {
  Menu,
  MenuItem,
  MenuSection,
  MenuSeparator,
  MenuTrigger,
} from "./ui/Menu";
import { Sheet } from "./ui/Sheet";
import "./shell.css";

/** Where the family owner finds the Cloudflare Access setup guide. */
export const ACCESS_GUIDE_URL =
  "https://github.com/AGregDev/cheaperdrive/blob/main/docs/setup/access.md";

/** What the app shows: still loading, or the result of `GET /api/me`. */
export type ViewState = { kind: "loading" } | MeResult;

/**
 * The states {@link Screen} shows: everything but signed in, where the
 * folder views take over (SignedInApp).
 */
export type ShellState = Exclude<ViewState, { kind: "signed-in" }>;

/** The product name, used in the header and the document title. */
export const APP_NAME = "cheaperdrive";

/** The `<h1>` text for each view. */
export function screenHeading(state: ShellState): string {
  switch (state.kind) {
    case "loading":
      return "Opening cheaperdrive";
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
export function documentTitle(state: ShellState): string {
  return state.kind === "loading"
    ? APP_NAME
    : `${screenHeading(state)} - ${APP_NAME}`;
}

/** "Owner" or "Member", as shown to people. */
export function roleLabel(role: UserRole): string {
  return role === "owner" ? "Owner" : "Member";
}

/** Splits text into user-perceived characters, so "É" or a family emoji stay whole. */
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** The first user-perceived character of `text`, uppercased; "" if empty. */
function firstLetter(text: string): string {
  for (const { segment } of graphemes.segment(text)) {
    return segment.toUpperCase();
  }
  return "";
}

/**
 * The initials on the account button.
 * @param displayName The person's display name.
 * @param email Their email, used when the name is blank.
 * @returns The first letters of the name's first and last words, uppercased
 *   ("Sam Rivera" gives "SR", "Ana María López" gives "AL"); one letter for
 *   a one-word name; the email's first letter, uppercased, when the name is
 *   blank.
 */
export function initials(displayName: string, email: string): string {
  const words = displayName.split(/\s+/u).filter((word) => word !== "");
  const first = words[0];
  const last = words.length > 1 ? words[words.length - 1] : undefined;
  if (first === undefined) return firstLetter(email.trim());
  return firstLetter(first) + (last === undefined ? "" : firstLetter(last));
}

/** Reloads the page, which sends the browser through Access sign-in again. */
function reloadPage(): void {
  window.location.reload();
}

/**
 * Signs out through Cloudflare Access with a full page load. A link would
 * not do inside the signed-in app: its React Aria RouterProvider would
 * route a same-origin `href` on the client.
 */
function signOut(): void {
  window.location.assign(SIGN_OUT_URL);
}

/** Props of {@link ScreenSheet}. */
export interface ScreenSheetProps {
  /** The `<h1>` text. */
  heading: string;
  /** The `<h1>`, for moving focus to it. */
  headingRef: RefObject<HTMLHeadingElement | null>;
  /** The text and actions under the heading. */
  children: ReactNode;
}

/**
 * A screen that stands in for a folder (loading, a sign-in problem, an
 * error, not found): its `<h1>` and body on a sheet in the content column.
 * The heading takes `tabIndex={-1}`, so callers can move focus to it.
 */
export function ScreenSheet({
  heading,
  headingRef,
  children,
}: ScreenSheetProps): JSX.Element {
  return (
    <Sheet className="shell-screen">
      <h1 ref={headingRef} tabIndex={-1} className="shell-screen__title">
        {heading}
      </h1>
      {children}
    </Sheet>
  );
}

/** Props of {@link ScreenActions}. */
export interface ScreenActionsProps {
  /** The buttons. */
  children: ReactNode;
}

/** The row of buttons at the foot of a {@link ScreenSheet}. */
export function ScreenActions({ children }: ScreenActionsProps): JSX.Element {
  return <div className="shell-screen__actions">{children}</div>;
}

interface PanelProps {
  heading: string;
  focusHeading: boolean;
  children: ReactNode;
}

/** One screen's sheet. Moves focus to the heading on request. */
function Panel({ heading, focusHeading, children }: PanelProps): JSX.Element {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusHeading) {
      headingRef.current?.focus();
    }
  }, [focusHeading]);
  return (
    <ScreenSheet heading={heading} headingRef={headingRef}>
      {children}
    </ScreenSheet>
  );
}

/**
 * The one theme choice in a menu selection.
 * @param keys The selection.
 * @returns The choice, or null for anything else.
 */
function choiceFrom(keys: Selection): ThemeChoice | null {
  if (keys === "all") return null;
  const [first] = keys;
  const parsed = ThemeChoice.safeParse(first);
  return parsed.success ? parsed.data : null;
}

/** Props of {@link AccountMenu}. */
interface AccountMenuProps {
  /** The signed-in user. */
  me: Me;
}

/**
 * The round account button with the person's initials, and its menu: who is
 * signed in (name, email, role, as plain text), the theme (System, Light,
 * Dark), the shared links, the trash, the storage settings for the owner, then Sign
 * out. Choosing a theme keeps it in localStorage and shows it on `<html>` at
 * once.
 */
function AccountMenu({ me }: AccountMenuProps): JSX.Element {
  const { displayName, email, role } = me.user;
  const emailId = useId();
  const [choice, setChoice] = useState<ThemeChoice>(() =>
    readThemeChoice(browserStorage()),
  );
  const choose = (next: ThemeChoice): void => {
    setChoice(next);
    saveThemeChoice(browserStorage(), next);
    applyThemeChoice(document.documentElement, next);
  };
  return (
    <MenuTrigger>
      <Button size="small" className="shell-avatar" aria-describedby={emailId}>
        <span aria-hidden="true">{initials(displayName, email)}</span>
        <span className="cd-visually-hidden">{`Account menu for ${displayName}`}</span>
      </Button>
      {/* The email completes the button's name, as its description. */}
      <span id={emailId} className="cd-visually-hidden">
        {email}
      </span>
      {/* MenuTrigger names the menu after the button. */}
      <Menu
        header={
          <>
            <p className="shell-account__name">{displayName}</p>
            <p className="shell-account__email">{email}</p>
            <p className="shell-account__role">{roleLabel(role)}</p>
          </>
        }
      >
        <MenuSection
          title="Theme"
          aria-label="Theme"
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={new Set([choice])}
          onSelectionChange={(keys) => {
            const next = choiceFrom(keys);
            if (next !== null) choose(next);
          }}
        >
          <MenuItem id="system">System</MenuItem>
          <MenuItem id="light">Light</MenuItem>
          <MenuItem id="dark">Dark</MenuItem>
        </MenuSection>
        <MenuSeparator />
        <MenuSection aria-label="Settings">
          <MenuItem id="shared-links" icon={Link2} href={SHARED_LINKS_PATH}>
            Shared links
          </MenuItem>
          <MenuItem id="pcs" icon={Monitor} href={DEVICES_PATH}>
            PCs
          </MenuItem>
          <MenuItem id="trash" icon={Trash2} href={TRASH_PATH}>
            Trash
          </MenuItem>
          {role === "owner" && (
            <MenuItem
              id="storage"
              icon={HardDrive}
              href={STORAGE_SETTINGS_PATH}
            >
              Storage
            </MenuItem>
          )}
        </MenuSection>
        <MenuSeparator />
        <MenuSection aria-label="Session">
          <MenuItem id="sign-out" icon={LogOut} onAction={signOut}>
            Sign out
          </MenuItem>
        </MenuSection>
      </Menu>
    </MenuTrigger>
  );
}

/** Props of {@link SiteHeader}. */
export interface SiteHeaderProps {
  /** The signed-in user; without it the header shows only the product name. */
  me?: Me | undefined;
}

/**
 * The page header: the wordmark, and when signed in the name and role (the
 * setup guides tell owners to check these) beside the account button. The
 * email is in the account menu.
 */
export function SiteHeader({ me }: SiteHeaderProps): JSX.Element {
  return (
    <header className="shell-header">
      <p className="shell-wordmark">{APP_NAME}</p>
      {me !== undefined && (
        <>
          <div className="shell-identity">
            <p className="shell-identity__name">
              <span className="cd-visually-hidden">Signed in as </span>
              {me.user.displayName}
            </p>
            <p className="shell-identity__role">
              <span className="cd-visually-hidden">Role: </span>
              {roleLabel(me.user.role)}
            </p>
          </div>
          <AccountMenu me={me} />
        </>
      )}
    </header>
  );
}

/** Props of {@link Screen}. */
export interface ScreenProps {
  /** What to show. */
  state: ShellState;
  /** Loads `/api/me` again; used by the error screen's "Try again" button. */
  onRetry: () => void;
  /** Move keyboard focus to the heading, after a retry replaced the screen. */
  focusHeading: boolean;
}

/** The header and main content for one {@link ShellState}. */
export function Screen({
  state,
  onRetry,
  focusHeading,
}: ScreenProps): JSX.Element {
  const heading = screenHeading(state);
  return (
    <>
      <SiteHeader />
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
          <ScreenActions>
            <Button variant="primary" onPress={reloadPage}>
              Reload the page
            </Button>
          </ScreenActions>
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
            {/* No RouterProvider outside the signed-in app: a full page load. */}
            <Link href={SIGN_OUT_URL}>
              <Icon icon={LogOut} />
              Sign out
            </Link>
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
            <Link variant="inline" href={ACCESS_GUIDE_URL}>
              Cloudflare Access setup guide
            </Link>
            . If you are not, let the family owner know.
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
          <ScreenActions>
            <Button variant="primary" onPress={onRetry}>
              Try again
            </Button>
          </ScreenActions>
        </>
      );
  }
}
