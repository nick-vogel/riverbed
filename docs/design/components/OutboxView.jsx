import React, { useState } from "react";

const S = "var(--font-sans)";
const el = React.createElement;

const DEFAULT_ITEMS = [
  { id: "o1", title: "A quiet argument for slower software", feedName: "Six Colors", feedColor: "#D5772C", destination: "Readwise", state: "pending", savedAt: "just now", why: "Quote the treadmill section for the Q3 planning memo." },
  { id: "o2", title: "The grid is a suggestion", feedName: "Colossal", feedColor: "#2E8F8A", destination: "Vault", state: "pending", savedAt: "4m ago", why: "Layout reference for the redesign moodboard." },
  { id: "o3", title: "Casting bronze in a Kyoto foundry", feedName: "Colossal", feedColor: "#2E8F8A", destination: "Readwise", state: "error", savedAt: "12m ago", errorReason: "Readwise token expired", why: "Craft-process piece — send to Mara." },
  { id: "o4", title: "Concrete, softened: three houses that get it right", feedName: "Dezeen", feedColor: "#14232B", destination: "Vault", state: "synced", savedAt: "1h ago", syncedAt: "1h ago", why: "Board-formed concrete detailing." },
  { id: "o5", title: "A short note on typographic color", feedName: "Six Colors", feedColor: "#D5772C", destination: "Readwise", state: "synced", savedAt: "3h ago", syncedAt: "3h ago", why: "Counterpoint to the density argument." },
];

function icon(paths, extra) {
  return el("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round", style: { flex: "none" }, ...extra },
    ...(Array.isArray(paths) ? paths : [paths]).map((d, i) => el("path", { key: i, d })));
}
const I = {
  clock: () => icon(["M12 7v5l3 2"], { children: undefined }),
  check: () => icon("M20 6L9 17l-5-5"),
  alert: () => icon(["M12 9v4", "M12 17h.01", "M10.3 3.9L2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"]),
  retry: () => icon(["M21 12a9 9 0 1 1-3-6.7", "M21 3v5h-5"]),
  x: () => icon("M18 6L6 18M6 6l12 12"),
  quote: () => icon(["M7 7h4v4a4 4 0 0 1-4 4", "M15 7h4v4a4 4 0 0 1-4 4"]),
  sync: () => icon(["M21 12a9 9 0 1 1-3-6.7", "M21 3v5h-5"]),
};
function clockIcon() { return icon(["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z", "M12 7v5l3 2"]); }

function Favicon({ it, size = 20 }) {
  const base = { width: size, height: size, borderRadius: 5, flex: "none", display: "grid", placeItems: "center", overflow: "hidden" };
  if (it.favicon) return el("img", { src: it.favicon, alt: "", width: size, height: size, style: { ...base, objectFit: "cover" } });
  return el("span", { "aria-hidden": true, style: { ...base, background: it.feedColor || "var(--muted-foreground)",
    color: "#fff", font: `700 ${Math.round(size * 0.5)}px ${S}`, lineHeight: 1 } },
    it.feedName.replace(/^the\s+/i, "").charAt(0).toUpperCase());
}

const STATE = {
  pending: { label: "Pending", fg: "var(--ember-strong)", bg: "color-mix(in oklab, var(--ember) 20%, transparent)", icon: clockIcon },
  syncing: { label: "Syncing", fg: "var(--primary)", bg: "var(--accent)", icon: () => I.sync() },
  synced: { label: "Synced", fg: "var(--success)", bg: "color-mix(in oklab, var(--success) 16%, transparent)", icon: () => I.check() },
  error: { label: "Failed", fg: "var(--destructive)", bg: "color-mix(in oklab, var(--destructive) 15%, transparent)", icon: () => I.alert() },
};

function Badge({ state }) {
  const s = STATE[state] || STATE.pending;
  return el("span", { style: { display: "inline-flex", alignItems: "center", gap: 5, padding: "3px 9px 3px 7px",
    borderRadius: 999, font: `600 12px ${S}`, color: s.fg, background: s.bg } }, s.icon(), s.label);
}

export function OutboxView(props) {
  const { items = DEFAULT_ITEMS, filter: filterProp, onFilterChange, onRetry, onRemove, onOpen, onSyncNow } = props;
  const [innerFilter, setInnerFilter] = useState(filterProp ?? "all");
  const filter = filterProp ?? innerFilter;
  const setFilter = (f) => { if (filterProp == null) setInnerFilter(f); onFilterChange && onFilterChange(f); };

  const pendingCount = items.filter((i) => i.state === "pending" || i.state === "syncing" || i.state === "error").length;
  const syncedCount = items.filter((i) => i.state === "synced").length;
  const list = items.filter((i) => filter === "all" ? true : filter === "pending" ? i.state !== "synced" : i.state === "synced");

  const tab = (val, label, count) => {
    const on = val === filter;
    return el("button", { type: "button", "aria-selected": on, role: "tab", onClick: () => setFilter(val), style: {
      display: "inline-flex", alignItems: "center", gap: 7, padding: "6px 13px", cursor: "pointer", border: "none",
      borderRadius: "var(--radius-md)", font: `600 13px ${S}`, background: on ? "var(--card)" : "none",
      color: on ? "var(--foreground)" : "var(--muted-foreground)", boxShadow: on ? "0 1px 2px rgba(0,0,0,.08)" : "none" } },
      label, el("span", { style: { fontVariantNumeric: "tabular-nums", font: `600 12px ${S}`,
        color: on ? "var(--muted-foreground)" : "var(--muted-foreground)" } }, count));
  };

  const row = (it) => el("div", { key: it.id, style: {
    display: "flex", gap: 13, padding: "15px 18px", borderBottom: "1px solid var(--border)", alignItems: "flex-start",
    opacity: it.state === "synced" ? 0.82 : 1 } },
    el(Favicon, { it }),
    el("div", { style: { flex: 1, minWidth: 0 } },
      // title + meta
      el("div", { style: { display: "flex", alignItems: "center", gap: 8, marginBottom: 3, flexWrap: "wrap" } },
        el("button", { type: "button", onClick: () => onOpen && onOpen(it.id), style: {
          border: "none", background: "none", padding: 0, cursor: "pointer", textAlign: "left",
          font: `600 15px var(--font-serif, Georgia, serif)`, color: "var(--foreground)", letterSpacing: "-.01em" } }, it.title),
        el(Badge, { state: it.state })),
      el("div", { style: { font: `12px ${S}`, color: "var(--muted-foreground)", marginBottom: 8 } },
        `${it.feedName} · → ${it.destination}` +
        (it.state === "synced" ? ` · synced ${it.syncedAt || it.savedAt}` : ` · saved ${it.savedAt}`)),
      // why line — the captured reason, always visible
      it.why ? el("div", { style: { display: "flex", gap: 8, padding: "8px 11px", borderRadius: "var(--radius-md)",
        background: "var(--muted)" } },
        el("span", { style: { color: "var(--ember-strong)", display: "flex", marginTop: 1 } }, I.quote()),
        el("p", { style: { margin: 0, font: `13px/1.45 ${S}`, color: "var(--byline, var(--foreground))" } }, it.why)) : null,
      // error reason
      it.state === "error" && it.errorReason ? el("div", { style: { marginTop: 7, font: `12px ${S}`, color: "var(--destructive)", display: "flex", alignItems: "center", gap: 6 } },
        I.alert(), it.errorReason) : null),
    // actions
    el("div", { style: { display: "flex", gap: 2, flex: "none" } },
      it.state === "error" ? el("button", { type: "button", "aria-label": "Retry", title: "Retry", onClick: () => onRetry && onRetry(it.id), style: {
        width: 30, height: 30, display: "grid", placeItems: "center", border: "none", background: "none", cursor: "pointer",
        borderRadius: "var(--radius-sm)", color: "var(--primary)" } }, I.retry()) : null,
      el("button", { type: "button", "aria-label": "Remove", title: "Remove from outbox", onClick: () => onRemove && onRemove(it.id), style: {
        width: 30, height: 30, display: "grid", placeItems: "center", border: "none", background: "none", cursor: "pointer",
        borderRadius: "var(--radius-sm)", color: "var(--muted-foreground)" } }, I.x())));

  return el("div", { style: { display: "flex", flexDirection: "column", height: "100%", boxSizing: "border-box",
    background: "var(--background)", color: "var(--foreground)", fontFamily: S } },

    el("div", { style: { padding: "18px 20px 14px", borderBottom: "1px solid var(--border)" } },
      el("div", { style: { display: "flex", alignItems: "baseline", justifyContent: "space-between" } },
        el("div", null,
          el("h1", { style: { margin: 0, font: `700 21px ${S}`, letterSpacing: "-.02em" } }, "Outbox"),
          el("p", { style: { margin: "3px 0 0", font: `13px ${S}`, color: "var(--muted-foreground)" } },
            pendingCount ? `${pendingCount} waiting to sync · ${syncedCount} synced` : "All saves synced")),
        pendingCount ? el("button", { type: "button", onClick: () => onSyncNow && onSyncNow(), style: {
          display: "flex", alignItems: "center", gap: 7, padding: "9px 15px", border: "none", cursor: "pointer",
          borderRadius: "var(--radius-md)", font: `600 13px ${S}`, background: "var(--primary)", color: "var(--primary-foreground)" } },
          I.sync(), "Sync now") : null),
      el("div", { role: "tablist", style: { display: "flex", gap: 2, marginTop: 14, padding: 3, background: "var(--muted)", borderRadius: "var(--radius-md)", width: "fit-content" } },
        tab("all", "All", items.length), tab("pending", "Pending", pendingCount), tab("synced", "Synced", syncedCount))),

    el("div", { style: { flex: 1, overflowY: "auto" } },
      list.length ? list.map(row)
        : el("div", { style: { padding: 48, textAlign: "center", font: `14px ${S}`, color: "var(--muted-foreground)" } }, "Nothing here.")));
}
