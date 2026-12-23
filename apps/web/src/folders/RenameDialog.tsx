// The dialog that renames one file or folder.

import { useQueryClient } from "@tanstack/react-query";
import type { JSX } from "react";
import { useAppServices } from "../context";
import { Dialog } from "../ui/Dialog";
import type { NamedItem } from "./items";
import { NameForm } from "./NameForm";
import { refreshItems } from "./queries";

/** Shown when renaming failed for a reason the field cannot show. */
export const RENAME_FAILED_MESSAGE =
  "The name could not be changed. Try again.";

/** Props of {@link RenameDialog}. */
export interface RenameDialogProps {
  item: NamedItem;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  /** See {@link Dialog}. */
  onFocusLost?: (() => void) | undefined;
}

/** Asks for a file's or folder's new name, starting from the one it has. */
export function RenameDialog({
  item,
  isOpen,
  onOpenChange,
  onFocusLost,
}: RenameDialogProps): JSX.Element {
  const { api } = useAppServices();
  const queryClient = useQueryClient();
  const rename = async (name: string): Promise<void> => {
    if (name === item.name) return;
    await api.renameItem(item, name);
    await refreshItems(queryClient);
  };
  return (
    <Dialog
      title={`Rename ${item.name}`}
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      onFocusLost={onFocusLost}
    >
      {({ close }) => (
        <NameForm
          label="New name"
          initialName={item.name}
          selectedLength={baseLength(item)}
          submitLabel="Rename"
          failedMessage={RENAME_FAILED_MESSAGE}
          save={rename}
          onDone={close}
        />
      )}
    </Dialog>
  );
}

/**
 * How much of a name typing should replace.
 * @param item The file or folder.
 * @returns The length without a file's extension, which people mean to keep.
 */
export function baseLength({ kind, name }: NamedItem): number {
  const dot = kind === "file" ? name.lastIndexOf(".") : -1;
  return dot > 0 ? dot : name.length;
}
