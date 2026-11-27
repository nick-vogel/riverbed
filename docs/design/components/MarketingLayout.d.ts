import React from "react";
export interface MarketingNavItem {
  label: string;
  href?: string;
}
export interface MarketingLayoutProps {
  /** lowercased label of the active nav item, e.g. "blog" */
  active?: string;
  /** render the mobile chrome (logo + hamburger menu) */
  mobile?: boolean;
  /** "light" | "dark" — sets data-theme on the shell */
  theme?: string;
  /** which segment of the theme toggle is active: system | light | dark (defaults to `theme`) */
  themeMode?: string;
  nav?: MarketingNavItem[];
  /** header/menu CTA button label */
  cta?: string;
  onToggleTheme?: () => void;
  /** fired with the chosen mode from the segmented system/light/dark toggle */
  onSetTheme?: (mode: string) => void;
  onNav?: (label: string) => void;
  onCta?: () => void;
  children?: React.ReactNode;
}
/** Shared marketing + blog chrome: sticky nav (with theme toggle + CTA) and the multi-column footer with the RSS affordance. Wrap every marketing/blog page in this. */
export declare function MarketingLayout(props: MarketingLayoutProps): React.ReactElement;
