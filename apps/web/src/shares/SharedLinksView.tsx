// The share links that work now: a person's own, and the whole family's for
// the owner, each with a button that turns it off.

import type { ShareLink, ShareList } from "@cheaperdrive/api";
import {
  type InfiniteData,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { type JSX, useEffect, useRef, useState } from "react";
import { useAppServices } from "../context";
import { folderPath } from "../folders/paths";
import { retryListing } from "../folders/queries";
import { formatDateTime } from "../format";
import { focusIsLost, useRouteFocus } from "../routeFocus";
import { SHARED_LINKS_PATH } from "../settings/paths";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { fileIconFor } from "../ui/FileTable";
import { FolderTabs } from "../ui/FolderTabs";
import { Icon } from "../ui/Icon";
import { Sheet } from "../ui/Sheet";
import { SHARES_QUERY_KEY } from "./queries";
import "../folders/FolderView.css";
import "./SharedLinksView.css";

/** The page's heading. */
export const SHARED_LINKS_HEADING = "Shared links";
/** Shown when there are no links. */
export const NO_LINKS_MESSAGE =
  "No links right now. Use the Share button next to a file or folder to make one.";
/** Shown when a link could not be turned off. */
export const TURN_OFF_FAILED_MESSAGE =
  "The link could not be turned off, so it still works. Try again.";

/** `/settings/shared-links`. */
export function SharedLinksView(): JSX.Element {
  const { me } = useAppServices();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useRouteFocus("settings:shared-links", SHARED_LINKS_HEADING, headingRef);
  return (
    <>
      <FolderTabs
        path={[
          {
            id: me.homeFolder.id,
            name: me.homeFolder.name,
            href: folderPath(me.homeFolder.id),
          },
          {
            id: "settings-shared-links",
            name: SHARED_LINKS_HEADING,
            href: SHARED_LINKS_PATH,
          },
        ]}
      />
      <Sheet className="shared-links">
        <div className="folder-view__head">
          <h1 ref={headingRef} tabIndex={-1} className="folder-view__title">
            {SHARED_LINKS_HEADING}
          </h1>
        </div>
        <Links
          onFocusLost={() => {
            headingRef.current?.focus();
          }}
        />
      </Sheet>
    </>
  );
}

/** The list, or why there is none. */
function Links({ onFocusLost }: { onFocusLost: () => void }): JSX.Element {
  const { api, me } = useAppServices();
  const queryClient = useQueryClient();
  const [turningOff, setTurningOff] = useState<ShareLink | null>(null);
  const [message, setMessage] = useState("");
  const shares = useInfiniteQuery<
    ShareList,
    Error,
    InfiniteData<ShareList, string | null>,
    typeof SHARES_QUERY_KEY,
    string | null
  >({
    queryKey: SHARES_QUERY_KEY,
    queryFn: ({ pageParam, signal }) => api.listShares(pageParam, signal),
    initialPageParam: null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    retry: retryListing,
  });
  const turnOff = useMutation({
    mutationFn: async (link: ShareLink) => {
      await api.revokeShare(link.id);
      await queryClient.invalidateQueries({ queryKey: SHARES_QUERY_KEY });
    },
    onSuccess: (_, link) => {
      setTurningOff(null);
      setMessage(`The link to ${link.target.name} is off.`);
    },
  });

  if (shares.data === undefined) {
    return shares.isError ? (
      <div className="shared-links__body">
        <p role="alert">The shared links could not be loaded.</p>
        <div>
          <Button
            isPending={shares.isFetching}
            onPress={() => {
              void shares.refetch();
            }}
          >
            Try again
          </Button>
        </div>
      </div>
    ) : (
      <div className="shared-links__body">
        <p role="status">Loading the shared links…</p>
      </div>
    );
  }
  const links = shares.data.pages.flatMap((page) => page.links);
  return (
    <div className="shared-links__body">
      <p>
        {me.user.role === "owner"
          ? "Links anyone in the family has made. They open without signing in."
          : "Links you have made. They open without signing in."}
      </p>
      <p role="status" className="shared-links__status">
        {message}
      </p>
      {links.length === 0 ? (
        <p>{NO_LINKS_MESSAGE}</p>
      ) : (
        <ul className="shared-links__list">
          {links.map((link) => (
            <li key={link.id} className="shared-links__item">
              <Icon icon={fileIconFor(link.target.kind, link.target.name)} />
              <div className="shared-links__text">
                <p className="shared-links__name">{link.target.name}</p>
                <p className="shared-links__detail">
                  {linkDetail(link, me.user.id)}
                </p>
              </div>
              <Button
                size="small"
                onPress={() => {
                  turnOff.reset();
                  setMessage("");
                  setTurningOff(link);
                }}
              >
                Turn off
                <span className="cd-visually-hidden">
                  {` the link to ${link.target.name}`}
                </span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      {shares.hasNextPage && (
        <div>
          <Button
            isPending={shares.isFetchingNextPage}
            onPress={() => {
              void shares.fetchNextPage();
            }}
          >
            Load more
          </Button>
        </div>
      )}
      <Dialog
        role="alertdialog"
        title="Turn off this link?"
        isDismissable={false}
        isKeyboardDismissable
        isOpen={turningOff !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setTurningOff(null);
        }}
        actions={({ close }) => (
          <>
            <Button onPress={close}>Cancel</Button>
            <Button
              variant="danger"
              isPending={turnOff.isPending}
              onPress={() => {
                if (turningOff !== null) turnOff.mutate(turningOff);
              }}
            >
              Turn off
            </Button>
          </>
        )}
      >
        <p>
          The link to {turningOff?.target.name} stops working for everyone who
          has it. It cannot be turned on again, but you can make a new one.
        </p>
        <AfterClose onFocusLost={onFocusLost} />
        {turnOff.isError && <p role="alert">{TURN_OFF_FAILED_MESSAGE}</p>}
      </Dialog>
    </div>
  );
}

/**
 * In the dialog: calls back once the dialog is gone if focus had nowhere to
 * return to, because the row whose button opened it has left the list.
 */
function AfterClose({ onFocusLost }: { onFocusLost: () => void }): null {
  const callback = useRef(onFocusLost);
  useEffect(() => {
    callback.current = onFocusLost;
  });
  useEffect(
    () => () => {
      // React Aria gives focus back in the next frame; look after that.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (focusIsLost()) callback.current();
        });
      });
    },
    [],
  );
  return null;
}

/**
 * The line under a link's name.
 * @param link The link.
 * @param userId The signed-in user; other people's links name their maker.
 * @returns For example "Works until Jan 1, 2027, 9:30 AM. Not opened yet."
 */
export function linkDetail(link: ShareLink, userId: string): string {
  const maker =
    link.createdBy.id === userId ? "" : `By ${link.createdBy.displayName}. `;
  const end =
    link.expiresAt === null
      ? "Works until turned off."
      : `Works until ${formatDateTime(link.expiresAt)}.`;
  const used =
    link.lastUsedAt === null
      ? "Not opened yet."
      : `Last opened around ${formatDateTime(link.lastUsedAt)}.`;
  return `${maker}${end} ${used}`;
}
