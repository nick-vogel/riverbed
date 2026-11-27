import React, { useState } from "react";

const S = "var(--font-sans)";
const SERIF = "var(--font-serif, Georgia, serif)";
const el = React.createElement;
const PAD = { condensed: "9px 16px", comfortable: "14px 18px", full: "19px 20px" };

const DEFAULT_SCOPE = {
  kind: "folder", title: "Design", unread: 87,
  children: [
    { id: "colossal", name: "Colossal", unread: 5, color: "#2E8F8A" },
    { id: "dezeen", name: "Dezeen", unread: 74, color: "#14232B" },
    { id: "sixcolors", name: "Six Colors", unread: 8, color: "#D5772C" },
  ],
};
const DEFAULT_ARTICLES = [
  { id: "a1", title: "A quiet argument for slower software", excerpt: "The tools that last are the ones that get out of the way — a look at longevity, restraint, and the cost of the feature treadmill.", feedName: "Six Colors", feedColor: "#D5772C", author: "Jason Snell", time: "2h", readMins: 6, read: false, starred: true, thumb: true },
  { id: "a2", title: "Casting bronze in a Kyoto foundry", excerpt: "Photographs from a week spent with a family workshop that has cast temple bells the same way for four generations.", feedName: "Colossal", feedColor: "#2E8F8A", author: "Grace Ebert", time: "5h", readMins: 4, read: false, starred: false, thumb: true },
  { id: "a3", title: "Dezeen Awards 2026 shortlist announced", feedName: "Dezeen", feedColor: "#14232B", author: "Tom Ravenscroft", time: "6h", readMins: 3, read: false, starred: false },
  { id: "a4", title: "The grid is a suggestion", excerpt: "Why the most memorable editorial layouts break the very system that makes them legible — and how to know when you've earned it.", feedName: "Colossal", feedColor: "#2E8F8A", author: "Kate Mothes", time: "9h", readMins: 8, read: true, starred: false, thumb: true },
  { id: "a5", title: "A short note on typographic color", feedName: "Six Colors", feedColor: "#D5772C", author: "Dan Moren", time: "1d", readMins: 2, read: true, starred: false },
  { id: "a6", title: "Concrete, softened: three houses that get it right", excerpt: "Brutalism doesn't have to be cold. A tour of residential projects using board-formed concrete against warm interiors.", feedName: "Dezeen", feedColor: "#14232B", author: "Amy Frearson", time: "1d", readMins: 7, read: true, starred: true, thumb: true },
];

function icon(paths, extra) {
  return el("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round", style: { flex: "none" }, ...extra },
    ...(Array.isArray(paths) ? paths : [paths]).map((d, i) => el("path", { key: i, d })));
}
const starPath = "M12 2l3 6.5 7 .8-5 4.7 1.3 6.9L12 17.5 5.4 21l1.3-6.9-5-4.7 7-.8z";

function Favicon({ a, size = 18 }) {
  const base = { width: size, height: size, borderRadius: 4, flex: "none", display: "grid", placeItems: "center", overflow: "hidden" };
  if (a.favicon) return el("img", { src: a.favicon, alt: "", width: size, height: size, style: { ...base, objectFit: "cover" } });
  return el("span", { "aria-hidden": true, style: { ...base, background: a.feedColor || "var(--muted-foreground)",
    color: "#fff", font: `700 ${Math.round(size * 0.52)}px ${S}`, lineHeight: 1 } },
    a.feedName.replace(/^the\s+/i, "").charAt(0).toUpperCase());
}

export function FolderReadingView(props) {
  const {
    scope = DEFAULT_SCOPE, articles = DEFAULT_ARTICLES, density = "comfortable",
    unreadOnly: unreadProp, activeId, onOpen, onToggleStar, onToggleRead, onUnreadOnlyChange, onFilterChild, actions,
  } = props;

  const [innerUnread, setInnerUnread] = useState(unreadProp ?? false);
  const unreadOnly = unreadProp ?? innerUnread;
  const setUnread = (v) => { if (unreadProp == null) setInnerUnread(v); onUnreadOnlyChange && onUnreadOnlyChange(v); };
  const [activeChild, setActiveChild] = useState(null);

  let list = unreadOnly ? articles.filter((a) => !a.read) : articles;
  if (activeChild) list = list.filter((a) => a.feedName === scope.children?.find((c) => c.id === activeChild)?.name);

  const pad = PAD[density] || PAD.comfortable;
  const showExcerpt = density !== "condensed";

  const row = (a) => {
    const isActive = a.id === activeId;
    return el("article", { key: a.id, onClick: () => onOpen && onOpen(a.id), style: {
      display: "flex", gap: 14, padding: pad, borderBottom: "1px solid var(--border)", cursor: "pointer",
      background: isActive ? "var(--accent)" : "transparent", position: "relative", alignItems: "flex-start" },
      onMouseEnter: (e) => { if (!isActive) e.currentTarget.style.background = "var(--muted)"; },
      onMouseLeave: (e) => { if (!isActive) e.currentTarget.style.background = "transparent"; } },

      // unread dot rail
      el("span", { "aria-hidden": true, style: { flex: "none", width: 8, marginTop: 7, display: "flex", justifyContent: "center" } },
        !a.read ? el("span", { style: { width: 8, height: 8, borderRadius: 999, background: "var(--primary)" } }) : null),

      el("div", { style: { flex: 1, minWidth: 0 } },
        // meta line
        el("div", { style: { display: "flex", alignItems: "center", gap: 7, marginBottom: 4, flexWrap: "wrap" } },
          el(Favicon, { a }),
          el("span", { style: { font: `600 12px ${S}`, color: "var(--foreground)" } }, a.feedName),
          a.author ? el("span", { style: { font: `12px ${S}`, color: "var(--byline, var(--muted-foreground))" } }, "· " + a.author) : null,
          el("span", { style: { marginLeft: "auto", display: "flex", alignItems: "center", gap: 10, font: `12px ${S}`, color: "var(--muted-foreground)" } },
            a.readMins ? `${a.readMins} min` : null,
            a.time ? el("span", null, a.time) : null)),
        // title — serif reading face
        el("h3", { style: { margin: 0, font: `${a.read ? 400 : 600} ${density === "full" ? 19 : 17}px/1.3 ${SERIF}`,
          color: a.read ? "var(--muted-foreground)" : "var(--foreground)", letterSpacing: "-.01em" } }, a.title),
        // excerpt — only if present AND density allows; row height follows content, no fixed reservation
        showExcerpt && a.excerpt ? el("p", { style: { margin: "5px 0 0", font: `14px/1.5 ${SERIF}`,
          color: "var(--muted-foreground)", display: "-webkit-box", WebkitLineClamp: density === "full" ? 3 : 2,
          WebkitBoxOrient: "vertical", overflow: "hidden" } }, a.excerpt) : null),

      // star
      el("button", { type: "button", "aria-label": a.starred ? "Unstar" : "Star", onClick: (ev) => { ev.stopPropagation(); onToggleStar && onToggleStar(a.id); }, style: {
        flex: "none", width: 28, height: 28, display: "grid", placeItems: "center", border: "none", background: "none",
        cursor: "pointer", borderRadius: "var(--radius-sm)", color: a.starred ? "var(--ember-strong)" : "var(--muted-foreground)" } },
        el("svg", { width: 16, height: 16, viewBox: "0 0 24 24", fill: a.starred ? "currentColor" : "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinejoin: "round" },
          el("path", { d: starPath }))));
  };

  const chip = (c, active) => el("button", { key: c.id, type: "button", "aria-pressed": active,
    onClick: () => { const next = active ? null : c.id; setActiveChild(next); onFilterChild && onFilterChild(c.id); }, style: {
      display: "inline-flex", alignItems: "center", gap: 7, padding: "5px 11px 5px 8px", cursor: "pointer",
      border: `1px solid ${active ? "var(--primary)" : "var(--border)"}`, borderRadius: 999,
      background: active ? "var(--accent)" : "var(--card)", font: `600 12px ${S}`, color: "var(--foreground)" } },
    el("span", { style: { width: 14, height: 14, borderRadius: 4, background: c.color || "var(--muted-foreground)", color: "#fff", display: "grid", placeItems: "center", font: `700 8px ${S}` } },
      c.name.replace(/^the\s+/i, "").charAt(0).toUpperCase()),
    c.name,
    el("span", { style: { fontVariantNumeric: "tabular-nums", color: "var(--muted-foreground)" } }, c.unread));

  return el("div", { style: { display: "flex", flexDirection: "column", height: "100%", boxSizing: "border-box",
    background: "var(--background)", color: "var(--foreground)", fontFamily: S } },

    // header
    el("div", { style: { padding: "16px 18px 12px", borderBottom: "1px solid var(--border)" } },
      el("div", { style: { display: "flex", alignItems: "center", gap: 11 } },
        scope.kind === "feed"
          ? el("span", { style: { width: 26, height: 26, flex: "none", borderRadius: 6, background: scope.color || "var(--primary)",
              color: "#fff", display: "grid", placeItems: "center", font: `700 14px ${S}` } }, scope.title.charAt(0))
          : null,
        el("h1", { style: { margin: 0, font: `700 22px ${S}`, letterSpacing: "-.02em" } }, scope.title),
        typeof scope.unread === "number" ? el("span", { style: {
          font: `600 13px ${S}`, fontVariantNumeric: "tabular-nums", color: "var(--primary)", background: "var(--accent)",
          padding: "3px 10px", borderRadius: 999 } }, `${scope.unread} unread`) : null,
        el("div", { style: { marginLeft: "auto", display: "flex", alignItems: "center", gap: 10 } },
          el("label", { style: { display: "inline-flex", alignItems: "center", gap: 7, cursor: "pointer", font: `600 13px ${S}`, color: "var(--muted-foreground)" } },
            el("input", { type: "checkbox", checked: unreadOnly, onChange: (e) => setUnread(e.target.checked), style: { width: 15, height: 15, accentColor: "var(--primary)", cursor: "pointer" } }),
            "Unread only"),
          actions || null)),

      // per-feed breakdown chips (folder scope only)
      scope.kind === "folder" && scope.children?.length
        ? el("div", { style: { display: "flex", flexWrap: "wrap", gap: 8, marginTop: 13 } },
            scope.children.map((c) => chip(c, activeChild === c.id)))
        : null),

    // list — rows size to content
    el("div", { style: { flex: 1, overflowY: "auto" } },
      list.length ? list.map(row)
        : el("div", { style: { padding: 48, textAlign: "center", font: `14px ${S}`, color: "var(--muted-foreground)" } }, "Nothing unread here.")));
}
