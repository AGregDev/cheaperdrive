// The component gallery: every ui component in its variants and states, with
// cheaperdrive content. Dev only (see gallery.html); nothing imports it.

// First: no zod schema may be built before this sets `jitless`.
import "../zodConfig";
import "@fontsource-variable/schibsted-grotesk/wght.css";
import "../design/tokens.css";
import "./gallery.css";
import {
  Download,
  Folder,
  FolderPlus,
  Image,
  LogOut,
  Pencil,
  Trash,
  Upload,
  X,
} from "lucide-react";
import { type JSX, type ReactNode, StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Selection } from "react-aria-components";
import {
  applyThemeChoice,
  browserStorage,
  readThemeChoice,
  saveThemeChoice,
  ThemeChoice,
} from "../design/theme";
import { Button } from "./Button";
import { Checkbox } from "./Checkbox";
import { Radio, RadioGroup } from "./RadioGroup";
import { Dialog, DialogActions, DialogTrigger } from "./Dialog";
import { DropZone } from "./DropZone";
import { EmptyState } from "./EmptyState";
import { FileTable, type FileTableRow } from "./FileTable";
import { type FolderCrumb, FolderTabs, tintFor } from "./FolderTabs";
import { Icon } from "./Icon";
import { Link } from "./Link";
import {
  Menu,
  MenuItem,
  MenuList,
  MenuSection,
  MenuSeparator,
  MenuTrigger,
} from "./Menu";
import { ProgressBar } from "./ProgressBar";
import { Pocket, Sheet } from "./Sheet";
import { TextField } from "./TextField";
import { showToast, ToastRegion } from "./Toast";
import { UploadButton } from "./UploadButton";

const HOME: FolderCrumb = { id: "home", name: "Home", href: "#home" };
const FAMILY: FolderCrumb = {
  id: "family-photos",
  name: "Family photos",
  href: "#family-photos",
};
const PARTY: FolderCrumb = {
  id: "grandmas-80th",
  name: "Grandma’s 80th",
  href: "#grandmas-80th",
};

const DEC_5 = Date.UTC(2026, 11, 5, 11, 28);
const DAY = 24 * 60 * 60 * 1000;

/** The Family photos folder: folders first, then files. */
const ROWS: readonly FileTableRow[] = [
  {
    id: PARTY.id,
    kind: "folder",
    name: PARTY.name,
    href: PARTY.href,
    modifiedAt: DEC_5 - 2 * DAY,
    tint: tintFor(PARTY.id),
  },
  {
    id: "beach-week-2026",
    kind: "folder",
    name: "Beach week 2026",
    href: "#beach-week-2026",
    modifiedAt: DEC_5 - 109 * DAY,
    tint: tintFor("beach-week-2026"),
  },
  {
    id: "scans",
    kind: "folder",
    name: "Scans",
    href: "#scans",
    modifiedAt: DEC_5 - 156 * DAY,
    tint: tintFor("scans"),
  },
  {
    id: "wedding-speech",
    kind: "file",
    name: "Wedding speech.mp4",
    size: 1_400_000_000,
    modifiedAt: DEC_5 + 2 * 60 * 1000,
  },
  {
    id: "img-4021",
    kind: "file",
    name: "IMG_4021.jpg",
    size: 3_200_000,
    modifiedAt: DEC_5,
  },
  {
    id: "img-4022",
    kind: "file",
    name: "IMG_4022.jpg",
    size: 2_900_000,
    modifiedAt: DEC_5,
  },
  {
    id: "slideshow",
    kind: "file",
    name: "Family reunion slideshow, final version (Dad’s edit with the extra photos) 2026-12-04.mov",
    size: 812_000_000,
    modifiedAt: DEC_5 - 1 * DAY,
  },
  {
    id: "seating-plan",
    kind: "file",
    name: "Seating plan.pdf",
    size: 412_000,
    modifiedAt: DEC_5 - 4 * DAY,
  },
  {
    id: "menu-ideas",
    kind: "file",
    name: "Menu ideas.txt",
    size: 2_000,
    modifiedAt: DEC_5 - 6 * DAY,
  },
];

/** Variant names as shown, in sentence case. */
const VARIANT_NAMES = {
  primary: "Primary",
  secondary: "Secondary",
  quiet: "Quiet",
  danger: "Danger",
} as const;

/** The download link of a file row. */
function DownloadLink({ row }: { row: FileTableRow }): JSX.Element | null {
  if (row.kind === "folder") return null;
  return (
    <Link href={`#download-${row.id}`} className="g-download">
      <Icon icon={Download} />
      <span className="g-download__text">Download</span>
      <span className="cd-visually-hidden"> {row.name}</span>
    </Link>
  );
}

/** A section of the gallery. */
function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <section className="g-section" aria-labelledby={id}>
      <h2 id={id} className="g-section__title">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** One specimen with a caption naming its state. */
function Specimen({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <div className="g-specimen">
      <div className="g-specimen__body">{children}</div>
      <p className="g-specimen__label">{label}</p>
    </div>
  );
}

/**
 * The one theme choice from a menu selection.
 * @param keys The selection.
 * @returns The choice, or null for anything else.
 */
function choiceFrom(keys: Selection): ThemeChoice | null {
  if (keys === "all") return null;
  const [first] = keys;
  const parsed = ThemeChoice.safeParse(first);
  return parsed.success ? parsed.data : null;
}

/** The theme section of a menu: System, Light, Dark. */
function ThemeSection({
  choice,
  onChoose,
}: {
  choice: ThemeChoice;
  onChoose: (choice: ThemeChoice) => void;
}): JSX.Element {
  return (
    <MenuSection
      title="Theme"
      aria-label="Theme"
      selectionMode="single"
      disallowEmptySelection
      selectedKeys={new Set([choice])}
      onSelectionChange={(keys) => {
        const next = choiceFrom(keys);
        if (next !== null) onChoose(next);
      }}
    >
      <MenuItem id="system">System</MenuItem>
      <MenuItem id="light">Light</MenuItem>
      <MenuItem id="dark">Dark</MenuItem>
    </MenuSection>
  );
}

/** The account menu with the theme choice, as the app will have it. */
function AccountMenu({
  choice,
  onChoose,
}: {
  choice: ThemeChoice;
  onChoose: (choice: ThemeChoice) => void;
}): JSX.Element {
  return (
    <MenuTrigger>
      <Button className="g-avatar">
        <span aria-hidden="true">SR</span>
        <span className="cd-visually-hidden">Account menu for Sam Rivera</span>
      </Button>
      <Menu aria-label="Account">
        <ThemeSection choice={choice} onChoose={onChoose} />
        <MenuSeparator />
        <MenuSection aria-label="Session">
          <MenuItem id="sign-out" icon={LogOut} href="#sign-out">
            Sign out
          </MenuItem>
        </MenuSection>
      </Menu>
    </MenuTrigger>
  );
}

/** The New folder dialog, with its field and actions. */
function NewFolderDialog(): JSX.Element {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | undefined>(undefined);
  return (
    <DialogTrigger>
      <Button icon={FolderPlus}>New folder</Button>
      <Dialog title="New folder">
        {({ close }) => (
          <form
            className="g-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim() === "") {
                setError("Enter a name for the folder.");
                return;
              }
              close();
              showToast(`Folder “${name}” created.`);
            }}
          >
            <TextField
              label="Folder name"
              value={name}
              onChange={(value) => {
                setName(value);
                setError(undefined);
              }}
              {...(error === undefined ? {} : { errorMessage: error })}
            />
            <DialogActions>
              <Button onPress={close}>Cancel</Button>
              <Button type="submit" variant="primary">
                Create
              </Button>
            </DialogActions>
          </form>
        )}
      </Dialog>
    </DialogTrigger>
  );
}

/** A destructive confirmation as an alertdialog that must be answered. */
function DeleteDialog(): JSX.Element {
  return (
    <DialogTrigger>
      <Button variant="danger" icon={Trash}>
        Delete Scans
      </Button>
      <Dialog
        title="Delete the Scans folder?"
        role="alertdialog"
        isDismissable={false}
        actions={({ close }) => (
          <>
            <Button onPress={close}>Keep it</Button>
            <Button
              variant="danger"
              onPress={() => {
                close();
                showToast("Scans moved to the bin.");
              }}
            >
              Delete
            </Button>
          </>
        )}
      >
        <p>The folder and the 12 files in it move to the bin for 30 days.</p>
      </Dialog>
    </DialogTrigger>
  );
}

/** One upload row in the Uploads pocket. */
function UploadRow({
  name,
  status,
  children,
  action,
}: {
  name: string;
  status: string;
  children?: ReactNode;
  action?: ReactNode;
}): JSX.Element {
  return (
    <li className="g-upload">
      <span className="g-upload__name">
        <Icon icon={Image} />
        <span>{name}</span>
      </span>
      {action !== undefined && (
        <span className="g-upload__action">{action}</span>
      )}
      <div className="g-upload__state">
        <p className="g-upload__status">{status}</p>
        {children}
      </div>
    </li>
  );
}

/** The whole gallery. */
function Gallery(): JSX.Element {
  const [choice, setChoice] = useState<ThemeChoice>(() =>
    readThemeChoice(browserStorage()),
  );
  const choose = (next: ThemeChoice): void => {
    setChoice(next);
    saveThemeChoice(browserStorage(), next);
    applyThemeChoice(document.documentElement, next);
  };
  const [agree, setAgree] = useState(true);

  return (
    <>
      <header className="g-header">
        <p className="g-wordmark">cheaperdrive</p>
        <div className="g-header__end">
          <MenuTrigger>
            <Button size="small">Theme</Button>
            <Menu aria-label="Theme">
              <ThemeSection choice={choice} onChoose={choose} />
            </Menu>
          </MenuTrigger>
          <AccountMenu choice={choice} onChoose={choose} />
        </div>
      </header>
      <main className="g-main">
        <h1 className="g-title">Components</h1>
        <p className="g-lede">
          Every component of the signed-in app in its variants and states.
          Hover, pressed and focus are shown with a preview attribute; try the
          real ones with the pointer and the keyboard.
        </p>

        <Section id="folder-view" title="Folder view">
          <FolderTabs path={[HOME, FAMILY]} />
          <Sheet className="g-folder">
            <div className="g-folder__head">
              <h3 className="g-folder__title">Family photos</h3>
              <div className="g-toolbar">
                <UploadButton
                  onSelect={(files) => {
                    showToast(
                      files.length === 1
                        ? `Uploading ${files[0]?.name ?? "1 file"}.`
                        : `Uploading ${String(files.length)} files.`,
                    );
                  }}
                />
                <NewFolderDialog />
              </div>
            </div>
            <p className="g-folder__hint">
              Drop files here to upload them to Family photos.
            </p>
            <DropZone
              label="Drop or paste files to upload them to Family photos"
              dropHint="Drop to upload to Family photos"
            >
              <FileTable
                caption="Contents of Family photos"
                rows={ROWS}
                actionsLabel="Download"
                renderActions={(row) => <DownloadLink row={row} />}
                locale="en-GB"
                timeZone="UTC"
              />
            </DropZone>
            <Pocket
              title="Uploads"
              actions={<Button size="small">Clear finished</Button>}
            >
              <ul className="g-uploads">
                <UploadRow
                  name="IMG_4107.jpg"
                  status="Uploading"
                  action={
                    <Button variant="danger" size="small">
                      Cancel
                      <span className="cd-visually-hidden"> IMG_4107.jpg</span>
                    </Button>
                  }
                >
                  <ProgressBar
                    label="IMG_4107.jpg"
                    hideLabel
                    value={12.4}
                    maxValue={20}
                    valueLabel="12.4 MB of 20 MB"
                  />
                </UploadRow>
                <UploadRow
                  name="IMG_4108.jpg"
                  status="Finishing"
                  action={
                    <Button variant="danger" size="small">
                      Cancel
                      <span className="cd-visually-hidden"> IMG_4108.jpg</span>
                    </Button>
                  }
                >
                  <ProgressBar label="IMG_4108.jpg" hideLabel isIndeterminate />
                </UploadRow>
                <UploadRow
                  name="Speech notes.pdf"
                  status="Done. Saved as Speech notes (2).pdf"
                />
                <UploadRow
                  name="Video 0412.mov"
                  status="Failed: the connection dropped."
                  action={
                    <Button size="small">
                      Retry
                      <span className="cd-visually-hidden">
                        {" "}
                        Video 0412.mov
                      </span>
                    </Button>
                  }
                />
              </ul>
            </Pocket>
          </Sheet>
        </Section>

        <Section id="tabs" title="Folder tabs">
          <p className="g-note">
            Three levels show every tab. Deeper paths keep the first and the
            last two, with the middle folders in a More folders menu. Long names
            are cut short in the tab only.
          </p>
          <div className="g-stack">
            <div>
              <FolderTabs path={[HOME]} aria-label="Breadcrumbs, one level" />
              <Sheet className="g-tab-sheet">
                <p>Home</p>
              </Sheet>
            </div>
            <div>
              <FolderTabs
                path={[HOME, FAMILY, PARTY]}
                aria-label="Breadcrumbs, three levels"
              />
              <Sheet className="g-tab-sheet">
                <p>Grandma’s 80th</p>
              </Sheet>
            </div>
            <div>
              <FolderTabs
                aria-label="Breadcrumbs, five levels"
                path={[
                  HOME,
                  FAMILY,
                  { id: "2026", name: "2026", href: "#2026" },
                  PARTY,
                  { id: "cake", name: "Cake and candles", href: "#cake" },
                ]}
              />
              <Sheet className="g-tab-sheet">
                <p>Cake and candles</p>
              </Sheet>
            </div>
            <div>
              <FolderTabs
                aria-label="Breadcrumbs, long names"
                path={[
                  HOME,
                  {
                    id: "lake-house",
                    name: "Grandma’s 80th birthday party at the lake house",
                    href: "#lake-house",
                  },
                  {
                    id: "speeches",
                    name: "Speeches and toasts from the evening, recorded by Uncle Joe",
                    href: "#speeches",
                  },
                ]}
              />
              <Sheet className="g-tab-sheet">
                <p>
                  Speeches and toasts from the evening, recorded by Uncle Joe
                </p>
              </Sheet>
            </div>
          </div>
        </Section>

        <Section id="buttons" title="Buttons">
          {(["primary", "secondary", "quiet", "danger"] as const).map(
            (variant) => (
              <div
                key={variant}
                className="g-row"
                role="group"
                aria-label={`${VARIANT_NAMES[variant]} buttons`}
              >
                <Specimen label={VARIANT_NAMES[variant]}>
                  <Button
                    variant={variant}
                    {...(variant === "primary" ? { icon: Upload } : {})}
                  >
                    {variant === "danger" ? "Cancel upload" : "Upload files"}
                  </Button>
                </Specimen>
                <Specimen label="Hover">
                  <Button variant={variant} data-preview-state="hover">
                    Upload files
                  </Button>
                </Specimen>
                <Specimen label="Pressed">
                  <Button variant={variant} data-preview-state="pressed">
                    Upload files
                  </Button>
                </Specimen>
                <Specimen label="Focus">
                  <Button variant={variant} data-preview-state="focus">
                    Upload files
                  </Button>
                </Specimen>
                <Specimen label="Disabled">
                  <Button variant={variant} isDisabled>
                    Upload files
                  </Button>
                </Specimen>
                <Specimen label="Pending">
                  <Button variant={variant} isPending pendingLabel="uploading">
                    Upload files
                  </Button>
                </Specimen>
              </div>
            ),
          )}
          <div
            className="g-row"
            role="group"
            aria-label="Sizes and icon-only buttons"
          >
            <Specimen label="Small">
              <Button size="small" icon={Pencil}>
                Rename
              </Button>
            </Specimen>
            <Specimen label="Icon only">
              <Button iconOnly icon={FolderPlus} aria-label="New folder" />
            </Specimen>
            <Specimen label="Icon only, small, quiet">
              <Button
                iconOnly
                icon={X}
                aria-label="Close"
                size="small"
                variant="quiet"
              />
            </Specimen>
            <Specimen label="Icon only, pending">
              <Button
                iconOnly
                icon={Upload}
                aria-label="Upload files"
                isPending
              />
            </Specimen>
          </div>
        </Section>

        <Section id="links" title="Links">
          <div className="g-row">
            <Specimen label="Standalone">
              <Link href="#family-photos">Open Family photos</Link>
            </Specimen>
            <Specimen label="Hover">
              <Link href="#family-photos" data-preview-state="hover">
                Open Family photos
              </Link>
            </Specimen>
            <Specimen label="Focus">
              <Link href="#family-photos" data-preview-state="focus">
                Open Family photos
              </Link>
            </Specimen>
            <Specimen label="Quiet, for row names">
              <Link href="#grandmas-80th" variant="quiet">
                Grandma’s 80th
              </Link>
            </Specimen>
          </div>
          <p className="g-prose">
            Inside text a link is always underlined: read the{" "}
            <Link href="#use" variant="inline">
              guide for family members
            </Link>{" "}
            before your first upload.
          </p>
        </Section>

        <Section id="fields" title="Text fields">
          <div className="g-grid">
            <Specimen label="Empty, with a placeholder">
              <TextField label="Folder name" placeholder="Beach week 2026" />
            </Specimen>
            <Specimen label="With a description">
              <TextField
                label="Folder name"
                description="Up to 255 characters. Slashes are not allowed."
                defaultValue="Grandma’s 80th"
              />
            </Specimen>
            <Specimen label="Focus">
              <TextField
                label="Folder name"
                defaultValue="Scans"
                className="g-preview-focus"
              />
            </Specimen>
            <Specimen label="Invalid">
              <TextField
                label="Folder name"
                defaultValue="Scans"
                errorMessage="A folder called Scans is already here. Choose another name."
              />
            </Specimen>
            <Specimen label="Disabled">
              <TextField
                label="Folder name"
                defaultValue="Family photos"
                isDisabled
              />
            </Specimen>
          </div>
        </Section>

        <Section id="checkboxes" title="Checkboxes">
          <div className="g-row">
            <Specimen label="Off">
              <Checkbox>Use for all files</Checkbox>
            </Specimen>
            <Specimen label="On">
              <Checkbox isSelected={agree} onChange={setAgree}>
                Use for all files
              </Checkbox>
            </Specimen>
            <Specimen label="Mixed">
              <Checkbox isIndeterminate>Select all</Checkbox>
            </Specimen>
            <Specimen label="Hover">
              <Checkbox data-preview-state="hover">Use for all files</Checkbox>
            </Specimen>
            <Specimen label="Focus">
              <Checkbox data-preview-state="focus" defaultSelected>
                Use for all files
              </Checkbox>
            </Specimen>
            <Specimen label="Disabled">
              <Checkbox isDisabled defaultSelected>
                Use for all files
              </Checkbox>
            </Specimen>
            <Specimen label="Invalid">
              <Checkbox errorMessage="Tick this to delete the files.">
                I have a copy of these files
              </Checkbox>
            </Specimen>
          </div>
        </Section>

        <Section id="radios" title="Radio buttons">
          <div className="g-row">
            <Specimen label="With hints">
              <RadioGroup label="Keep files in" defaultValue="r2">
                <Radio value="r2" description="Set up with cheaperdrive.">
                  Cloudflare R2
                </Radio>
                <Radio value="b2">Backblaze B2</Radio>
              </RadioGroup>
            </Specimen>
            <Specimen label="Disabled">
              <RadioGroup label="Keep files in" defaultValue="r2" isDisabled>
                <Radio value="r2">Cloudflare R2</Radio>
                <Radio value="b2">Backblaze B2</Radio>
              </RadioGroup>
            </Specimen>
          </div>
        </Section>

        <Section id="dialogs" title="Dialogs">
          <p className="g-note">
            Escape and the scrim close the New folder dialog; the delete
            confirmation must be answered. Focus goes back to the button.
          </p>
          <div className="g-row">
            <NewFolderDialog />
            <DeleteDialog />
          </div>
        </Section>

        <Section id="menus" title="Menus">
          <div className="g-row g-row--top">
            <Specimen label="Account menu (opens)">
              <AccountMenu choice={choice} onChoose={choose} />
            </Specimen>
            <Specimen label="Menu, shown in place">
              <MenuList aria-label="Folder actions, preview">
                <MenuSection aria-label="Folder">
                  <MenuItem id="open" icon={Folder}>
                    Open
                  </MenuItem>
                  <MenuItem id="rename" icon={Pencil}>
                    Rename
                  </MenuItem>
                  <MenuItem id="delete" icon={Trash} isDisabled>
                    Delete
                  </MenuItem>
                </MenuSection>
                <MenuSeparator />
                <MenuSection
                  title="Theme"
                  aria-label="Theme, preview"
                  selectionMode="single"
                  selectedKeys={new Set(["light"])}
                >
                  <MenuItem id="system">System</MenuItem>
                  <MenuItem id="light">Light</MenuItem>
                  <MenuItem id="dark">Dark</MenuItem>
                </MenuSection>
              </MenuList>
            </Specimen>
          </div>
        </Section>

        <Section id="toasts" title="Toasts">
          <p className="g-note">
            Toasts stay about six seconds, longer while the pointer or focus is
            on them, and are read out politely.
          </p>
          <div className="g-row">
            <Button
              onPress={() => {
                showToast("IMG_4021.jpg uploaded.");
              }}
            >
              Show a toast
            </Button>
            <Button
              onPress={() => {
                showToast(
                  "Family reunion slideshow, final version (Dad’s edit with the extra photos) 2026-12-04.mov uploaded.",
                );
              }}
            >
              Show a long toast
            </Button>
          </div>
        </Section>

        <Section id="progress" title="Progress bars">
          <div className="g-grid">
            <ProgressBar
              label="IMG_4107.jpg"
              value={12.4}
              maxValue={20}
              valueLabel="12.4 MB of 20 MB"
            />
            <ProgressBar label="Wedding speech.mp4" value={0} />
            <ProgressBar label="Seating plan.pdf" value={100} />
            <ProgressBar label="Finishing Video 0412.mov" isIndeterminate />
          </div>
        </Section>

        <Section id="drop" title="Drop zone">
          <div className="g-grid">
            <Specimen label="Idle">
              <DropZone label="Drop files to upload them to Scans">
                <p className="g-drop-body">
                  Drop files here to upload them to Scans.
                </p>
              </DropZone>
            </Specimen>
            <Specimen label="Files over it">
              <DropZone
                label="Drop files to upload them to Beach week 2026"
                data-preview-state="drop"
              >
                <p className="g-drop-body">Drop to upload to Beach week 2026</p>
              </DropZone>
            </Specimen>
          </div>
        </Section>

        <Section id="empty" title="Empty state">
          <FolderTabs
            path={[HOME, { id: "scans", name: "Scans", href: "#scans" }]}
            aria-label="Breadcrumbs, empty folder"
          />
          <Sheet>
            <EmptyState
              heading="This folder is empty"
              action={
                <UploadButton
                  onSelect={() => {
                    showToast("Uploading.");
                  }}
                />
              }
            >
              Upload photos and documents with the button, or drop them here.
            </EmptyState>
          </Sheet>
        </Section>
      </main>
      <ToastRegion />
    </>
  );
}

// One toast that stays, so the captures show it.
showToast("IMG_4021.jpg uploaded.", { timeout: 0 });

const container = document.getElementById("root");
if (container === null) {
  throw new Error("Missing #root element in gallery.html");
}
createRoot(container).render(
  <StrictMode>
    <Gallery />
  </StrictMode>,
);
