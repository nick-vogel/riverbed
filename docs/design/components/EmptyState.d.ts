import React from "react";
export type EmptyStateVariant =
  | "no-feeds"
  | "all-caught-up"
  | "no-unread"
  | "no-results"
  | "no-saved"
  | "offline";
export type EmptyTone = "primary" | "success" | "ember" | "destructive" | "muted";
export interface EmptyAction {
  label: string;
  id?: string;
  /** "secondary" renders an outline button; default is the filled primary */
  variant?: "primary" | "secondary";
  /** set false to drop the leading "+" glyph */
  icon?: boolean;
}
export interface EmptySoftLink {
  label: string;
  id?: string;
}
export interface EmptyStateProps {
  /** picks the stock copy + glyph + tone; the key nuance is no-feeds (CTA) vs all-caught-up (no action) */
  variant?: EmptyStateVariant;
  /** glyph key: feeds | caught | read | search | star | offline (defaults from variant) */
  glyph?: string;
  tone?: EmptyTone;
  title?: string;
  body?: string;
  /** primary CTA button; all-caught-up intentionally has none */
  action?: EmptyAction | null;
  /** low-emphasis text button, e.g. a soft "Show all" affordance */
  link?: EmptySoftLink | null;
  /** tighter padding + smaller type for inline/panel use */
  compact?: boolean;
  onAction?: (id?: string) => void;
  onLink?: (id?: string) => void;
}
export declare function EmptyState(props: EmptyStateProps): React.ReactElement;
