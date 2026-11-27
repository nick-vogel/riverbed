import React from "react";
export type SidebarDensity = "condensed" | "comfortable" | "full";
export interface SidebarFeed {
  id: string;
  name: string;
  /** unread count; omit or 0 hides the badge */
  unread?: number;
  /** solid color for the placeholder favicon chip */
  color?: string;
  /** optional image URL for a real favicon */
  favicon?: string;
}
export interface SidebarFolder {
  id: string;
  name: string;
  feeds: SidebarFeed[];
  /** whether the folder starts expanded (uncontrolled). Default true */
  defaultOpen?: boolean;
}
export interface SidebarSmartFeed {
  id: string;
  label: string;
  count?: number;
  icon: "today" | "unread" | "starred";
}
export interface SidebarProps {
  /** workspace / account label shown in the header */
  accountName?: string;
  /** reading filters above the tree (Today / All Unread / Starred) */
  smartFeeds?: SidebarSmartFeed[];
  /** grouped feed tree */
  folders?: SidebarFolder[];
  /** count on the Recently Read row */
  recentlyRead?: number;
  /** pending saves waiting to sync to the vault — shown as an ember badge on Outbox */
  outboxPending?: number;
  /** id of the active row (controlled). Falls back to internal state */
  activeId?: string;
  /** row-padding tier: condensed ~6px, comfortable ~11px, full ~16px */
  density?: SidebarDensity;
  /** render the rail collapsed to icons only */
  collapsed?: boolean;
  /** show the density switcher in the footer. Default true */
  showDensitySwitch?: boolean;
  /** fired with the id of any selected destination (smart feed, feed, recent, outbox) */
  onSelect?: (id: string) => void;
  /** fired when the density switcher changes */
  onDensityChange?: (d: SidebarDensity) => void;
  /** fired when the footer collapse/expand button is pressed */
  onToggleCollapse?: () => void;
  /** primary-nav action handlers */
  onAddFeed?: () => void;
  onManageFeeds?: () => void;
  onSettings?: () => void;
}
export declare function Sidebar(props: SidebarProps): React.ReactElement;
