import React, { useState, useEffect, useRef } from "react";

const S = "var(--font-sans)";
const el = React.createElement;

function icon(paths, extra) {
  return el("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round", style: { flex: "none" }, ...extra },
    ...(Array.isArray(paths) ? paths : [paths]).map((d, i) => el("path", { key: i, d })));
}
const I = {
  refresh: () => icon(["M21 12a9 9 0 1 1-3-6.7", "M21 3v5h-5"]),
  check: () => icon("M20 6L9 17l-5-5"),
  checkAll: () => icon(["M18 6L7 17l-2-2", "M22 8l-8 8"]),
  undo: () => icon(["M9 14L4 9l5-5", "M4 9h11a5 5 0 0 1 0 10h-3"]),
  alert: () => icon(["M12 9v4", "M12 17h.01", "M10.3 3.9L2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"]),
};

function Spinner() {
  return el("span", { style: { display: "inline-flex", animation: "rb-spin 0.8s linear infinite" } }, I.refresh());
}

const btnBase = {
  display: "inline-flex", alignItems: "center", gap: 7, padding: "9px 14px", cursor: "pointer", whiteSpace: "nowrap",
  borderRadius: "var(--radius-md)", font: `600 13px ${S}`, border: "1px solid var(--border)",
  background: "var(--card)", color: "var(--foreground)",
};

export function RefreshMarkControls(props) {
  const {
    variant = "confirm", scopeLabel = "Design", unreadCount = 87, lastRefreshed = "2m ago",
    refreshing = false, open: openProp, bare = false, onRefresh, onMarkAll, onConfirm, onCancel, onUndo,
  } = props;

  // confirm variant state
  const [innerOpen, setInnerOpen] = useState(openProp ?? false);
  const dialogOpen = variant === "confirm" && (openProp ?? innerOpen);
  // undo variant state
  const [toast, setToast] = useState(openProp ?? false);
  const timer = useRef(null);
  useEffect(() => { if (openProp != null) setToast(openProp); }, [openProp]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const toastOpen = variant === "undo" && toast;

  const bar = el("div", { style: { display: "flex", alignItems: "center", gap: 8, whiteSpace: "nowrap" } },
    el("button", { type: "button", onClick: () => onRefresh && onRefresh(), disabled: refreshing, style: {
      ...btnBase, opacity: refreshing ? 0.75 : 1 } },
      refreshing ? Spinner() : I.refresh(), refreshing ? "Refreshing…" : "Refresh"),
    el("button", { type: "button", style: { ...btnBase, background: "var(--primary)", color: "var(--primary-foreground)", border: "1px solid transparent" },
      onClick: () => {
        if (variant === "confirm") { if (openProp == null) setInnerOpen(true); onMarkAll && onMarkAll(); }
        else {
          if (openProp == null) { setToast(true); clearTimeout(timer.current); timer.current = setTimeout(() => setToast(false), 6000); }
          onMarkAll && onMarkAll();
        }
      } },
      I.checkAll(), "Mark all read"),
    el("span", { style: { marginLeft: 4, font: `12px ${S}`, color: "var(--muted-foreground)", whiteSpace: "nowrap" } }, `Updated ${lastRefreshed}`));

  // --- confirm variant: modal ---
  const confirmDialog = dialogOpen ? el("div", { style: {
    position: overlayPos, inset: 0, background: "color-mix(in oklab, var(--foreground) 32%, transparent)",
    display: "grid", placeItems: "center", borderRadius: "var(--radius-lg)", zIndex: 50 } },
    el("div", { role: "alertdialog", "aria-label": "Confirm mark all read", style: {
      width: 340, background: "var(--popover)", color: "var(--popover-foreground)", borderRadius: "var(--radius-lg)",
      border: "1px solid var(--border)", boxShadow: "0 16px 40px rgba(0,0,0,.24)", padding: 20, boxSizing: "border-box", fontFamily: S } },
      el("h3", { style: { margin: "0 0 6px", font: `700 16px ${S}` } }, `Mark ${unreadCount} items as read?`),
      el("p", { style: { margin: "0 0 16px", font: `13px/1.5 ${S}`, color: "var(--muted-foreground)" } },
        `This marks everything unread in ${scopeLabel} as read. This can't be undone.`),
      el("div", { style: { display: "flex", justifyContent: "flex-end", gap: 8 } },
        el("button", { type: "button", onClick: () => { if (openProp == null) setInnerOpen(false); onCancel && onCancel(); }, style: {
          ...btnBase, background: "none" } }, "Cancel"),
        el("button", { type: "button", onClick: () => { if (openProp == null) setInnerOpen(false); onConfirm && onConfirm(); }, style: {
          ...btnBase, background: "var(--primary)", color: "var(--primary-foreground)", border: "1px solid transparent" } },
          I.check(), "Mark all read")))) : null;

  const overlayPos = bare ? "fixed" : "absolute";

  // --- undo variant: toast ---
  const undoToast = toastOpen ? el("div", { role: "status", style: {
    position: overlayPos, left: "50%", bottom: 22, transform: "translateX(-50%)", zIndex: 50,
    display: "flex", alignItems: "center", gap: 14, padding: "11px 12px 11px 16px", fontFamily: S, whiteSpace: "nowrap",
    background: "var(--foreground)", color: "var(--background)", borderRadius: "var(--radius-md)", boxShadow: "0 10px 30px rgba(0,0,0,.28)" } },
    el("span", { style: { font: `600 13px ${S}` } }, `Marked ${unreadCount} items as read`),
    el("button", { type: "button", onClick: () => { if (openProp == null) setToast(false); onUndo && onUndo(); }, style: {
      display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 12px", border: "none", cursor: "pointer",
      borderRadius: "var(--radius-sm)", font: `700 13px ${S}`, background: "color-mix(in oklab, var(--background) 18%, transparent)", color: "var(--background)" } },
      I.undo(), "Undo"),
    el("span", { "aria-hidden": true, style: { position: "absolute", left: 0, bottom: 0, height: 3, width: "100%", transformOrigin: "left",
      background: "var(--primary)", borderRadius: 3, animation: "rb-countdown 6s linear forwards" } })) : null;

  const keyframes = el("style", null, "@keyframes rb-spin{to{transform:rotate(360deg)}}@keyframes rb-countdown{from{transform:scaleX(1)}to{transform:scaleX(0)}}");

  if (bare) {
    return el("div", { style: { position: "relative", display: "inline-flex" } }, keyframes, bar, confirmDialog, undoToast);
  }

  return el("div", { style: { position: "relative", minHeight: 220, padding: 22, boxSizing: "border-box",
    background: "var(--background)", borderRadius: "var(--radius-lg)", display: "flex", flexDirection: "column" } },
    keyframes,
    el("div", { style: { font: `700 12px ${S}`, letterSpacing: ".05em", textTransform: "uppercase", color: "var(--muted-foreground)", marginBottom: 6 } },
      variant === "confirm" ? "Confirm-dialog" : "Immediate + undo"),
    el("p", { style: { margin: "0 0 18px", font: `13px/1.5 ${S}`, color: "var(--muted-foreground)", maxWidth: 380 } },
      variant === "confirm"
        ? "Mark-all opens a confirmation first. Safe, but adds a click every time."
        : "Mark-all applies instantly and offers a 6-second Undo. Fast, reversible, no gate."),
    bar,
    confirmDialog,
    undoToast);
}
