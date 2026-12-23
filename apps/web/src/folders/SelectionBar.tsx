// The bar for the ticked rows, at the bottom of the screen.

import { MAX_ITEMS } from "@cheaperdrive/api";
import { FolderInput, Trash2, X } from "lucide-react";
import { type JSX, useState } from "react";
import { Button } from "../ui/Button";
import { useBottomClearance } from "../ui/clearance";
import "./SelectionBar.css";

/** Props of {@link SelectionBar}. */
export interface SelectionBarProps {
  /** How many rows are ticked, at least one. */
  count: number;
  /** How many rows there are. */
  total: number;
  /** The rows are on their way to the trash. */
  isTrashing: boolean;
  onMove: () => void;
  onTrash: () => void;
  /** Ticks every row, or the first {@link MAX_ITEMS}. */
  onSelectAll: () => void;
  onClear: () => void;
}

/**
 * What can be done with the ticked rows. It comes after the listing and
 * sticks to the bottom of the screen, so ticking a row never moves the rows
 * under the pointer.
 */
export function SelectionBar({
  count,
  total,
  isTrashing,
  onMove,
  onTrash,
  onSelectAll,
  onClear,
}: SelectionBarProps): JSX.Element {
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  useBottomClearance("selection", bar);
  return (
    <div
      ref={setBar}
      role="group"
      aria-label="Selected items"
      className="selection-bar"
    >
      <div className="selection-bar__count">
        <p>{selectionText(count)}</p>
        {count < Math.min(total, MAX_ITEMS) && (
          <Button size="small" variant="quiet" onPress={onSelectAll}>
            {total > MAX_ITEMS
              ? `Select the first ${String(MAX_ITEMS)}`
              : "Select all"}
          </Button>
        )}
        <Button
          size="small"
          variant="quiet"
          iconOnly
          icon={X}
          aria-label="Clear the selection"
          onPress={onClear}
        />
      </div>
      <div className="selection-bar__actions">
        <Button size="small" icon={FolderInput} onPress={onMove}>
          Move
        </Button>
        <Button
          size="small"
          icon={Trash2}
          isPending={isTrashing}
          onPress={onTrash}
        >
          Move to trash
        </Button>
      </div>
    </div>
  );
}

/**
 * Says how many rows are ticked.
 * @param count How many.
 * @returns For example "3 selected"; at the limit it says so.
 */
export function selectionText(count: number): string {
  return count >= MAX_ITEMS
    ? `${String(count)} selected, the most at once`
    : `${String(count)} selected`;
}
