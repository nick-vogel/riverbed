import React, { useState } from "react";

const DENSITY = { condensed: 6, comfortable: 11, full: 16 };

const DEFAULT_SMART = [
  { id: "today", label: "Today", count: 44, icon: "today" },
  { id: "unread", label: "All Unread", count: 103, icon: "unread" },
  { id: "starred", label: "Starred", count: 12, icon: "starred" },
];

const DEFAULT_FOLDERS = [
  { id: "f-news", name: "News & Politics", defaultOpen: true, feeds: [
    { id: "daring", name: "Daring Fireball", unread: 3, color: "#14232B" },
    { id: "pluralistic", name: "Pluralistic", unread: 12, color: "#B4402E" },
    { id: "atlantic", name: "The Atlantic", unread: 0, color: "#0E4D6E" },
  ]},
  { id: "f-design", name: "Design", defaultOpen: true, feeds: [
    { id: "colossal", name: "Colossal", unread: 5, color: "#2E8F8A" },
    { id: "dezeen", name: "Dezeen", unread: 74, color: "#14232B" },
    { id: "sixcolors", name: "Six Colors", unread: 8, color: "#D5772C" },
  ]},
  { id: "f-tech", name: "Tech", defaultOpen: false, feeds: [
    { id: "kottke", name: "kottke.org", unread: 1, color: "#B99A46" },
    { id: "macstories", name: "MacStories", unread: 31, color: "#6B8CAE" },
    { id: "verge", name: "The Verge", unread: 0, color: "#A85517" },
  ]},
];

const svg = (extra, ...kids) => React.createElement("svg", {
  width: 17, height: 17, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
  strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round", style: { flex: "none" }, ...extra }, ...kids);

const ICONS = {
  today: () => svg({}, React.createElement("circle", { cx: 12, cy: 12, r: 4 }),
    React.createElement("path", { d: "M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" })),
  unread: () => svg({}, React.createElement("circle", { cx: 12, cy: 12, r: 7, fill: "currentColor", stroke: "none" })),
  starred: () => svg({}, React.createElement("polygon", { points: "12 2 15 8.5 22 9.3 17 14 18.3 21 12 17.5 5.7 21 7 14 2 9.3 9 8.5" })),
  recent: () => svg({}, React.createElement("circle", { cx: 12, cy: 12, r: 9 }),
    React.createElement("polyline", { points: "12 7 12 12 15.5 14" })),
  outbox: () => svg({}, React.createElement("path", { d: "M4 14v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" }),
    React.createElement("polyline", { points: "8 8 12 4 16 8" }), React.createElement("line", { x1: 12, y1: 4, x2: 12, y2: 15 })),
  add: () => svg({}, React.createElement("line", { x1: 12, y1: 5, x2: 12, y2: 19 }), React.createElement("line", { x1: 5, y1: 12, x2: 19, y2: 12 })),
  manage: () => svg({}, React.createElement("line", { x1: 4, y1: 6, x2: 20, y2: 6 }), React.createElement("line", { x1: 4, y1: 12, x2: 20, y2: 12 }),
    React.createElement("line", { x1: 4, y1: 18, x2: 20, y2: 18 }), React.createElement("circle", { cx: 9, cy: 6, r: 2, fill: "var(--sidebar)" }),
    React.createElement("circle", { cx: 15, cy: 12, r: 2, fill: "var(--sidebar)" }), React.createElement("circle", { cx: 8, cy: 18, r: 2, fill: "var(--sidebar)" })),
  settings: () => svg({}, React.createElement("circle", { cx: 12, cy: 12, r: 3 }),
    React.createElement("path", { d: "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" })),
  folder: () => svg({}, React.createElement("path", { d: "M3 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" })),
  expand: () => svg({ width: 18, height: 18 }, React.createElement("rect", { x: 3, y: 4, width: 18, height: 16, rx: 2 }), React.createElement("line", { x1: 9, y1: 4, x2: 9, y2: 20 })),
};

function Chevron({ open }) {
  return React.createElement("svg", { width: 12, height: 12, viewBox: "0 0 24 24", fill: "none",
    style: { transform: open ? "rotate(90deg)" : "none", transition: "transform .15s ease", flex: "none" },
    stroke: "currentColor", strokeWidth: 2.5, strokeLinecap: "round", strokeLinejoin: "round" },
    React.createElement("polyline", { points: "9 18 15 12 9 6" }));
}

function Favicon({ feed, size }) {
  const s = { width: size, height: size, borderRadius: size >= 20 ? 5 : 4, flex: "none",
    display: "grid", placeItems: "center", overflow: "hidden" };
  if (feed.favicon)
    return React.createElement("img", { src: feed.favicon, alt: "", width: size, height: size, style: { ...s, objectFit: "cover" } });
  return React.createElement("span", { "aria-hidden": true,
    style: { ...s, background: feed.color || "var(--muted-foreground)", color: "#fff",
      fontSize: Math.round(size * 0.56), fontWeight: 700, lineHeight: 1, fontFamily: "var(--font-sans)" } },
    feed.name.replace(/^the\s+/i, "").charAt(0).toUpperCase());
}

function Count({ value, active, ember }) {
  if (!value) return null;
  return React.createElement("span", {
    style: { marginLeft: "auto", fontSize: 12, fontVariantNumeric: "tabular-nums", fontWeight: 600, flex: "none",
      color: ember ? "var(--ember-foreground)" : active ? "var(--sidebar-primary)" : "var(--muted-foreground)",
      background: ember ? "var(--ember-strong)" : "none", padding: ember ? "1px 7px" : "0 0 0 8px",
      borderRadius: ember ? 999 : 0 } },
    value > 999 ? (value / 1000).toFixed(1).replace(/\.0$/, "") + "k" : value);
}

export function Sidebar(props) {
  const {
    accountName = "Nick's Riverbed",
    smartFeeds = DEFAULT_SMART,
    folders = DEFAULT_FOLDERS,
    recentlyRead = 18,
    outboxPending = 3,
    activeId,
    density: densityProp,
    collapsed = false,
    showDensitySwitch = true,
    onSelect,
    onDensityChange,
    onToggleCollapse,
    onAddFeed,
    onManageFeeds,
    onSettings,
  } = props;

  const [innerActive, setInnerActive] = useState("colossal");
  const active = activeId ?? innerActive;
  const [innerDensity, setInnerDensity] = useState("comfortable");
  const density = densityProp ?? innerDensity;
  const pad = DENSITY[density] ?? DENSITY.comfortable;
  const [open, setOpen] = useState(() => {
    const m = {};
    folders.forEach((f) => (m[f.id] = f.defaultOpen !== false));
    return m;
  });

  const select = (id) => { if (activeId == null) setInnerActive(id); onSelect && onSelect(id); };
  const setDensity = (d) => { if (densityProp == null) setInnerDensity(d); onDensityChange && onDensityChange(d); };

  const rail = collapsed ? 60 : 272;
  const rowBase = {
    display: "flex", alignItems: "center", gap: 10, width: "100%", position: "relative",
    padding: `${pad}px ${collapsed ? 0 : 10}px`, justifyContent: collapsed ? "center" : "flex-start",
    border: "none", background: "none", cursor: "pointer", textAlign: "left",
    borderRadius: "var(--radius-md)", color: "var(--sidebar-foreground)",
    fontFamily: "var(--font-sans)", fontSize: 14, lineHeight: 1.2, appearance: "none", transition: "background .12s ease",
  };
  const label = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };
  const hover = (on) => ({
    onMouseEnter: (e) => { if (!on) e.currentTarget.style.background = "var(--sidebar-accent)"; },
    onMouseLeave: (e) => { if (!on) e.currentTarget.style.background = "none"; },
  });

  const Row = (o) => {
    const isActive = o.id === active;
    const style = { ...rowBase, ...(o.style || {}) };
    if (isActive) { style.background = "var(--sidebar-accent)"; style.fontWeight = 600; }
    const current = isActive
      ? React.createElement("span", { "aria-hidden": true, style: {
          position: "absolute", left: 0, top: 4, bottom: 4, width: 3, borderRadius: 3,
          background: "linear-gradient(to bottom, var(--sidebar-primary) 0%, var(--sidebar-primary) 45%, var(--ember) 100%)" } })
      : null;
    return React.createElement("button", {
      key: o.id, type: "button", "aria-current": isActive ? "true" : undefined,
      title: collapsed ? o.title : undefined, onClick: () => select(o.id), style, ...hover(isActive),
    }, current, o.children);
  };

  const glyph = (name, color) => React.createElement("span", {
    key: "i", style: { color: color || "var(--muted-foreground)", display: "flex" } }, ICONS[name]());

  const sectionLabel = collapsed ? () => null : (t) =>
    React.createElement("div", { style: {
      fontSize: 11, fontWeight: 700, letterSpacing: ".06em", textTransform: "uppercase",
      color: "var(--muted-foreground)", padding: "0 12px", margin: "14px 0 4px" } }, t);

  const iconBtn = (name, aria, onClick, big) => React.createElement("button", {
    type: "button", "aria-label": aria, title: aria, onClick, style: {
      flex: collapsed ? "none" : 1, width: collapsed ? 40 : "auto", height: 34, display: "grid", placeItems: "center",
      border: "none", background: "none", cursor: "pointer", borderRadius: "var(--radius-sm)", color: "var(--muted-foreground)" },
    ...hover(false) }, ICONS[name]());

  return React.createElement("nav", {
    "aria-label": "Feeds",
    style: {
      width: rail, minWidth: rail, height: "100%", boxSizing: "border-box",
      background: "var(--sidebar)", color: "var(--sidebar-foreground)",
      borderRight: "1px solid var(--sidebar-border)", display: "flex", flexDirection: "column",
      fontFamily: "var(--font-sans)", transition: "width .18s ease", overflow: "hidden",
    },
  },
    // header — logo + account + collapse toggle (beside the logo, not under it)
    React.createElement("div", { style: {
      display: "flex", alignItems: "center", gap: 8, padding: "12px 12px 10px", borderBottom: "1px solid var(--sidebar-border)" } },
      React.createElement("div", { style: {
        width: 26, height: 26, flex: "none", borderRadius: 7, display: "grid", placeItems: "center",
        background: "var(--sidebar-primary)", color: "var(--sidebar-primary-foreground)", fontWeight: 800, fontSize: 14 } }, "R"),
      collapsed ? null : React.createElement("span", { style: { fontWeight: 650, fontSize: 14, ...label, flex: 1 } }, accountName),
      collapsed ? null : React.createElement("button", {
        type: "button", "aria-label": "Collapse sidebar", title: "Collapse sidebar",
        onClick: () => onToggleCollapse && onToggleCollapse(), style: {
          flex: "none", width: 28, height: 28, display: "grid", placeItems: "center", border: "none",
          background: "none", cursor: "pointer", borderRadius: "var(--radius-sm)", color: "var(--muted-foreground)" },
        ...hover(false) }, ICONS.expand())),

    // scroll body
    React.createElement("div", { style: { flex: 1, overflowY: "auto", padding: "0 8px 8px" } },
      sectionLabel("Smart Feeds"),
      smartFeeds.map((sf) => Row({
        id: sf.id, title: sf.label,
        children: [
          glyph(sf.icon, sf.id === active ? "var(--sidebar-primary)" : "var(--muted-foreground)"),
          collapsed ? null : React.createElement("span", { key: "l", style: label }, sf.label),
          collapsed ? null : React.createElement(Count, { key: "c", value: sf.count, active: sf.id === active }),
        ],
      })),

      sectionLabel("Library"),
      Row({ id: "recent", title: "Recently Read", children: [
        glyph("recent", "recent" === active ? "var(--sidebar-primary)" : "var(--muted-foreground)"),
        collapsed ? null : React.createElement("span", { key: "l", style: label }, "Recently Read"),
        collapsed ? null : React.createElement(Count, { key: "c", value: recentlyRead, active: "recent" === active }),
      ]}),
      Row({ id: "outbox", title: "Outbox", children: [
        glyph("outbox", "var(--ember-strong)"),
        collapsed ? null : React.createElement("span", { key: "l", style: label }, "Outbox"),
        collapsed ? null : React.createElement(Count, { key: "c", value: outboxPending, ember: true }),
      ]}),

      sectionLabel("Feeds"),
      folders.map((folder) => {
        const isOpen = open[folder.id];
        const folderUnread = folder.feeds.reduce((n, f) => n + (f.unread || 0), 0);
        return React.createElement(React.Fragment, { key: folder.id },
          React.createElement("button", { type: "button", "aria-expanded": isOpen, title: collapsed ? folder.name : undefined,
            onClick: () => setOpen((s) => ({ ...s, [folder.id]: !s[folder.id] })),
            style: { ...rowBase, color: "var(--sidebar-foreground)" }, ...hover(false) },
            React.createElement("span", { style: { color: "var(--muted-foreground)", display: "flex" } },
              collapsed ? ICONS.folder() : React.createElement(Chevron, { open: isOpen })),
            collapsed ? null : React.createElement("span", { style: { ...label, fontWeight: 600, fontSize: 13 } }, folder.name),
            collapsed ? null : React.createElement(Count, { value: folderUnread, active: false })),
          (isOpen || collapsed) && folder.feeds.map((feed) => Row({
            id: feed.id, title: feed.name, style: collapsed ? {} : { paddingLeft: 26 },
            children: [
              React.createElement(Favicon, { key: "f", feed, size: 18 }),
              collapsed ? null : React.createElement("span", { key: "l", style: {
                ...label, color: feed.unread ? "var(--sidebar-foreground)" : "var(--muted-foreground)" } }, feed.name),
              collapsed ? null : React.createElement(Count, { key: "c", value: feed.unread, active: feed.id === active }),
            ],
          })));
      })),

    // footer — primary actions + collapse + density
    React.createElement("div", { style: { borderTop: "1px solid var(--sidebar-border)", padding: 8, display: "flex", flexDirection: "column", gap: 8 } },
      // Add Feed — primary
      React.createElement("button", { type: "button", onClick: () => onAddFeed && onAddFeed(),
        title: "Add Feed", style: {
          display: "flex", alignItems: "center", justifyContent: "center", gap: 8, height: 36, width: "100%",
          border: "none", cursor: "pointer", borderRadius: "var(--radius-md)", fontFamily: "var(--font-sans)",
          fontSize: 14, fontWeight: 600, background: "var(--sidebar-primary)", color: "var(--sidebar-primary-foreground)" },
        onMouseEnter: (e) => (e.currentTarget.style.filter = "brightness(1.08)"),
        onMouseLeave: (e) => (e.currentTarget.style.filter = "none") },
        ICONS.add(), collapsed ? null : "Add Feed"),
      // action row: Manage · Settings · Collapse
      React.createElement("div", { style: { display: "flex", flexDirection: collapsed ? "column" : "row", gap: 4 } },
        iconBtn("manage", "Manage Feeds", () => onManageFeeds && onManageFeeds()),
        iconBtn("settings", "Settings", () => onSettings && onSettings()),
        collapsed ? iconBtn("expand", "Expand sidebar", () => onToggleCollapse && onToggleCollapse()) : null),
      // density switcher
      showDensitySwitch && !collapsed ? React.createElement("div", { style: { display: "flex", gap: 4 } },
        ["condensed", "comfortable", "full"].map((d) => {
          const on = d === density;
          return React.createElement("button", { key: d, type: "button", "aria-pressed": on,
            onClick: () => setDensity(d), title: d[0].toUpperCase() + d.slice(1), style: {
              flex: 1, display: "grid", placeItems: "center", padding: "6px 0", border: "none", cursor: "pointer",
              borderRadius: "var(--radius-sm)", background: on ? "var(--sidebar-accent)" : "none",
              color: on ? "var(--sidebar-primary)" : "var(--muted-foreground)" }, ...hover(on) },
            React.createElement("svg", { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none",
              stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" },
              ...(d === "condensed" ? [5, 9, 13, 17, 21] : d === "comfortable" ? [6, 12, 18] : [7, 14])
                .map((y, i) => React.createElement("line", { key: i, x1: 4, y1: y, x2: 20, y2: y }))));
        })) : null),
  );
}
