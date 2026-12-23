// @vitest-environment happy-dom
import { cleanup, render, screen, within } from "@testing-library/react";
import { File, FileText, Film, Folder, Image, Music } from "lucide-react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Link } from "./Link";
import { FileTable, type FileTableRow, fileIconFor } from "./FileTable";

afterEach(() => {
  cleanup();
});

const DEC_5 = Date.UTC(2026, 11, 5, 11, 28);

const rows: FileTableRow[] = [
  {
    id: "f1",
    kind: "folder",
    name: "Grandma’s 80th",
    href: "/folders/f1",
    modifiedAt: DEC_5,
    tint: "rose",
  },
  {
    id: "a1",
    kind: "file",
    name: "IMG_4021.jpg",
    size: 3_200_000,
    modifiedAt: DEC_5,
  },
];

describe("fileIconFor", () => {
  it("picks an icon by kind and extension", () => {
    expect(fileIconFor("folder", "Scans")).toBe(Folder);
    expect(fileIconFor("file", "IMG_4021.JPG")).toBe(Image);
    expect(fileIconFor("file", "Wedding speech.mp4")).toBe(Film);
    expect(fileIconFor("file", "Voice memo.m4a")).toBe(Music);
    expect(fileIconFor("file", "Seating plan.pdf")).toBe(FileText);
    expect(fileIconFor("file", "archive.zip")).toBe(File);
    expect(fileIconFor("file", ".hidden")).toBe(File);
    expect(fileIconFor("file", "README")).toBe(File);
  });
});

describe("FileTable", () => {
  it("is a table named by its caption with column and row headers", () => {
    render(
      <FileTable
        caption="Contents of Family photos"
        rows={rows}
        locale="en-GB"
        timeZone="UTC"
      />,
    );
    const table = screen.getByRole("table", {
      name: "Contents of Family photos",
    });
    const columns = within(table).getAllByRole("columnheader");
    expect(columns.map((c) => c.textContent)).toEqual([
      "Name",
      "Size",
      "Modified",
      "Actions",
    ]);
    columns.forEach((c) => {
      expect(c.getAttribute("scope")).toBe("col");
    });
    const rowHeaders = within(table).getAllByRole("rowheader");
    expect(rowHeaders.map((h) => h.textContent)).toEqual([
      "Grandma’s 80th",
      "IMG_4021.jpg",
    ]);
  });

  it("links a row's name when it has an href, and shows sizes and dates", () => {
    render(
      <FileTable
        caption="Contents"
        rows={rows}
        locale="en-GB"
        timeZone="UTC"
      />,
    );
    expect(
      screen.getByRole("link", { name: "Grandma’s 80th" }).getAttribute("href"),
    ).toBe("/folders/f1");
    expect(screen.queryByRole("link", { name: "IMG_4021.jpg" })).toBeNull();
    const [, folderRow, fileRow] = screen.getAllByRole("row");
    expect(
      within(folderRow ?? document.body).getByText("Folder"),
    ).toBeDefined();
    expect(within(fileRow ?? document.body).getByText("3.2 MB")).toBeDefined();
    const time = fileRow?.querySelector("time");
    expect(time?.getAttribute("datetime")).toBe("2026-12-05T11:28:00.000Z");
    // CSS shows one of the two: the short one on phones.
    expect(
      Array.from(time?.children ?? []).map((part) => part.textContent),
    ).toEqual(["5 Dec 2026, 11:28", "5 Dec 2026"]);
  });

  it("draws a folder's tint tab, hidden from screen readers", () => {
    const { container } = render(<FileTable caption="Contents" rows={rows} />);
    const tabs = container.querySelectorAll(".cd-file-table__tint");
    expect(tabs).toHaveLength(1);
    expect(tabs[0]?.getAttribute("aria-hidden")).toBe("true");
    expect(tabs[0]?.closest("tr")?.classList.contains("cd-tint--rose")).toBe(
      true,
    );
  });

  it("renders each row's actions", () => {
    render(
      <FileTable
        caption="Contents"
        rows={rows}
        actionsLabel="Download"
        renderActions={(row) =>
          row.kind === "file" ? (
            <Link href={`/api/files/${row.id}/raw`}>
              Download<span className="cd-visually-hidden"> {row.name}</span>
            </Link>
          ) : null
        }
      />,
    );
    expect(
      screen.getByRole("columnheader", { name: "Download" }),
    ).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Download IMG_4021.jpg" }),
    ).toBeDefined();
  });

  it("ticks rows, and stops at the caller's limit", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <FileTable
        caption="Contents"
        rows={rows}
        selection={{ ids: new Set(["f1"]), isFull: true, onChange }}
      />,
    );
    const ticked = screen.getByRole("checkbox", {
      name: "Select Grandma’s 80th",
    });
    const other = screen.getByRole("checkbox", { name: "Select IMG_4021.jpg" });
    expect(ticked).toHaveProperty("checked", true);
    expect(other).toHaveProperty("disabled", true);
    await user.click(ticked);
    expect(onChange).toHaveBeenCalledExactlyOnceWith("f1", false);
    expect(
      screen.getAllByRole("rowheader").map((cell) => cell.textContent),
    ).toEqual(["Grandma’s 80th", "IMG_4021.jpg"]);
  });
});
