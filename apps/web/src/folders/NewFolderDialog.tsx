// The "New folder" button and its modal dialog.

import { useQueryClient } from "@tanstack/react-query";
import { FolderPlus } from "lucide-react";
import type { JSX } from "react";
import { useAppServices } from "../context";
import { Button } from "../ui/Button";
import { Dialog, DialogTrigger } from "../ui/Dialog";
import { NameForm } from "./NameForm";
import { refreshFolder } from "./queries";

/** Shown when creating the folder failed for a reason the field cannot show. */
export const CREATE_FOLDER_FAILED_MESSAGE =
  "The folder could not be created. Try again.";

/** Props of {@link NewFolderDialog}. */
export interface NewFolderDialogProps {
  /** The folder the new folder goes into. */
  parentId: string;
}

/** The "New folder" button, which opens a dialog asking for the name. */
export function NewFolderDialog({
  parentId,
}: NewFolderDialogProps): JSX.Element {
  const { api } = useAppServices();
  const queryClient = useQueryClient();
  const create = async (name: string): Promise<void> => {
    await api.createFolder({ parentId, name });
    void refreshFolder(queryClient, parentId);
  };
  return (
    <DialogTrigger>
      <Button icon={FolderPlus}>New folder</Button>
      <Dialog title="New folder">
        {({ close }) => (
          <NameForm
            label="Folder name"
            submitLabel="Create"
            failedMessage={CREATE_FOLDER_FAILED_MESSAGE}
            save={create}
            onDone={close}
          />
        )}
      </Dialog>
    </DialogTrigger>
  );
}
