// A modal dialog: heading, body and a row of actions on a sheet over a scrim.

import type { JSX, ReactNode } from "react";
import {
  Heading,
  Modal,
  ModalOverlay,
  Dialog as RACDialog,
  type DialogProps as RACDialogProps,
} from "react-aria-components";
import { AfterClose } from "./AfterClose";
import "./Dialog.css";

export { DialogTrigger } from "react-aria-components";

/** What the body and the actions can use. */
export interface DialogRenderProps {
  /** Closes the dialog; focus goes back to what opened it. */
  close: () => void;
}

/** Content, or a function of {@link DialogRenderProps} that returns it. */
export type DialogContent =
  ReactNode | ((props: DialogRenderProps) => ReactNode);

/** Props of {@link Dialog}. */
export interface DialogProps {
  /** The heading, which also names the dialog. */
  title: string;
  /** The body. A form puts its buttons in a {@link DialogActions} here. */
  children: DialogContent;
  /** Buttons for the actions row, primary last. */
  actions?: DialogContent;
  /**
   * Whether Escape and a press on the scrim close the dialog. Default true;
   * false for a choice that must be made.
   */
  isDismissable?: boolean;
  /**
   * Whether Escape closes the dialog. Default: the same as `isDismissable`.
   * A dialog that must be answered can still take Escape as one of its
   * answers (its `onOpenChange` hears the close) while the scrim stays
   * inert, as the same-name dialog does with Skip.
   */
  isKeyboardDismissable?: boolean;
  /** `alertdialog` for a warning or a destructive confirmation. */
  role?: RACDialogProps["role"];
  /** Open state, when controlled; inside a DialogTrigger leave it out. */
  isOpen?: boolean;
  /** Called when the dialog opens or closes, when controlled. */
  onOpenChange?: (isOpen: boolean) => void;
  /**
   * Called after the dialog has closed when focus had nowhere to go back to,
   * because what opened it has left the page. Move focus to somewhere
   * sensible, such as the page's heading.
   */
  onFocusLost?: (() => void) | undefined;
}

/**
 * Renders content that may be a function of the dialog's render props.
 * @param content The content.
 * @param close Closes the dialog.
 * @returns The rendered content.
 */
function renderContent(content: DialogContent, close: () => void): ReactNode {
  return typeof content === "function" ? content({ close }) : content;
}

/**
 * A React Aria modal dialog. Use it inside a {@link DialogTrigger} after the
 * button that opens it, or control it with `isOpen`. React Aria keeps focus
 * inside while it is open and returns focus to the trigger when it closes.
 */
export function Dialog({
  title,
  children,
  actions,
  isDismissable = true,
  isKeyboardDismissable,
  role,
  isOpen,
  onOpenChange,
  onFocusLost,
}: DialogProps): JSX.Element {
  return (
    <ModalOverlay
      className="cd-dialog-overlay"
      isDismissable={isDismissable}
      isKeyboardDismissDisabled={!(isKeyboardDismissable ?? isDismissable)}
      {...(isOpen === undefined ? {} : { isOpen })}
      {...(onOpenChange === undefined ? {} : { onOpenChange })}
    >
      <Modal className="cd-dialog-modal">
        <RACDialog
          className="cd-dialog"
          {...(role === undefined ? {} : { role })}
        >
          {({ close }) => (
            <>
              <Heading slot="title" className="cd-dialog__title">
                {title}
              </Heading>
              <div className="cd-dialog__body">
                {renderContent(children, close)}
              </div>
              {onFocusLost !== undefined && (
                <AfterClose onFocusLost={onFocusLost} />
              )}
              {actions !== undefined && (
                <DialogActions>{renderContent(actions, close)}</DialogActions>
              )}
            </>
          )}
        </RACDialog>
      </Modal>
    </ModalOverlay>
  );
}

/** Props of {@link DialogActions}. */
export interface DialogActionsProps {
  /** The buttons, primary last. */
  children: ReactNode;
}

/**
 * The actions row: right-aligned with the primary button last on wider
 * screens, stacked full-width (primary at the bottom) on phones.
 */
export function DialogActions({ children }: DialogActionsProps): JSX.Element {
  return <div className="cd-dialog__actions">{children}</div>;
}
