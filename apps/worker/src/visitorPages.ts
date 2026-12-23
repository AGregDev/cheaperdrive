/**
 * The HTML of the share pages, built in the Worker without any script.
 * `html` escapes every value put into it, names above all.
 */
import {
  formatSize,
  type Breadcrumb,
  type FileEntry,
  type FolderEntry,
} from "@cheaperdrive/api";
import { html } from "hono/html";

/** The app is in English; a fixed locale keeps the pages the same everywhere. */
const LOCALE = "en-GB";

const day = new Intl.DateTimeFormat(LOCALE, {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

type Html = ReturnType<typeof html>;

const icon = (paths: Html): Html =>
  html`<svg
    class="icon"
    viewBox="0 0 24 24"
    width="20"
    height="20"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    ${paths}
  </svg>`;

// Lucide's folder, file and download icons (ISC), as in the app.
const folderIcon = icon(
  html`<path
    d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"
  />`,
);
const fileIcon = icon(
  html`<path
      d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"
    />
    <path d="M14 2v5a1 1 0 0 0 1 1h5" />`,
);
const downloadIcon = icon(
  html`<path d="M12 15V3" />
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <path d="m7 10 5 5 5-5" />`,
);

function page(title: string, main: Html): Html {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex, nofollow" />
        <title>${title}</title>
        <link rel="stylesheet" href="/s/assets/share.css" />
      </head>
      <body>
        <header>cheaperdrive</header>
        <main>${main}</main>
      </body>
    </html>`;
}

function expiry(expiresAt: number | null): Html {
  return expiresAt === null
    ? html``
    : html`<p class="note">
        This link works until
        <time datetime="${new Date(expiresAt).toISOString()}"
          >${day.format(expiresAt)}</time
        >.
      </p>`;
}

/** The page of a link to one file. */
export function filePage(props: {
  linkId: string;
  expiresAt: number | null;
  file: FileEntry;
}): Html {
  const { file, linkId } = props;
  return page(
    `${file.name} · cheaperdrive`,
    html`<div class="sheet">
      <h1>${file.name}</h1>
      <p>Shared with you, ${formatSize(file.size, LOCALE)}</p>
      <a class="button" href="/s/v/${linkId}/files/${file.id}"
        >${downloadIcon}Download</a
      >
      ${expiry(props.expiresAt)}
    </div>`,
  );
}

/** One page of a shared folder, or of a folder inside it. */
export function folderPage(props: {
  linkId: string;
  expiresAt: number | null;
  folder: { id: string; name: string };
  /** From the shared folder down to this one. */
  breadcrumbs: readonly Breadcrumb[];
  folders: readonly FolderEntry[];
  files: readonly FileEntry[];
  nextCursor: string | null;
  firstPage: boolean;
}): Html {
  const { breadcrumbs, files, folder, folders, linkId, nextCursor } = props;
  const base = `/s/v/${linkId}`;
  const empty = props.firstPage && folders.length + files.length === 0;
  return page(
    `${folder.name} · cheaperdrive`,
    html`${
        breadcrumbs.length > 1
          ? html`<nav aria-label="Folder path">
              <ol>
                ${breadcrumbs.map((crumb) =>
                  crumb.id === folder.id
                    ? html`<li>
                        <span aria-current="page">${crumb.name}</span>
                      </li>`
                    : html`<li>
                        <a href="${base}/folders/${crumb.id}">${crumb.name}</a>
                      </li>`,
                )}
              </ol>
            </nav>`
          : ""
      }
      <div class="sheet">
        <h1>${folder.name}</h1>
        <p>Shared with you</p>
        ${
          empty
            ? html`<p class="empty">This folder is empty.</p>`
            : html`<table>
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col" class="date">Added</th>
                    <th scope="col" class="size">Size</th>
                    <th scope="col"><span class="hidden">Download</span></th>
                  </tr>
                </thead>
                <tbody>
                  ${folders.map(
                    (entry) =>
                      html`<tr>
                        <th scope="row">
                          <span class="name"
                            >${folderIcon}<a href="${base}/folders/${entry.id}"
                              >${entry.name}</a
                            ></span
                          >
                        </th>
                        <td class="date">${day.format(entry.createdAt)}</td>
                        <td class="size"></td>
                        <td></td>
                      </tr>`,
                  )}
                  ${files.map(
                    (entry) =>
                      html`<tr>
                        <th scope="row">
                          <span class="name"
                            >${fileIcon}<span>${entry.name}</span></span
                          >
                        </th>
                        <td class="date">${day.format(entry.createdAt)}</td>
                        <td class="size">${formatSize(entry.size, LOCALE)}</td>
                        <td>
                          <a
                            class="download"
                            href="${base}/files/${entry.id}"
                            aria-label="Download ${entry.name}"
                            >${downloadIcon}<span>Download</span></a
                          >
                        </td>
                      </tr>`,
                  )}
                </tbody>
              </table>`
        }
        ${
          nextCursor === null
            ? ""
            : html`<a
                class="button plain"
                href="${base}/folders/${folder.id}?cursor=${nextCursor}"
                >Next page</a
              >`
        }
        ${expiry(props.expiresAt)}
      </div>`,
  );
}

/** For a link that is wrong, expired or off, and for a lost cookie: it never says which. */
export function deadLinkPage(): Html {
  return page(
    "This link does not work · cheaperdrive",
    html`<div class="sheet">
      <h1>This link does not work</h1>
      <p>
        It may have expired, or the person who shared it turned it off. Ask them
        for a new one.
      </p>
      <p>
        If you were looking around in a shared folder, open the link you were
        sent again.
      </p>
    </div>`,
  );
}

/** For an unexpected failure, or a bucket that cannot be reached. */
export function errorPage(): Html {
  return page(
    "Something went wrong · cheaperdrive",
    html`<div class="sheet">
      <h1>Something went wrong</h1>
      <p>The files cannot be reached right now. Try again in a few minutes.</p>
    </div>`,
  );
}
