import React from "react";
/** A single inline run: a plain string, or a styled/linked/code span. */
export type RichRun =
  | string
  | { text: string; b?: boolean; i?: boolean }
  | { text: string; link: string }
  | { code: string };
export interface RichBlock {
  type: "h2" | "h3" | "p" | "ul" | "ol" | "quote" | "code" | "image" | "divider";
  text?: string;
  /** inline runs for p / list items (alternative to plain text) */
  runs?: RichRun[];
  items?: RichRun[][];
  cite?: string;
  caption?: string;
  ratio?: string;
}
export interface RichTextDoc {
  kicker?: string;
  title: string;
  updated?: string;
  intro?: string;
  blocks: RichBlock[];
}
export interface RichTextProps {
  blocks: RichBlock[];
  mobile?: boolean;
}
/** Renders a lexical-style block array: headings, lists, blockquote, code, inline images, dividers. Shared by RichTextPage and BlogPost. */
export declare function RichText(props: RichTextProps): React.ReactElement;
export interface RichTextPageProps {
  /** the full document (kicker, title, updated, intro, blocks) */
  doc?: RichTextDoc;
  mobile?: boolean;
}
/** A rich-text ($slug) page such as /privacy, rendered on the marketing chrome. */
export declare function RichTextPage(props: RichTextPageProps): React.ReactElement;
