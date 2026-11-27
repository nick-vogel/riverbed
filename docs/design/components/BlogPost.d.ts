import React from "react";
import type { RichBlock } from "./RichTextPage";
export interface BlogPostDoc {
  cat?: string;
  title: string;
  author?: string;
  role?: string;
  date?: string;
  readMins?: number;
  /** cover motif variant: river | ember | teal | slate | dusk */
  motif?: string;
  blocks: RichBlock[];
}
export interface BlogPostProps {
  post?: BlogPostDoc;
  mobile?: boolean;
}
/** Blog post page: category, serif title, byline/date with a subtle RSS link, motif cover, the full lexical body, and an end-of-post subscribe row. */
export declare function BlogPost(props: BlogPostProps): React.ReactElement;
