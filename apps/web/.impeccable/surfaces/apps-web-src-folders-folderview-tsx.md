---
version: 1
slug: "apps-web-src-folders-folderview-tsx"
primary_target: "apps/web/src/folders/FolderView.tsx"
related_targets:
  [
    "apps/web/src/SignedInApp.tsx",
    "apps/web/src/screens.tsx",
    "apps/web/src/uploads/UploadList.tsx",
    "apps/web/src/styles.css",
  ]
---

# Signed-in app: folder view and shell

## Scope

The signed-in web app: the header, the folder view (breadcrumbs, toolbar, contents, drop zone), the Uploads panel, dialogs, and the error and not-found screens. Mode: Operate. Mostly used on phones.

## Audience and job

Family members, adults at ease with everyday apps but not technical. The job: open a folder, find a file, upload photos and documents, watch the upload finish. Constraints: WCAG 2.2 AA, full keyboard use, reflow to 320 px and 200% zoom, a strict CSP (`style-src 'self'` plus two hashed React Aria styles), main chunk under 500 kB.

## Direction contract

THESIS: The family's files as a household expanding file: every folder a pocket with its own tab. It refuses the category default of a white page, a blue accent and a left sidebar of destinations.

OWN-WORLD: Warm flat paper ground, a lighter content sheet, green-black ink, one pharmacy green for the primary action, focus and selection. Six pale translucent tab tints (rose, apricot, butter, mint, sky, lilac), on tabs only, never as a signal. Moulded controls: soft inner glint, a 2 px foot, sinking on press. Schibsted Grotesk, one family.

STORY: A family member sees at once which folder they are in and how they got there, finds the file by name, uploads with one button and sees each upload's state in plain words.

FIRST VIEWPORT: Wordmark left, account button right. The breadcrumbs as tabs standing on the sheet's top edge, the current folder's tab joined to the sheet. Inside the sheet: the folder name large, Upload files (primary) and New folder beside it, then the list, folders first, each folder row with its tinted tab edge. Uploads is a pocket at the sheet's foot (phone: a bottom sheet with a handle).

FORM: Expanding file, my first-ranked grounded candidate (Impeccable's pick), seed key fd760c10; material from Hallmark theme Dose, dealt 2/3, seed family-file-manager-web-5575·5bbb34da·2026-12-08·r0.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Notes from the decision mockup

- The decision mockup is `.impeccable/mocks/directions/expanding-file.html` (not committed); its capture `.impeccable/mocks/decision/expanding-file.png` is the critique reference at the finish review.
- Schibsted Grotesk's tabular figures also widen the full stop, the comma and the colon ("1 . 4 GB"): no tabular figures anywhere.
- Dose's gradients, grain and window light are left out: flat grounds only.

## Unresolved

- The theme setting (System, Light, Dark) lives in the account menu; its exact control is decided in the components step.
- Sub-folder tints: assigned per folder from a stable hash of its ID, so a folder keeps its tint.
