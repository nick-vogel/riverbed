import React from "react";
export interface ManageFeed {
  id: string;
  name: string;
  /** site/host shown under the name */
  siteUrl?: string;
  /** id of the folder it belongs to, or null for top level */
  folderId?: string | null;
  unread?: number;
  /** ISO-ish label for last successful refresh, e.g. "2h ago" */
  lastRefreshed?: string;
  /** rough cadence label, e.g. "~4/wk" */
  cadence?: string;
  /** placeholder favicon color */
  color?: string;
  favicon?: string;
  /** per-feed transient state */
  status?: "ok" | "refreshing" | "error";
}
export interface ManageFolder { id: string; name: string; }
export interface ManageFeedsPanelProps {
  feeds?: ManageFeed[];
  folders?: ManageFolder[];
  /** current search string (uncontrolled if omitted) */
  query?: string;
  /** grouping toggle: by folder (default) or a flat A–Z list */
  groupBy?: "folder" | "flat";
  /** ids of selected rows for bulk ops (uncontrolled if omitted) */
  selected?: string[];
  onQueryChange?: (v: string) => void;
  onGroupByChange?: (g: "folder" | "flat") => void;
  onSelectChange?: (ids: string[]) => void;
  onRename?: (id: string) => void;
  onMove?: (id: string, folderId: string | null) => void;
  onRefresh?: (id: string) => void;
  onUnsubscribe?: (id: string) => void;
  onRefreshAll?: () => void;
  onBulkMove?: (ids: string[], folderId: string | null) => void;
  onBulkUnsubscribe?: (ids: string[]) => void;
}
export declare function ManageFeedsPanel(props: ManageFeedsPanelProps): React.ReactElement;
