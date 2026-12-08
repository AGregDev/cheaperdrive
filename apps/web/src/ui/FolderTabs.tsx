// The breadcrumbs as file tabs standing on the top edge of the folder's sheet.

import { Ellipsis } from "lucide-react";
import type { JSX } from "react";
import {
  Breadcrumb,
  Breadcrumbs,
  Button as RACButton,
  Link as RACLink,
} from "react-aria-components";
import { Icon } from "./Icon";
import { Menu, MenuItem, MenuTrigger } from "./Menu";
import { type Tint, tintClass, tintFor } from "./tint";
import "./FolderTabs.css";

export { tintFor } from "./tint";

/** One folder on the path. */
export interface FolderCrumb {
  /** The folder's ID; its tint comes from it. */
  readonly id: string;
  /** The folder's name, shown in full or truncated in the tab. */
  readonly name: string;
  /** Where the tab goes, for example `/folders/<id>`. */
  readonly href: string;
  /** A tint to use instead of {@link tintFor}(id). */
  readonly tint?: Tint;
}

/** One tab: a folder, or the "More folders" tab holding the middle ones. */
export type FolderTabItem<T extends FolderCrumb = FolderCrumb> =
  | { readonly kind: "folder"; readonly crumb: T }
  | { readonly kind: "more"; readonly hidden: readonly T[] };

/** Paths up to this many folders show every tab. */
export const MAX_TABS_UNCOLLAPSED = 3;

/** The accessible name of the tab that collapses the middle folders. */
export const MORE_FOLDERS_LABEL = "More folders";

/**
 * Which tabs to show. A path of more than {@link MAX_TABS_UNCOLLAPSED}
 * folders shows the first, one "More folders" tab for the middle ones, and
 * the last two.
 * @param path The folders from the top (Home) to the current one.
 * @returns The tabs in order.
 */
export function collapsePath<T extends FolderCrumb>(
  path: readonly T[],
): FolderTabItem<T>[] {
  const asFolder = (crumb: T): FolderTabItem<T> => ({ kind: "folder", crumb });
  const [first, ...rest] = path;
  if (first === undefined || path.length <= MAX_TABS_UNCOLLAPSED) {
    return path.map(asFolder);
  }
  return [
    asFolder(first),
    { kind: "more", hidden: rest.slice(0, -2) },
    ...rest.slice(-2).map(asFolder),
  ];
}

/** Props of {@link FolderTabs}. */
export interface FolderTabsProps {
  /** The folders from the top (Home) to the current one, at least one. */
  path: readonly FolderCrumb[];
  /** The navigation landmark's name. Default "Breadcrumbs". */
  "aria-label"?: string;
}

/**
 * React Aria breadcrumbs drawn as file tabs. Ancestors are tabs behind the
 * sheet; the current folder's tab is joined to the sheet below it, carries
 * its tint as a cap and has `aria-current="page"`. Put it directly above a
 * {@link Sheet}. Long names are cut short in the tab only: the link's text,
 * and so its accessible name, is the full name.
 */
export function FolderTabs({
  path,
  "aria-label": label = "Breadcrumbs",
}: FolderTabsProps): JSX.Element {
  const items = collapsePath(path);
  return (
    <nav aria-label={label} className="cd-folder-tabs">
      <Breadcrumbs className="cd-folder-tabs__list">
        {items.map((item, index) => {
          if (item.kind === "more") {
            return (
              <Breadcrumb
                key="more"
                id="cd-more-folders"
                className="cd-folder-tabs__item"
              >
                <MenuTrigger>
                  <RACButton
                    className="cd-folder-tab cd-folder-tab--back cd-folder-tab--more"
                    aria-label={MORE_FOLDERS_LABEL}
                  >
                    <Icon icon={Ellipsis} />
                  </RACButton>
                  <Menu
                    placement="bottom start"
                    aria-label={MORE_FOLDERS_LABEL}
                  >
                    {item.hidden.map((crumb) => (
                      <MenuItem key={crumb.id} id={crumb.id} href={crumb.href}>
                        {crumb.name}
                      </MenuItem>
                    ))}
                  </Menu>
                </MenuTrigger>
              </Breadcrumb>
            );
          }
          const { crumb } = item;
          const isCurrent = index === items.length - 1;
          const tint = tintClass(crumb.tint ?? tintFor(crumb.id));
          return (
            <Breadcrumb
              key={crumb.id}
              id={crumb.id}
              className={`cd-folder-tabs__item ${tint}${isCurrent ? " cd-folder-tabs__item--current" : ""}`}
            >
              <RACLink
                {...(isCurrent ? {} : { href: crumb.href })}
                className={`cd-folder-tab ${isCurrent ? "cd-folder-tab--current" : "cd-folder-tab--back"}`}
              >
                <span className="cd-folder-tab__name" title={crumb.name}>
                  {crumb.name}
                </span>
              </RACLink>
            </Breadcrumb>
          );
        })}
      </Breadcrumbs>
    </nav>
  );
}
