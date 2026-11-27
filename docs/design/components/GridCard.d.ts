import React from "react";
export interface GridCardData {
  id?: string;
  title: string;
  /** source / feed name shown on the byline */
  feedName?: string;
  feedColor?: string;
  favicon?: string;
  /** cover image URL; when omitted the card renders text-only (no cover row at all) */
  image?: string;
  time?: string;
  readMins?: number;
  summary?: string;
}
export interface GridCardProps {
  card?: GridCardData;
  /** line-clamp applied to the summary (locked with height at sign-off) */
  summaryLines?: number;
  /** drop the summary entirely, headline-only card (denser grids, e.g. 4-up) */
  hideSummary?: boolean;
  /** fixed card height, e.g. 340; omit to size to content */
  height?: number | string;
  /** bold title + unread dot on the cover */
  unread?: boolean;
  /** read treatment: grayscale cover, dimmed card, "Read" tag, mark-read toggle active */
  read?: boolean;
  /** save toggle active (bookmark filled) */
  saved?: boolean;
  onOpen?: (id?: string) => void;
  onToggleSave?: (id?: string) => void;
  onToggleRead?: (id?: string) => void;
}
export declare function GridCard(props: GridCardProps): React.ReactElement;
export interface GridCardDemoProps {
  /** desktop column count. LOCKED at Step 1 sign-off: responsive 1/2/3, capped at 3 (4 dropped). */
  columns?: number;
  summaryLines?: number;
  /** headline-only cards (the 4-up mode; NOT used, 4 dropped at sign-off) */
  hideSummary?: boolean;
  cardHeight?: number;
}
/** A ready-made responsive grid of GridCards for the design card / previews. */
export declare function GridCardDemo(props: GridCardDemoProps): React.ReactElement;
