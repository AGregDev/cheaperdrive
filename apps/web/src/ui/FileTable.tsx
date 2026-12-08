// The folder listing: a semantic table on wider screens, a list of two-line
// rows on phones (CSS only, one DOM).

import {
  File,
  FileText,
  Film,
  Folder,
  Image,
  type LucideIcon,
  Music,
} from "lucide-react";
import type { JSX, ReactNode } from "react";
import { formatDateTime, formatSize } from "../format";
import { Icon } from "./Icon";
import { Link } from "./Link";
import { type Tint, tintClass } from "./tint";
import "./base.css";
import "./FileTable.css";

/** One row: a folder or a file. */
export interface FileTableRow {
  /** Unique within the table; the React key. */
  readonly id: string;
  readonly kind: "folder" | "file";
  /** The full name; long names wrap. */
  readonly name: string;
  /** Where the name links to; a folder's view, for example. No link without it. */
  readonly href?: string;
  /** The size in bytes; ignored for folders, which show "Folder". */
  readonly size?: number;
  /** Last change, Unix time in milliseconds. */
  readonly modifiedAt: number;
  /** A folder's tab tint, shown as a small tab on the row's left edge. */
  readonly tint?: Tint;
  /** An icon instead of the one {@link fileIconFor} picks. */
  readonly icon?: LucideIcon;
}

/** Props of {@link FileTable}. */
export interface FileTableProps<Row extends FileTableRow> {
  /** The table's name for screen readers, for example "Contents of Family photos". */
  caption: string;
  /** The rows, in the order to show them (folders first, usually). */
  rows: readonly Row[];
  /** The content of a row's actions cell, for example a Download link. */
  renderActions?: (row: Row) => ReactNode;
  /** The hidden header of the actions column. Default "Actions". */
  actionsLabel?: string;
  /** For tests: the locale and time zone of sizes and dates. */
  locale?: string;
  timeZone?: string;
}

/** File name extensions by the icon they get. */
const ICONS_BY_EXTENSION: readonly (readonly [
  LucideIcon,
  readonly string[],
])[] = [
  [
    Image,
    [
      "jpg",
      "jpeg",
      "png",
      "gif",
      "webp",
      "heic",
      "heif",
      "avif",
      "bmp",
      "tif",
      "tiff",
      "svg",
    ],
  ],
  [Film, ["mp4", "mov", "m4v", "avi", "mkv", "webm", "3gp"]],
  [Music, ["mp3", "m4a", "aac", "wav", "flac", "ogg", "opus"]],
  [FileText, ["pdf", "txt", "md", "doc", "docx", "odt", "rtf", "pages"]],
];

/**
 * The icon for a row: a folder, or a file by its name's extension.
 * @param kind Folder or file.
 * @param name The name, for example `IMG_4021.jpg`.
 * @returns A lucide icon; `File` when the extension is unknown.
 */
export function fileIconFor(
  kind: FileTableRow["kind"],
  name: string,
): LucideIcon {
  if (kind === "folder") return Folder;
  const dot = name.lastIndexOf(".");
  if (dot < 1) return File;
  const extension = name.slice(dot + 1).toLowerCase();
  for (const [icon, extensions] of ICONS_BY_EXTENSION) {
    if (extensions.includes(extension)) return icon;
  }
  return File;
}

/**
 * A semantic table (caption, column and row headers) with Name, Size,
 * Modified and an actions column. Below 600 px wide each row shows as a
 * list item: icon and name, then size and date on a second line. It only
 * renders the rows it is given.
 */
export function FileTable<Row extends FileTableRow>({
  caption,
  rows,
  renderActions,
  actionsLabel = "Actions",
  locale,
  timeZone,
}: FileTableProps<Row>): JSX.Element {
  return (
    <table className="cd-file-table">
      <caption className="cd-visually-hidden">{caption}</caption>
      <thead className="cd-file-table__head">
        <tr>
          <th scope="col" className="cd-file-table__col-name">
            Name
          </th>
          <th scope="col" className="cd-file-table__col-size">
            Size
          </th>
          <th scope="col" className="cd-file-table__col-date">
            Modified
          </th>
          <th scope="col" className="cd-file-table__col-actions">
            <span className="cd-visually-hidden">{actionsLabel}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} className="cd-file-table__row">
            <th
              scope="row"
              className={
                row.tint === undefined
                  ? "cd-file-table__name"
                  : `cd-file-table__name ${tintClass(row.tint)}`
              }
            >
              {row.tint !== undefined && (
                <span className="cd-file-table__tint" aria-hidden="true" />
              )}
              <Icon
                icon={row.icon ?? fileIconFor(row.kind, row.name)}
                className="cd-file-table__icon"
              />
              {row.href === undefined ? (
                <span className="cd-file-table__text">{row.name}</span>
              ) : (
                <Link
                  variant="quiet"
                  href={row.href}
                  className="cd-file-table__text"
                >
                  {row.name}
                </Link>
              )}
            </th>
            <td className="cd-file-table__size">
              {row.kind === "folder"
                ? "Folder"
                : formatSize(row.size ?? 0, locale)}
            </td>
            <td className="cd-file-table__date">
              <time dateTime={new Date(row.modifiedAt).toISOString()}>
                {formatDateTime(row.modifiedAt, locale, timeZone)}
              </time>
            </td>
            <td className="cd-file-table__actions">{renderActions?.(row)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
