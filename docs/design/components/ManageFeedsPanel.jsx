import React, { useState } from "react";

const S = "var(--font-sans)";
const el = React.createElement;

const DEFAULT_FOLDERS = [
  { id: "f-news", name: "News & Politics" },
  { id: "f-design", name: "Design" },
  { id: "f-tech", name: "Tech" },
];
const DEFAULT_FEEDS = [
  { id: "daring", name: "Daring Fireball", siteUrl: "daringfireball.net", folderId: "f-news", unread: 3, lastRefreshed: "18m ago", cadence: "~6/wk", color: "#14232B", status: "ok" },
  { id: "pluralistic", name: "Pluralistic", siteUrl: "pluralistic.net", folderId: "f-news", unread: 12, lastRefreshed: "1h ago", cadence: "~7/wk", color: "#B4402E", status: "ok" },
  { id: "atlantic", name: "The Atlantic", siteUrl: "theatlantic.com", folderId: "f-news", unread: 0, lastRefreshed: "3h ago", cadence: "~30/wk", color: "#0E4D6E", status: "error" },
  { id: "colossal", name: "Colossal", siteUrl: "thisiscolossal.com", folderId: "f-design", unread: 5, lastRefreshed: "42m ago", cadence: "~9/wk", color: "#2E8F8A", status: "ok" },
  { id: "dezeen", name: "Dezeen", siteUrl: "dezeen.com", folderId: "f-design", unread: 74, lastRefreshed: "6m ago", cadence: "~40/wk", color: "#14232B", status: "refreshing" },
  { id: "sixcolors", name: "Six Colors", siteUrl: "sixcolors.com", folderId: "f-design", unread: 8, lastRefreshed: "1h ago", cadence: "~10/wk", color: "#D5772C", status: "ok" },
  { id: "kottke", name: "kottke.org", siteUrl: "kottke.org", folderId: "f-tech", unread: 1, lastRefreshed: "22m ago", cadence: "~14/wk", color: "#B99A46", status: "ok" },
  { id: "macstories", name: "MacStories", siteUrl: "macstories.net", folderId: "f-tech", unread: 31, lastRefreshed: "9m ago", cadence: "~18/wk", color: "#6B8CAE", status: "ok" },
  { id: "craigmod", name: "Craig Mod — Roden", siteUrl: "craigmod.com", folderId: null, unread: 2, lastRefreshed: "2d ago", cadence: "~2/wk", color: "#2E8F8A", status: "ok" },
];

function icon(paths, extra) {
  return el("svg", { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round", style: { flex: "none" }, ...extra },
    ...(Array.isArray(paths) ? paths : [paths]).map((d, i) => el("path", { key: i, d })));
}
const I = {
  search: () => icon(["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "M21 21l-4.3-4.3"]),
  rename: () => icon(["M12 20h9", "M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"]),
  move: () => icon(["M3 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"]),
  refresh: () => icon(["M21 12a9 9 0 1 1-3-6.7", "M21 3v5h-5"]),
  trash: () => icon(["M3 6h18", "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2", "M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"]),
  chevron: () => icon("M6 9l6 6 6-6"),
  alert: () => icon(["M12 9v4", "M12 17h.01", "M10.3 3.9L2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"]),
};

function Favicon({ feed, size = 22 }) {
  const base = { width: size, height: size, borderRadius: 5, flex: "none", display: "grid", placeItems: "center", overflow: "hidden" };
  if (feed.favicon) return el("img", { src: feed.favicon, alt: "", width: size, height: size, style: { ...base, objectFit: "cover" } });
  return el("span", { "aria-hidden": true, style: { ...base, background: feed.color || "var(--muted-foreground)",
    color: "#fff", font: `700 ${Math.round(size * 0.5)}px ${S}`, lineHeight: 1 } },
    feed.name.replace(/^the\s+/i, "").charAt(0).toUpperCase());
}

function Select({ value, onChange, children, ...rest }) {
  return el("div", { style: { position: "relative", display: "inline-flex" } },
    el("select", { value, onChange, style: {
      appearance: "none", font: `13px ${S}`, color: "var(--foreground)", background: "var(--card)",
      border: "1px solid var(--input)", borderRadius: "var(--radius-md)", padding: "6px 28px 6px 10px", cursor: "pointer" }, ...rest }, children),
    el("span", { style: { position: "absolute", right: 9, top: "50%", transform: "translateY(-50%)", pointerEvents: "none", color: "var(--muted-foreground)", display: "flex" } }, I.chevron()));
}

function IconBtn({ label, danger, onClick, children }) {
  return el("button", { type: "button", "aria-label": label, title: label, onClick, style: {
    width: 30, height: 30, display: "grid", placeItems: "center", border: "none", background: "none",
    cursor: "pointer", borderRadius: "var(--radius-sm)", color: danger ? "var(--destructive)" : "var(--muted-foreground)" },
    onMouseEnter: (e) => { e.currentTarget.style.background = "var(--accent)"; if (!danger) e.currentTarget.style.color = "var(--foreground)"; },
    onMouseLeave: (e) => { e.currentTarget.style.background = "none"; if (!danger) e.currentTarget.style.color = "var(--muted-foreground)"; } },
    children);
}

function statusDot(status) {
  if (status === "refreshing") return el("span", { title: "Refreshing…", style: { display: "inline-flex", color: "var(--primary)" } }, I.refresh());
  if (status === "error") return el("span", { title: "Last refresh failed", style: { display: "inline-flex", color: "var(--destructive)" } }, I.alert());
  return null;
}

export function ManageFeedsPanel(props) {
  const {
    feeds = DEFAULT_FEEDS, folders = DEFAULT_FOLDERS,
    query: queryProp, groupBy: groupByProp, selected: selectedProp,
    onQueryChange, onGroupByChange, onSelectChange,
    onRename, onMove, onRefresh, onUnsubscribe, onRefreshAll, onBulkMove, onBulkUnsubscribe,
  } = props;

  const [innerQuery, setInnerQuery] = useState(queryProp ?? "");
  const query = queryProp ?? innerQuery;
  const setQuery = (v) => { if (queryProp == null) setInnerQuery(v); onQueryChange && onQueryChange(v); };

  const [innerGroup, setInnerGroup] = useState(groupByProp ?? "folder");
  const groupBy = groupByProp ?? innerGroup;
  const setGroupBy = (g) => { if (groupByProp == null) setInnerGroup(g); onGroupByChange && onGroupByChange(g); };

  const [innerSel, setInnerSel] = useState(selectedProp ?? []);
  const selected = selectedProp ?? innerSel;
  const setSel = (ids) => { if (selectedProp == null) setInnerSel(ids); onSelectChange && onSelectChange(ids); };
  const toggle = (id) => setSel(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);

  const folderName = (fid) => folders.find((f) => f.id === fid)?.name ?? "Top level";
  const q = query.trim().toLowerCase();
  const visible = feeds.filter((f) => !q || f.name.toLowerCase().includes(q) || (f.siteUrl || "").toLowerCase().includes(q));

  const feedRow = (f) => {
    const isSel = selected.includes(f.id);
    return el("div", { key: f.id, style: {
      display: "grid", gridTemplateColumns: "22px 22px 1fr auto auto auto", alignItems: "center", gap: 12,
      padding: "10px 14px", borderTop: "1px solid var(--border)", background: isSel ? "var(--accent)" : "transparent" },
      onMouseEnter: (e) => { if (!isSel) e.currentTarget.style.background = "var(--muted)"; },
      onMouseLeave: (e) => { if (!isSel) e.currentTarget.style.background = "transparent"; } },

      el("input", { type: "checkbox", checked: isSel, onChange: () => toggle(f.id), "aria-label": `Select ${f.name}`,
        style: { width: 16, height: 16, accentColor: "var(--primary)", cursor: "pointer" } }),
      el(Favicon, { feed: f }),
      el("div", { style: { minWidth: 0 } },
        el("div", { style: { display: "flex", alignItems: "center", gap: 7 } },
          el("span", { style: { font: `600 14px ${S}`, color: "var(--foreground)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } }, f.name),
          statusDot(f.status)),
        el("div", { style: { font: `12px ${S}`, color: "var(--muted-foreground)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } },
          `${f.siteUrl || ""}${f.cadence ? " · " + f.cadence : ""}${f.lastRefreshed ? " · updated " + f.lastRefreshed : ""}`)),

      // move dropdown (per-feed folder membership)
      el(Select, { value: f.folderId ?? "__none", "aria-label": `Move ${f.name}`,
        onChange: (e) => { const v = e.target.value === "__none" ? null : e.target.value; onMove && onMove(f.id, v); } },
        el("option", { value: "__none" }, "Top level"),
        el("optgroup", { label: "Folders" }, folders.map((fo) => el("option", { key: fo.id, value: fo.id }, fo.name)))),

      el("span", { style: { font: `600 13px ${S}`, fontVariantNumeric: "tabular-nums", color: f.unread ? "var(--foreground)" : "var(--muted-foreground)", minWidth: 34, textAlign: "right" } },
        f.unread ? `${f.unread}` : "—"),

      el("div", { style: { display: "flex", gap: 2 } },
        el(IconBtn, { label: "Rename", onClick: () => onRename && onRename(f.id) }, I.rename()),
        el(IconBtn, { label: "Refresh now", onClick: () => onRefresh && onRefresh(f.id) }, I.refresh()),
        el(IconBtn, { label: "Unsubscribe", danger: true, onClick: () => onUnsubscribe && onUnsubscribe(f.id) }, I.trash())));
  };

  let body;
  if (groupBy === "flat") {
    body = [...visible].sort((a, b) => a.name.localeCompare(b.name)).map(feedRow);
  } else {
    const groups = [...folders.map((f) => ({ id: f.id, name: f.name })), { id: "__none", name: "Top level" }];
    body = groups.map((g) => {
      const rows = visible.filter((f) => (g.id === "__none" ? !f.folderId : f.folderId === g.id));
      if (!rows.length) return null;
      return el("div", { key: g.id },
        el("div", { style: { display: "flex", alignItems: "center", gap: 8, padding: "10px 14px 8px", background: "var(--muted)", borderTop: "1px solid var(--border)" } },
          el("span", { style: { color: "var(--muted-foreground)", display: "flex" } }, I.move()),
          el("span", { style: { font: `700 12px ${S}`, letterSpacing: ".04em", textTransform: "uppercase", color: "var(--muted-foreground)" } }, g.name),
          el("span", { style: { font: `12px ${S}`, color: "var(--muted-foreground)" } }, `· ${rows.length}`)),
        rows.map(feedRow));
    });
  }

  const seg = (val, label, active, set) => el("button", { type: "button", onClick: () => set(val), "aria-pressed": active, style: {
    padding: "6px 12px", border: "none", cursor: "pointer", font: `600 12px ${S}`, borderRadius: "var(--radius-sm)",
    background: active ? "var(--card)" : "none", color: active ? "var(--foreground)" : "var(--muted-foreground)",
    boxShadow: active ? "0 1px 2px rgba(0,0,0,.08)" : "none" } }, label);

  return el("div", { style: {
    display: "flex", flexDirection: "column", height: "100%", boxSizing: "border-box", background: "var(--background)",
    color: "var(--foreground)", fontFamily: S } },

    // header
    el("div", { style: { padding: "18px 20px 14px", borderBottom: "1px solid var(--border)" } },
      el("div", { style: { display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: 14 } },
        el("div", null,
          el("h1", { style: { margin: 0, font: `700 21px ${S}`, letterSpacing: "-.02em" } }, "Manage Feeds"),
          el("p", { style: { margin: "3px 0 0", font: `13px ${S}`, color: "var(--muted-foreground)" } },
            `${feeds.length} feeds across ${folders.length} folders`)),
        el("button", { type: "button", onClick: () => onRefreshAll && onRefreshAll(), style: {
          display: "flex", alignItems: "center", gap: 7, padding: "9px 15px", border: "1px solid var(--border)",
          background: "var(--card)", color: "var(--foreground)", cursor: "pointer", borderRadius: "var(--radius-md)", font: `600 13px ${S}` } },
          I.refresh(), "Refresh all")),

      el("div", { style: { display: "flex", alignItems: "center", gap: 10 } },
        el("div", { style: { position: "relative", flex: 1, maxWidth: 340 } },
          el("span", { style: { position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "var(--muted-foreground)", display: "flex" } }, I.search()),
          el("input", { type: "text", value: query, placeholder: "Search feeds…", onChange: (e) => setQuery(e.target.value), style: {
            width: "100%", font: `14px ${S}`, color: "var(--foreground)", background: "var(--card)", border: "1px solid var(--input)",
            borderRadius: "var(--radius-md)", padding: "9px 11px 9px 34px", boxSizing: "border-box" } })),
        el("div", { style: { display: "flex", gap: 2, padding: 3, background: "var(--muted)", borderRadius: "var(--radius-md)" } },
          seg("folder", "By folder", groupBy === "folder", setGroupBy),
          seg("flat", "A–Z", groupBy === "flat", setGroupBy)))),

    // bulk action bar (when rows selected)
    selected.length ? el("div", { style: {
      display: "flex", alignItems: "center", gap: 12, padding: "10px 20px", background: "var(--accent)", borderBottom: "1px solid var(--border)" } },
      el("span", { style: { font: `600 13px ${S}`, color: "var(--accent-foreground)" } }, `${selected.length} selected`),
      el(Select, { value: "", "aria-label": "Move selected to folder", onChange: (e) => { if (e.target.value) onBulkMove && onBulkMove(selected, e.target.value === "__none" ? null : e.target.value); } },
        el("option", { value: "" }, "Move to…"),
        el("option", { value: "__none" }, "Top level"),
        el("optgroup", { label: "Folders" }, folders.map((fo) => el("option", { key: fo.id, value: fo.id }, fo.name)))),
      el("button", { type: "button", onClick: () => onBulkUnsubscribe && onBulkUnsubscribe(selected), style: {
        display: "flex", alignItems: "center", gap: 6, marginLeft: "auto", padding: "7px 12px", border: "none", cursor: "pointer",
        borderRadius: "var(--radius-md)", font: `600 12px ${S}`, background: "none", color: "var(--destructive)" } }, I.trash(), "Unsubscribe"),
      el("button", { type: "button", onClick: () => setSel([]), style: { border: "none", background: "none", cursor: "pointer", font: `600 12px ${S}`, color: "var(--muted-foreground)" } }, "Clear")) : null,

    // list
    el("div", { style: { flex: 1, overflowY: "auto" } }, body));
}
