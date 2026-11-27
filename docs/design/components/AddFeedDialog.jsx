import React, { useState } from "react";

const S = "var(--font-sans)";
const DEFAULT_FOLDERS = [
  { id: "f-news", name: "News & Politics" },
  { id: "f-design", name: "Design" },
  { id: "f-tech", name: "Tech" },
];
const DEFAULT_FOUND = { title: "Craig Mod — Roden", siteUrl: "craigmod.com", itemsPerWeek: 2, color: "#2E8F8A" };
const DEFAULT_OPML = [
  { id: "g1", sourceName: "Newsletters", feedCount: 14, target: "__new" },
  { id: "g2", sourceName: "Design Blogs", feedCount: 9, target: "f-design" },
  { id: "g3", sourceName: "misc", feedCount: 21, target: "__none" },
];

function icon(path, extra) {
  return React.createElement("svg", { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none",
    stroke: "currentColor", strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round",
    style: { flex: "none" }, ...extra }, ...(Array.isArray(path) ? path : [path]).map((d, i) =>
      React.createElement("path", { key: i, d })));
}
const el = React.createElement;

function Field({ label, children, hint }) {
  return el("label", { style: { display: "block", marginBottom: 4 } },
    el("span", { style: { display: "block", fontSize: 12, fontWeight: 600, color: "var(--foreground)", marginBottom: 6 } }, label),
    children,
    hint ? el("span", { style: { display: "block", fontSize: 12, color: "var(--muted-foreground)", marginTop: 6 } }, hint) : null);
}

function Select({ value, onChange, children, ...rest }) {
  return el("div", { style: { position: "relative" } },
    el("select", { value, onChange, style: {
      width: "100%", appearance: "none", font: `14px ${S}`, color: "var(--foreground)",
      background: "var(--card)", border: "1px solid var(--input)", borderRadius: "var(--radius-md)",
      padding: "9px 34px 9px 11px", cursor: "pointer", boxSizing: "border-box" }, ...rest }, children),
    el("span", { style: { position: "absolute", right: 11, top: "50%", transform: "translateY(-50%)",
      pointerEvents: "none", color: "var(--muted-foreground)", display: "flex" } },
      icon("M6 9l6 6 6-6")));
}

function folderOptions(folders, includeNew) {
  const opts = [];
  if (includeNew) opts.push(el("option", { key: "__none", value: "__none" }, "— Top level (no folder) —"));
  folders.forEach((f) => opts.push(el("option", { key: f.id, value: f.id }, f.name)));
  return opts;
}

export function AddFeedDialog(props) {
  const {
    tab: tabProp, folders = DEFAULT_FOLDERS, url: urlProp,
    discovery = "found", found = DEFAULT_FOUND,
    opmlGroups: opmlProp, opmlFileName: opmlNameProp,
    onTabChange, onUrlChange, onSubscribe, onChooseOpml, onMapGroup, onImport, onCancel,
  } = props;

  const [innerTab, setInnerTab] = useState("url");
  const tab = tabProp ?? innerTab;
  const setTab = (t) => { if (tabProp == null) setInnerTab(t); onTabChange && onTabChange(t); };

  const [innerUrl, setInnerUrl] = useState(urlProp ?? "craigmod.com/roden");
  const url = urlProp ?? innerUrl;
  const [folder, setFolder] = useState(folders[1]?.id ?? "__none");

  const [innerGroups, setInnerGroups] = useState(opmlProp ?? DEFAULT_OPML);
  const groups = opmlProp ?? innerGroups;
  const opmlName = opmlNameProp ?? (opmlProp || innerGroups ? "feedly-export.opml" : null);
  const mapGroup = (id, target) => {
    if (opmlProp == null) setInnerGroups((g) => g.map((x) => (x.id === id ? { ...x, target } : x)));
    onMapGroup && onMapGroup(id, target);
  };

  const tabBtn = (t, label) => {
    const on = t === tab;
    return el("button", { type: "button", role: "tab", "aria-selected": on, onClick: () => setTab(t), style: {
      flex: 1, padding: "10px 0", border: "none", background: "none", cursor: "pointer", position: "relative",
      font: `600 13px ${S}`, color: on ? "var(--primary)" : "var(--muted-foreground)" } },
      label,
      el("span", { "aria-hidden": true, style: { position: "absolute", left: 12, right: 12, bottom: -1, height: 2,
        borderRadius: 2, background: on ? "var(--primary)" : "transparent" } }));
  };

  const btn = (kind) => ({
    padding: "9px 16px", border: "none", cursor: "pointer", borderRadius: "var(--radius-md)",
    font: `600 13px ${S}`,
    ...(kind === "primary"
      ? { background: "var(--primary)", color: "var(--primary-foreground)" }
      : { background: "none", color: "var(--muted-foreground)" }),
  });

  // ---- URL path ----
  const urlPane = el("div", null,
    el(Field, { label: "Feed or site URL", hint: "Paste a site URL and Riverbed finds the feed." },
      el("div", { style: { display: "flex", gap: 8 } },
        el("input", { type: "text", value: url, placeholder: "https://example.com",
          onChange: (e) => { if (urlProp == null) setInnerUrl(e.target.value); onUrlChange && onUrlChange(e.target.value); },
          style: { flex: 1, font: `14px ${S}`, color: "var(--foreground)", background: "var(--card)",
            border: "1px solid var(--input)", borderRadius: "var(--radius-md)", padding: "9px 11px", boxSizing: "border-box" } }))),

    // discovery preview
    discovery === "found" ? el("div", { style: {
      display: "flex", alignItems: "center", gap: 11, margin: "14px 0", padding: 12,
      border: "1px solid var(--border)", borderRadius: "var(--radius-md)", background: "var(--muted)" } },
      el("span", { style: { width: 30, height: 30, flex: "none", borderRadius: 7, background: found.color || "var(--primary)",
        color: "#fff", display: "grid", placeItems: "center", font: `700 15px ${S}` } }, (found.title || "?").charAt(0)),
      el("div", { style: { minWidth: 0 } },
        el("div", { style: { font: `600 14px ${S}`, color: "var(--foreground)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } }, found.title),
        el("div", { style: { font: `12px ${S}`, color: "var(--muted-foreground)" } },
          found.siteUrl + (found.itemsPerWeek ? ` · ~${found.itemsPerWeek} posts/wk` : ""))),
      el("span", { style: { marginLeft: "auto", display: "flex", alignItems: "center", gap: 5, color: "var(--success)", font: `600 12px ${S}` } },
        icon("M20 6L9 17l-5-5"), "Feed found"))
    : discovery === "loading" ? el("div", { style: { margin: "14px 0", padding: 12, font: `13px ${S}`, color: "var(--muted-foreground)" } }, "Resolving feed…")
    : discovery === "error" ? el("div", { style: { margin: "14px 0", padding: 12, border: "1px solid var(--destructive)", borderRadius: "var(--radius-md)", font: `13px ${S}`, color: "var(--destructive)", background: "var(--muted)" } }, "No feed found at that URL.")
    : el("div", { style: { height: 14 } }),

    el(Field, { label: "Add to folder" },
      el(Select, { value: folder, onChange: (e) => setFolder(e.target.value) }, folderOptions(folders, true))));

  // ---- OPML path ----
  const dropZone = el("button", { type: "button", onClick: () => onChooseOpml && onChooseOpml(), style: {
    width: "100%", display: "flex", alignItems: "center", gap: 11, padding: 14, cursor: "pointer", textAlign: "left",
    border: `1.5px dashed ${opmlName ? "var(--primary)" : "var(--border)"}`, borderRadius: "var(--radius-md)",
    background: opmlName ? "var(--muted)" : "var(--card)", font: S } },
    el("span", { style: { color: opmlName ? "var(--primary)" : "var(--muted-foreground)", display: "flex" } },
      icon(["M4 14v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3", "M12 3v12", "M8 7l4-4 4 4"])),
    el("span", { style: { minWidth: 0 } },
      el("span", { style: { display: "block", font: `600 13px ${S}`, color: "var(--foreground)" } },
        opmlName || "Choose an .opml file"),
      el("span", { style: { display: "block", font: `12px ${S}`, color: "var(--muted-foreground)" } },
        opmlName ? "Click to replace" : "Exported from Feedly, NetNewsWire, Inoreader…")));

  const totalFeeds = groups.reduce((n, g) => n + g.feedCount, 0);

  const mappingRow = (g) => el("div", { key: g.id, style: {
    display: "grid", gridTemplateColumns: "1fr auto 1.1fr", alignItems: "center", gap: 10,
    padding: "9px 0", borderTop: "1px solid var(--border)" } },
    el("div", { style: { minWidth: 0 } },
      el("div", { style: { font: `600 13px ${S}`, color: "var(--foreground)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } }, g.sourceName),
      el("div", { style: { font: `12px ${S}`, color: "var(--muted-foreground)" } }, `${g.feedCount} feed${g.feedCount === 1 ? "" : "s"}`)),
    el("span", { style: { color: "var(--muted-foreground)", display: "flex" } }, icon("M5 12h14M13 6l6 6-6 6")),
    el(Select, { value: g.target || "__none", onChange: (e) => mapGroup(g.id, e.target.value), "aria-label": `Destination for ${g.sourceName}` },
      el("option", { value: "__new" }, `＋ New folder “${g.sourceName}”`),
      el("option", { value: "__none" }, "Top level (no folder)"),
      el("optgroup", { label: "Existing folders" }, folderOptions(folders, false))));

  const opmlPane = el("div", null,
    dropZone,
    opmlName ? el("div", { style: { marginTop: 16 } },
      el("div", { style: { display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: 2 } },
        el("span", { style: { font: `600 12px ${S}`, color: "var(--foreground)" } }, "Map folders"),
        el("span", { style: { font: `12px ${S}`, color: "var(--muted-foreground)" } }, `${totalFeeds} feeds · ${groups.length} groups`)),
      el("p", { style: { font: `12px ${S}`, color: "var(--muted-foreground)", margin: "0 0 6px" } },
        "Each source group maps to a Riverbed folder now, at import time."),
      groups.map(mappingRow))
    : el("p", { style: { font: `13px ${S}`, color: "var(--muted-foreground)", marginTop: 16 } },
        "After you choose a file, map each source folder to a destination."));

  return el("div", { role: "dialog", "aria-label": "Add feed", style: {
    width: 460, maxWidth: "100%", background: "var(--popover)", color: "var(--popover-foreground)",
    borderRadius: "var(--radius-lg)", border: "1px solid var(--border)", boxShadow: "var(--shadow-lg, 0 16px 40px rgba(0,0,0,.22))",
    overflow: "hidden", fontFamily: S, boxSizing: "border-box", display: "flex", flexDirection: "column" } },

    el("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between", padding: "15px 18px 0" } },
      el("h2", { style: { margin: 0, font: `700 17px ${S}`, letterSpacing: "-.01em" } }, "Add feed"),
      el("button", { type: "button", "aria-label": "Close", onClick: () => onCancel && onCancel(), style: {
        border: "none", background: "none", cursor: "pointer", color: "var(--muted-foreground)", display: "flex", padding: 4 } },
        icon("M18 6L6 18M6 6l12 12"))),

    el("div", { role: "tablist", style: { display: "flex", margin: "12px 18px 0", borderBottom: "1px solid var(--border)" } },
      tabBtn("url", "By URL"), tabBtn("opml", "Import OPML")),

    el("div", { style: { padding: 18, overflowY: "auto" } }, tab === "url" ? urlPane : opmlPane),

    el("div", { style: { display: "flex", justifyContent: "flex-end", gap: 8, padding: "14px 18px",
      borderTop: "1px solid var(--border)", background: "var(--muted)" } },
      el("button", { type: "button", style: btn("ghost"), onClick: () => onCancel && onCancel() }, "Cancel"),
      tab === "url"
        ? el("button", { type: "button", style: btn("primary"), disabled: discovery !== "found",
            onClick: () => onSubscribe && onSubscribe({ url, folder }) }, "Subscribe")
        : el("button", { type: "button", style: { ...btn("primary"), opacity: opmlName ? 1 : 0.5 },
            disabled: !opmlName, onClick: () => onImport && onImport(groups) },
            opmlName ? `Import ${totalFeeds} feeds` : "Import")));
}
