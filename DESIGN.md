---
name: cheaperdrive
description: The family's files as an expanding file, every folder a pocket with its own tab.
colors:
  ground: "#faf7ef"
  sheet: "#fefdf8"
  pocket: "#eaf1e4"
  tab-idle: "#edeadc"
  control: "#fffefb"
  row-hover: "#f3f6ec"
  drop: "#e4f4e7"
  ink: "#12261c"
  ink-2: "#2c3c35"
  muted: "#4e6057"
  rule: "#d5dacb"
  rim: "#bebfad"
  edge: "#6e8071"
  edge-foot: "#a1b09e"
  accent: "#0f7a4a"
  accent-deep: "#0a5c37"
  accent-ink: "#f8fdfa"
  accent-soft: "#b6edce"
  link: "#0a6a40"
  focus: "#0a5c37"
  selection: "#a9e8c6"
  danger: "#a91518"
  danger-ink: "#fffaf8"
  tint-rose: "#f4a1a0"
  tint-apricot: "#f3b680"
  tint-butter: "#e9d98a"
  tint-mint: "#88d8ae"
  tint-sky: "#87cce8"
  tint-lilac: "#beb1e9"
typography:
  display:
    fontFamily: "Schibsted Grotesk Variable, system-ui, sans-serif"
    fontSize: "2.074rem"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Schibsted Grotesk Variable, system-ui, sans-serif"
    fontSize: "1.728rem"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.015em"
  title:
    fontFamily: "Schibsted Grotesk Variable, system-ui, sans-serif"
    fontSize: "1.44rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.01em"
  title-sm:
    fontFamily: "Schibsted Grotesk Variable, system-ui, sans-serif"
    fontSize: "1.2rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Schibsted Grotesk Variable, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Schibsted Grotesk Variable, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 500
    lineHeight: 1.2
  caption:
    fontFamily: "Schibsted Grotesk Variable, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.3
rounded:
  sm: "4px"
  control: "10px"
  sheet: "14px"
  pill: "999px"
spacing:
  3xs: "2px"
  2xs: "4px"
  xs: "8px"
  sm: "12px"
  md: "16px"
  lg: "24px"
  xl: "40px"
  2xl: "64px"
components:
  button-secondary:
    backgroundColor: "{colors.control}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "0 24px"
    height: "48px"
  button-secondary-hover:
    backgroundColor: "{colors.row-hover}"
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "0 24px"
    height: "48px"
  button-primary-hover:
    backgroundColor: "{colors.accent-deep}"
  button-danger:
    backgroundColor: "{colors.control}"
    textColor: "{colors.danger}"
    rounded: "{rounded.control}"
    padding: "0 24px"
    height: "48px"
  button-danger-hover:
    backgroundColor: "{colors.danger}"
    textColor: "{colors.danger-ink}"
  folder-tab-current:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "6px 24px 1px"
    height: "48px"
  folder-tab-back:
    backgroundColor: "{colors.tab-idle}"
    textColor: "{colors.ink-2}"
    rounded: "{rounded.control}"
    padding: "0 24px 0 16px"
    height: "44px"
  sheet:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sheet}"
  pocket:
    backgroundColor: "{colors.pocket}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sheet}"
    padding: "24px 24px 40px"
  text-field:
    backgroundColor: "{colors.control}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "0 12px"
    height: "44px"
  checkbox-selected:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.sm}"
    size: "24px"
  radio-selected:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.pill}"
    size: "24px"
---

# Design System: cheaperdrive

## Overview

**Creative North Star: "The Expanding File"**

The signed-in app is a household expanding file. Each folder is a pocket with its own tab. The breadcrumbs are tabs standing on the top edge of a lighter sheet, and the current folder's tab is joined to that sheet. A family member sees which folder they are in and how they got there before reading anything.

The ground is a warm, flat paper. Ink is green-black. One pharmacy green carries the primary action, focus and selection, and nothing else. Controls are moulded: a soft inner glint, a 2 px foot, and they sink 2 px on press. Everything is flat colour; there are no gradients, grain or glows. The system has light and dark themes with the same roles, switched through `light-dark()`.

The system refuses the category default of a white page, a blue accent and a left sidebar of destinations. Uploads is not a destination: it is a pocket at the sheet's foot (a bottom sheet with a handle on phones).

**Key Characteristics:**

- Warm paper ground, lighter sheet, greener pocket: three surfaces, no more.
- One green for action, focus and selection.
- Six pale tab tints on tabs only, never as a signal.
- Moulded controls with a 2 px foot that sinks on press.
- One family, Schibsted Grotesk, no tabular figures.
- Phones first; the table and the pocket's place change at 600 px.

## Colors

A flat, warm-green neutral set with one saturated green. Every colour is a `light-dark()` pair; the values below are the light side, and the dark side is in the sidecar and `src/design/tokens.css`.

### Primary

- **Pharmacy Green** (#0f7a4a): the primary button fill, the accent caret, the selected checkbox, the progress fill, the Done tick, the drop-zone dashed outline.
- **Deep Pharmacy Green** (#0a5c37): primary hover, the primary button's rim and foot, the focus ring.
- **Mint Wash** (#b6edce) and **Selection Green** (#a9e8c6): `accent-soft` and text selection.
- **Link Green** (#0a6a40): links, a touch darker than the fill for text contrast.

### Secondary

- **Danger Red** (#a91518): the danger button outline, field errors, the Failed icon. `danger-ink` (#fffaf8) is the text on its filled hover state.

### Tertiary

Six pale tints, used only on folder tabs (the cap of a breadcrumb tab, the small tab on a folder row). A folder's tint comes from a stable hash of its ID.

- **Rose** (#f4a1a0), **Apricot** (#f3b680), **Butter** (#e9d98a), **Mint** (#88d8ae), **Sky** (#87cce8), **Lilac** (#beb1e9).

### Neutral

- **Paper Ground** (#faf7ef): the page.
- **Folder Sheet** (#fefdf8): the folder's sheet, dialogs, menus, toasts, the current tab.
- **Uploads Pocket** (#eaf1e4): the Uploads pocket, the progress track, a pressed menu item.
- **Idle Tab** (#edeadc): tabs behind the current one.
- **Control White** (#fffefb): buttons, text fields, checkbox boxes.
- **Row Hover** (#f3f6ec): the row under the pointer, button hover, disabled fill.
- **Drop Green** (#e4f4e7): a drop zone while files are over it.
- **Green-Black Ink** (#12261c), **Ink 2** (#2c3c35), **Muted** (#4e6057): text, secondary text, quiet text.
- **Rule** (#d5dacb): hairline rows and dividers. **Rim** (#bebfad): sheet and tab outlines. **Edge** (#6e8071) and **Edge Foot** (#a1b09e): control outlines and their 2 px foot.

### Named Rules

**The One Green Rule.** Pharmacy green is the only chromatic signal: the primary action, focus, selection and progress. Nothing else on a screen is green-filled.

**The Tab Tint Rule.** The six tints appear on tabs only and never mean anything (not status, not type, not warning). A folder keeps its tint everywhere.

**The Flat Ground Rule.** Grounds are flat colour. No gradients, grain or window light.

## Typography

**Display Font:** Schibsted Grotesk Variable (with system-ui, sans-serif), self-hosted, weight axis only.
**Body Font:** the same.
**Label/Mono Font:** none; one family.

**Character:** A plain, slightly warm grotesque. Weight and size do the hierarchy: bold for names and headings, medium for controls and labels, regular for reading. Sizes follow a 1.2 ratio from 1 rem.

### Hierarchy

- **Display** (700, 2.074rem, 1.1, -0.02em): the open folder's name (the page's h1) and the title of a screen from 600 px.
- **Headline** (700, 1.728rem, 1.15, -0.015em): a screen's title on phones.
- **Title** (700, 1.44rem, 1.2, -0.01em): dialog titles, the empty-state heading.
- **Title small** (700, 1.2rem, 1.2): the Uploads heading; the wordmark (1.2rem, 700, -0.02em).
- **Body** (400, 1rem, 1.5): file names are 500; sentences stay within 65ch (hints 70ch, empty text 45ch).
- **Label** (500, 1rem, 1.2): buttons and tab names; table headers and field labels are 500 too.
- **Caption** (400, 0.75rem, 1.3): the role under the person's name; the small text size is 0.875rem for names, field help and errors.

### Named Rules

**The No Tabular Figures Rule.** Never set `tabular-nums`. Schibsted Grotesk's tabular figures widen the full stop and the comma ("1 . 4 GB").

**The No Full Stop Rule.** Headings carry no full stop.

## Layout

A single centred column, max width 1040 px, with 8 px side padding on phones and 24 px from 600 px. The header is one row at every width: wordmark left, the person's name over their role and the 44 px round initials button right. The folder tabs, the sheet and the Uploads pocket stack inside the column. Spacing is a 4 px grid: 2, 4, 8, 12, 16, 24, 40, 64 px. Pointer targets are at least 44 px; list rows are 48 px.

At 600 px and up the file list is a real table (Name, Size 7rem, Modified 13rem, actions 9rem) and the pocket tucks under the sheet's foot. Below 600 px the same markup is two-line rows (icon and name, then size and date), the toolbar buttons share a row (full width on narrow screens), and the pocket is a sticky bottom sheet limited to 45dvh. Each row starts with its tick box and ends with its menu button (icon only, 44 px); a file has Download before it. Phones show the date without the time. A screen that stands in for a folder (loading, sign-in problems, errors) is a sheet at most 44rem wide.

The Uploads status column lines up with the table's Size column; the pocket's grid is derived from the table's column widths, so change them together.

The share pages under `/s/` (`apps/worker/src/visitor.css`) are for visitors without an account. They use the same tokens, header, sheet and folder tabs, always follow the device's theme, and run no script, so their tabs all carry the mint cap and dates show the day only.

### Named Rules

**The Folder First Rule.** Folders list before files, each folder row carrying its tinted tab on the row's left edge (12 by 32 px).

**The Thumb Reach Rule.** On phones the primary actions go full width and sit under the folder name.

## Elevation & Depth

Flat paper with small, physical lifts. Depth comes from three surfaces (ground, sheet, pocket), 1 px rim outlines, and the moulded edge on controls. There are no large or blurred shadows.

### Shadow Vocabulary

- **Control** (`box-shadow: inset 0 1px 0 var(--color-glint), 0 0 0 1px var(--color-edge), 0 2px 0 var(--color-edge-foot)`): buttons, checkbox boxes. A glint, an edge and a 2 px foot.
- **Primary** (`inset 0 1px 0 var(--color-glint), 0 0 0 1px var(--color-accent-deep), 0 2px 0 var(--color-accent-deep)`): the primary button and selected checkbox, same shape in green.
- **Pressed** (foot removed, `transform: translateY(2px)`): the control sinks onto where its foot was.
- **Sheet** (`0 2px 4px var(--color-shade)`): the sheet, dialogs, menus, toasts, the drop hint.
- **Pocket** (`inset 0 1px 0 var(--color-glint), 0 -2px 4px var(--color-shade)`): the phone pocket, lifting from the screen's bottom.

### Named Rules

**The Sink On Press Rule.** Moulded controls move 2 px down and lose their foot when pressed; disabled controls are flat, with no foot, and do not move.

**The Hover Only Where Hover Exists Rule.** A row's hover tint applies only under `@media (hover: hover)`, because on touch screens `:hover` sticks to the last row tapped.

## Shapes

Soft rectangles at three radii: 4 px (checkbox box, row tab, links), 10 px (controls, fields, tabs), 14 px (sheet, pocket, dialogs, menus, toasts). Pills (999 px) only for the account button, radio rings, progress track, drop hint and the pocket's handle. Tabs have square bottoms and 10 px tops; the current tab has no bottom border so it joins the sheet. Rims are 1 px.

## Components

### Buttons

- **Shape:** 10 px radius, 48 px tall (44 px small), 24 px side padding (16 px small), label 500 at 1 rem.
- **Primary:** Pharmacy Green fill, near-white text, deep-green rim and foot. One per screen: Upload files.
- **Secondary:** Control White with the moulded edge and foot, ink text. New folder.
- **Quiet:** no rim until pressed. **Danger:** red outline and text, fills red on hover and focus.
- **Hover / Focus:** hover shifts to Row Hover (primary to Deep Green). Focus is a 2 px ring in the focus green, 2 px out, with no transition. Pending keeps the label's width, hides it and shows a spinner. Reduced motion turns transitions off.

### Folder tabs (breadcrumbs)

- **Back tabs:** Idle Tab surface, 44 px tall, a 3 px cap of the folder's tint, lift 2 px on hover. Names cut at 7rem on phones, 12rem from 600 px.
- **Current tab:** Sheet surface, 48 px, 6 px tint cap, bold, no bottom border, overlaps the sheet's top edge by 1 px so it joins it. Name cut at 24rem.
- **More:** a path of more than three folders shows the first, a "More folders" menu tab, and the last two.

### Sheet and pocket

- The sheet is the folder's paper: 14 px radius, 1 px rim. Inside, the name large, the actions beside it (under it on phones), a muted hint, then the list.
- The pocket is the Uploads panel in a green-tinted surface with a 44 by 6 px handle on phones.

### Folder list

- **Table or rows:** 1 px rules between rows, header in muted 500, 12 by 32 px tinted tab on folder rows. Folder size reads "Folder".
- **Ticked rows** take the pocket colour; the green box carries the meaning. The bar for them comes after the list and sticks to the bottom of the screen, above the pocket, so ticking never moves a row. On screens under 480 px tall it stays in the page.

### Inputs / Fields

- **Style:** 1 px edge, Control White, 10 px radius, 44 px tall, green caret. Label above in 500; help in muted small.
- **Focus:** 2 px green ring, 2 px out. **Error:** danger edge plus an icon and the message; the ring turns red too. **Disabled:** Row Hover fill, rule border.

### Checkbox

- A 24 px box in the control style; selected is the green primary shape with a tick.

### Radio buttons

- A 24 px ring in the control style; selected is the green primary shape with a dot in the accent ink. One option per line, its muted small hint under the label. Use them for two to five choices that change the form below.

### Upload rows

- One line per file: icon and name, then the status in words ("Waiting", "Uploading", "Done", "Failed: reason") with a check or exclamation icon, a pocket-coloured progress bar with an 8 px track, and Retry or Cancel actions.

### Dialogs, menus, toasts

- Sheet surface, rim, sheet shadow. Dialog actions stack full width on phones with the primary last, and sit right from 600 px. Menu items are 44 px; the focused item takes Row Hover. Toasts stack at the bottom, bottom right from 600 px, above the bar for ticked rows. A toast can hold one button, such as Undo; it then stays 12 seconds instead of 6.
- Motion: 120 ms for micro, 220 ms for short, 420 ms for long, easing `cubic-bezier(0.16, 1, 0.3, 1)`; an opacity and 4 to 8 px rise on entry.

### Empty folder

- A Hairline line figure above the heading, stroked from the ink, muted, edge and rule tokens on the sheet colour (`--hairline-*` in `hairline/hairline.css`), 180 px wide on phones and 240 px from 600 px.

### Not found

- A folder with a "Not found" tab: the same tabs and sheet, no contents.

## Do's and Don'ts

### Do:

- **Do** keep the one primary button per screen in Pharmacy Green (#0f7a4a).
- **Do** use only the tokens in `design/tokens.css`; every colour is a `light-dark()` pair.
- **Do** show the folder path as tabs on the sheet's top edge, current tab joined to the sheet.
- **Do** write status in plain words and keep an icon only as a second cue.
- **Do** keep targets at 44 px or more and rows at 48 px.
- **Do** use a 2 px focus ring in the focus green with a 2 px offset.
- **Do** keep the Uploads status column in line with the table's Size column.
- **Do** set every size by class or token. The strict CSP allows no inline `style` attributes.

### Don't:

- **Don't** use a white page, a blue accent or a left sidebar of destinations.
- **Don't** use a tab tint as a signal (status, type, severity).
- **Don't** use `tabular-nums` or a full stop at the end of a heading.
- **Don't** add gradients, grain, glows or large blurred shadows.
- **Don't** apply row hover outside `@media (hover: hover)`.
- **Don't** add a second family, or let a second colour fill a button.
