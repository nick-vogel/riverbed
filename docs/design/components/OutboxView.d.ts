import React from "react";
export interface OutboxItem {
  id: string;
  title: string;
  feedName: string;
  feedColor?: string;
  favicon?: string;
  /** the "why" line — the reason captured when the article was saved */
  why?: string;
  /** save destination, e.g. "Readwise" or "Vault" */
  destination?: string;
  /** sync state */
  state: "pending" | "syncing" | "synced" | "error";
  /** relative time the save was made */
  savedAt?: string;
  /** relative time it synced (synced state) */
  syncedAt?: string;
  /** error reason (error state) */
  errorReason?: string;
}
export interface OutboxViewProps {
  items?: OutboxItem[];
  /** filter tab (uncontrolled if omitted) */
  filter?: "all" | "pending" | "synced";
  onFilterChange?: (f: "all" | "pending" | "synced") => void;
  onRetry?: (id: string) => void;
  onRemove?: (id: string) => void;
  onOpen?: (id: string) => void;
  onSyncNow?: () => void;
}
export declare function OutboxView(props: OutboxViewProps): React.ReactElement;
