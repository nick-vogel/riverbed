import React from "react";
export interface Article {
  id: string;
  title: string;
  /** deck / excerpt — length varies, so rows size to content */
  excerpt?: string;
  feedName: string;
  feedColor?: string;
  favicon?: string;
  author?: string;
  /** relative time label, e.g. "2h" */
  time?: string;
  /** estimated read time in minutes */
  readMins?: number;
  read?: boolean;
  starred?: boolean;
  /** show a thumbnail block on the row */
  thumb?: boolean;
}
export interface ReadingScope {
  /** "folder" | "feed" | "smart" — controls the header treatment */
  kind: "folder" | "feed" | "smart";
  title: string;
  /** total unread in this scope */
  unread?: number;
  /** color chip for a single-feed scope */
  color?: string;
  /** per-child breakdown chips: feeds in a folder, or nothing for a single feed */
  children?: { id: string; name: string; unread: number; color?: string }[];
}
export type ReadDensity = "condensed" | "comfortable" | "full";
export interface FolderReadingViewProps {
  scope?: ReadingScope;
  articles?: Article[];
  /** row padding tier; rows still size to their content height at every tier */
  density?: ReadDensity;
  /** unread-only filter (uncontrolled if omitted) */
  unreadOnly?: boolean;
  /** id of the open/active article */
  activeId?: string;
  onOpen?: (id: string) => void;
  onToggleStar?: (id: string) => void;
  onToggleRead?: (id: string) => void;
  onUnreadOnlyChange?: (v: boolean) => void;
  onFilterChild?: (childId: string) => void;
  /** slot for the refresh / mark-all controls rendered in the header */
  actions?: React.ReactNode;
}
export declare function FolderReadingView(props: FolderReadingViewProps): React.ReactElement;
