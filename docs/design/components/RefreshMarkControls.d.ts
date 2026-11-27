import React from "react";
export type MarkAllVariant = "confirm" | "undo";
export interface RefreshMarkControlsProps {
  /** which interaction model to render */
  variant?: MarkAllVariant;
  /** scope label used in copy, e.g. "Design" or "All Unread" */
  scopeLabel?: string;
  /** unread count affected by mark-all */
  unreadCount?: number;
  /** last refresh label, e.g. "2m ago" */
  lastRefreshed?: string;
  /** drives the refresh button spinner */
  refreshing?: boolean;
  /**
   * confirm variant: whether the confirmation dialog is open.
   * undo variant: force the post-action undo toast visible.
   * Both are uncontrolled if omitted.
   */
  open?: boolean;
  onRefresh?: () => void;
  onMarkAll?: () => void;
  onConfirm?: () => void;
  onCancel?: () => void;
  onUndo?: () => void;
}
export declare function RefreshMarkControls(props: RefreshMarkControlsProps): React.ReactElement;
