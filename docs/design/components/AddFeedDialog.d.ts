import React from "react";
export type AddFeedTab = "url" | "opml";
export interface FolderOption { id: string; name: string; }
/** One source group discovered in an uploaded OPML file, mapped to a destination folder at import time. */
export interface OpmlGroup {
  id: string;
  /** the folder/outline name as it appears in the source OPML */
  sourceName: string;
  /** number of feeds under this source group */
  feedCount: number;
  /** destination: an existing folder id, "__new" to create sourceName, or "__none" for top level */
  target?: string;
}
export interface AddFeedDialogProps {
  /** which path is active (uncontrolled if omitted) */
  tab?: AddFeedTab;
  /** existing folders offered as destinations */
  folders?: FolderOption[];
  /** prefill the URL field */
  url?: string;
  /**
   * discovery state for the URL path:
   * "idle" before lookup, "loading" while resolving, "found" when a feed resolves, "error" on failure
   */
  discovery?: "idle" | "loading" | "found" | "error";
  /** resolved feed preview, shown when discovery === "found" */
  found?: { title: string; siteUrl: string; itemsPerWeek?: number; color?: string };
  /** parsed OPML groups, shown on the OPML path after a file is chosen */
  opmlGroups?: OpmlGroup[];
  /** OPML filename shown in the drop zone once chosen */
  opmlFileName?: string;
  onTabChange?: (t: AddFeedTab) => void;
  onUrlChange?: (v: string) => void;
  onSubscribe?: (args: { url: string; folder: string }) => void;
  onChooseOpml?: () => void;
  onMapGroup?: (groupId: string, target: string) => void;
  onImport?: (groups: OpmlGroup[]) => void;
  onCancel?: () => void;
}
export declare function AddFeedDialog(props: AddFeedDialogProps): React.ReactElement;
