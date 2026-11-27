import React from "react";
export type WaitlistState =
  | "empty"
  | "focused"
  | "submitting"
  | "success"
  | "already"
  | "error";
export interface WaitlistCTAProps {
  /** which form state to render */
  state?: WaitlistState;
  /** wrap the form in the full river CTA band; false renders just the form (for embedding) */
  band?: boolean;
  mobile?: boolean;
  heading?: string;
  sub?: string;
  /** controlled email value */
  value?: string;
  onSubmit?: (value: string) => void;
  onChange?: (value: string) => void;
}
/** Waitlist capture with real form states: empty, focused, submitting, success, already-joined, and invalid-email error. */
export declare function WaitlistCTA(props: WaitlistCTAProps): React.ReactElement;
