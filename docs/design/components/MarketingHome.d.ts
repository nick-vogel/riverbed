import React from "react";
export interface MarketingHomeProps {
  mobile?: boolean;
  /** hero media treatment: "screenshot" (app still + play), "brand" (abstract motif), "browser" (framed shot) */
  heroMedia?: "screenshot" | "brand" | "browser";
  /** hero backdrop treatment: "glow" (soft corner tint, default), "baseline" (riverbed line at the bottom edge), "corner" (contained motif tile), "none", or "waves" (the original double-exposure) */
  heroBg?: "glow" | "baseline" | "corner" | "none" | "waves";
}
/** The homepage block set: hero-with-video (poster + play), feature block, editorial rich-text section, FAQ block, and the waitlist CTA band. Wrap in MarketingLayout. */
export declare function MarketingHome(props: MarketingHomeProps): React.ReactElement;
