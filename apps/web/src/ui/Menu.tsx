// A menu in a popover: items, separators and sections, including a
// single-selection section that marks the chosen item with a check.

import { Check, type LucideIcon } from "lucide-react";
import type { JSX, ReactNode } from "react";
import {
  Header,
  Popover,
  type PopoverProps,
  Menu as RACMenu,
  MenuItem as RACMenuItem,
  type MenuItemProps as RACMenuItemProps,
  type MenuProps as RACMenuProps,
  MenuSection as RACMenuSection,
  type MenuSectionProps as RACMenuSectionProps,
  Separator,
} from "react-aria-components";
import { Icon } from "./Icon";
import "./Menu.css";

export { MenuTrigger } from "react-aria-components";

/** Props of {@link MenuList}. */
export type MenuListProps<T extends object> = Omit<
  RACMenuProps<T>,
  "className" | "style"
>;

/**
 * The styled React Aria menu without a popover. {@link Menu} puts it in one;
 * on its own it shows a menu in place (the component gallery does).
 */
export function MenuList<T extends object>(
  props: MenuListProps<T>,
): JSX.Element {
  return <RACMenu {...props} className="cd-menu" />;
}

/** Props of {@link Menu}. */
export interface MenuProps<T extends object> extends MenuListProps<T> {
  /** Where the popover opens next to its trigger. Default `bottom end`. */
  placement?: PopoverProps["placement"];
  /**
   * Plain text above the items, such as who is signed in. It is not an
   * item: the keyboard never reaches it, so put no button or link in it.
   */
  header?: ReactNode;
}

/**
 * The menu of a {@link MenuTrigger}: put it after the trigger's button. Enter,
 * Space or the arrow keys open it from the button; Escape closes it and
 * returns focus to the button.
 */
export function Menu<T extends object>({
  placement = "bottom end",
  header,
  ...props
}: MenuProps<T>): JSX.Element {
  return (
    <Popover className="cd-menu-popover" placement={placement} offset={6}>
      {header !== undefined && (
        <div className="cd-menu-popover__header">{header}</div>
      )}
      <MenuList {...props} />
    </Popover>
  );
}

/** Props of {@link MenuItem}. */
export interface MenuItemProps extends Omit<
  RACMenuItemProps,
  "children" | "className" | "style"
> {
  /** The label, in sentence case. */
  children: string;
  /** A lucide icon before the label. */
  icon?: LucideIcon;
}

/**
 * One item. With `href` it is a link (client-side inside the app). In a
 * section with a selection mode the selected item shows a check; the check
 * is drawn, not a colour.
 */
export function MenuItem({
  children,
  icon,
  ...rest
}: MenuItemProps): JSX.Element {
  return (
    <RACMenuItem
      {...rest}
      textValue={rest.textValue ?? children}
      className="cd-menu-item"
    >
      {({ isSelected, selectionMode }) => (
        <>
          {selectionMode !== "none" && (
            <span className="cd-menu-item__check">
              {isSelected && <Icon icon={Check} />}
            </span>
          )}
          {icon !== undefined && <Icon icon={icon} />}
          <span className="cd-menu-item__label">{children}</span>
        </>
      )}
    </RACMenuItem>
  );
}

/** Props of {@link MenuSection}. */
export interface MenuSectionProps<T extends object> extends Omit<
  RACMenuSectionProps<T>,
  "children" | "className" | "style"
> {
  /** A visible heading for the section, which also names its group. */
  title?: string;
  /** The section's items. */
  children: ReactNode;
}

/**
 * A group of items. Give it `selectionMode="single"` with `selectedKeys` and
 * `onSelectionChange` for a choice such as the theme.
 */
export function MenuSection<T extends object>({
  title,
  children,
  ...rest
}: MenuSectionProps<T>): JSX.Element {
  return (
    <RACMenuSection {...rest} className="cd-menu-section">
      {title !== undefined && (
        <Header className="cd-menu-section__title">{title}</Header>
      )}
      {children}
    </RACMenuSection>
  );
}

/** A line between items or sections. */
export function MenuSeparator(): JSX.Element {
  return <Separator className="cd-menu-separator" />;
}
