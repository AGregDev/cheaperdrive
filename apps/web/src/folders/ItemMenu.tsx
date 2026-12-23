// The menu of one file or folder in the listing.

import { Ellipsis, FolderInput, Pencil, Share2, Trash2 } from "lucide-react";
import type { JSX } from "react";
import { afterFocusReturns } from "../routeFocus";
import { Button } from "../ui/Button";
import { Menu, MenuItem, MenuSeparator, MenuTrigger } from "../ui/Menu";

/** What the menu can do. */
export type ItemAction = "share" | "rename" | "move" | "trash";

/** Props of {@link ItemMenu}. */
export interface ItemMenuProps {
  /** The item's name, which completes the button's accessible name. */
  name: string;
  /** Called with what was chosen. */
  onAction: (action: ItemAction) => void;
}

/** The "…" button of a row, and its menu. */
export function ItemMenu({ name, onAction }: ItemMenuProps): JSX.Element {
  const choose = (action: ItemAction) => () => {
    // A dialog that opens now would lose focus to the closing menu, and could
    // not give it back to this button.
    afterFocusReturns(() => {
      onAction(action);
    });
  };
  return (
    <MenuTrigger>
      <Button
        icon={Ellipsis}
        iconOnly
        variant="quiet"
        size="small"
        aria-label={`Actions for ${name}`}
      />
      <Menu>
        <MenuItem icon={Share2} onAction={choose("share")}>
          Share
        </MenuItem>
        <MenuItem icon={Pencil} onAction={choose("rename")}>
          Rename
        </MenuItem>
        <MenuItem icon={FolderInput} onAction={choose("move")}>
          Move
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={Trash2} onAction={choose("trash")}>
          Move to trash
        </MenuItem>
      </Menu>
    </MenuTrigger>
  );
}
