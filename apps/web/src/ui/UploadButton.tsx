// "Upload files": a primary button that opens the file picker.

import { Upload } from "lucide-react";
import type { JSX } from "react";
import { FileTrigger } from "react-aria-components";
import { Button, type ButtonVariant } from "./Button";

/** Props of {@link UploadButton}. */
export interface UploadButtonProps {
  /** Called with the chosen files; never with an empty list. */
  onSelect: (files: File[]) => void;
  /** The label. Default "Upload files". */
  label?: string;
  /** Default `primary`: uploading is the folder view's main action. */
  variant?: ButtonVariant;
  /** Allow choosing more than one file. Default true. */
  allowsMultiple?: boolean;
  /** MIME types or extensions the picker offers, for example `image/*`. */
  acceptedFileTypes?: readonly string[];
  /** Turns the button off. */
  isDisabled?: boolean;
}

/** A React Aria FileTrigger wired to a {@link Button} with the upload icon. */
export function UploadButton({
  onSelect,
  label = "Upload files",
  variant = "primary",
  allowsMultiple = true,
  acceptedFileTypes,
  isDisabled = false,
}: UploadButtonProps): JSX.Element {
  return (
    <FileTrigger
      allowsMultiple={allowsMultiple}
      {...(acceptedFileTypes === undefined ? {} : { acceptedFileTypes })}
      onSelect={(list) => {
        const files = list === null ? [] : Array.from(list);
        if (files.length > 0) onSelect(files);
      }}
    >
      <Button variant={variant} icon={Upload} isDisabled={isDisabled}>
        {label}
      </Button>
    </FileTrigger>
  );
}
