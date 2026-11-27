import React from "react";
export interface BlogPostSummary {
  id?: string;
  title: string;
  excerpt?: string;
  cat?: string;
  author?: string;
  date?: string;
  readMins?: number;
  /** motif variant for the generated cover: river | ember | teal | slate | dusk */
  motif?: string;
  featured?: boolean;
}
export interface BlogIndexProps {
  posts?: BlogPostSummary[];
  mobile?: boolean;
  /** controlled active category (surfaced via the filter select) */
  category?: string;
  /** force the empty state */
  empty?: boolean;
  onCategory?: (category: string) => void;
  onOpen?: (id?: string) => void;
}
/** Blog index: a featured lead post above a 3-up card grid, category filter select, and an empty state. */
export declare function BlogIndex(props: BlogIndexProps): React.ReactElement;
