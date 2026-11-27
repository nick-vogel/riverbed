import React from "react";
export interface FaqItem {
  q: string;
  a: string;
  /** category label, surfaced through the filter select */
  cat?: string;
}
export interface FaqListProps {
  faqs?: FaqItem[];
  mobile?: boolean;
  /** index of the expanded item (-1 = all closed) */
  openIndex?: number;
  /** controlled active category */
  category?: string;
  /** show the category filter select */
  showFilter?: boolean;
  /** optional section heading rendered above the list */
  heading?: string;
  onToggle?: (index: number) => void;
  onCategory?: (category: string) => void;
}
/** FAQ accordion with a category filter select. Used as the homepage FAQ block and the /faq page. */
export declare function FaqList(props: FaqListProps): React.ReactElement;
