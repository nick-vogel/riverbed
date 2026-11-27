import React from "react";

export const S = "var(--font-sans)";
export const SERIF = "var(--font-serif, Georgia, serif)";
export const MONO = "var(--font-mono, monospace)";
const el = React.createElement;

// ---- brand mark: three stacked waves, top two river, bottom ember ----
export function Logo(props) {
  const size = props.size || 26;
  const river = props.onColor ? "currentColor" : "var(--primary)";
  const ember = props.onColor ? "var(--ember)" : "var(--ember)";
  const w = size, h = size * 0.82;
  const wave = (y, fill) => el("path", {
    d: `M2 ${y}c5 -3 9 -3 14 0s9 3 14 0`, fill: "none", stroke: fill,
    strokeWidth: size * 0.13, strokeLinecap: "round",
    style: { transform: `scale(${size / 32})`, transformOrigin: "0 0" } });
  const mark = el("svg", { width: w, height: h, viewBox: `0 0 ${w} ${h}`, "aria-hidden": true, style: { flex: "none", overflow: "visible" } },
    wave(6, river), wave(15, river), wave(24, ember));
  if (props.markOnly) return mark;
  return el("span", { style: { display: "inline-flex", alignItems: "center", gap: size * 0.34 } },
    mark,
    el("span", { style: { font: `700 ${size * 0.74}px ${SERIF}`, letterSpacing: "-.02em",
      color: props.onColor ? "currentColor" : "var(--foreground)" } }, "Riverbed"));
}

// ---- abstract river/ember decorative motif (hero still, covers, dividers) ----
const MOTIFS = {
  river: { bg: "var(--primary)", waves: ["#FBFCFD", "#FBFCFD", "var(--ember)"], op: [0.9, 0.55, 1] },
  ember: { bg: "var(--ember)", waves: ["#FBFCFD", "#FBFCFD", "var(--primary)"], op: [0.85, 0.5, 0.9] },
  teal: { bg: "var(--chart-2)", waves: ["#FBFCFD", "#FBFCFD", "var(--ember)"], op: [0.85, 0.5, 1] },
  slate: { bg: "var(--chart-4)", waves: ["#FBFCFD", "#FBFCFD", "var(--ember)"], op: [0.8, 0.45, 1] },
  dusk: { bg: "#143038", waves: ["var(--primary)", "var(--chart-2)", "var(--ember)"], op: [0.9, 0.7, 1] },
};
export function Motif(props) {
  const m = MOTIFS[props.variant] || MOTIFS.river;
  const seed = props.seed || 0;
  const rows = 5, amp = 12 + (seed % 3) * 4;
  const paths = [];
  for (let i = 0; i < rows; i++) {
    const y = 30 + i * 34 + (seed % 2) * 8;
    const c = m.waves[i % m.waves.length];
    const o = m.op[i % m.op.length] * (0.5 + 0.5 * (1 - i / rows));
    paths.push(el("path", { key: i,
      d: `M-20 ${y} C 60 ${y - amp}, 120 ${y + amp}, 220 ${y - amp} S 380 ${y + amp}, 460 ${y}`,
      fill: "none", stroke: c, strokeWidth: 6 + (i % 2) * 3, strokeLinecap: "round", opacity: o }));
  }
  return el("div", { "aria-hidden": true, style: {
    position: "absolute", inset: 0, overflow: "hidden", background: m.bg, ...props.style } },
    el("svg", { viewBox: "0 0 400 220", preserveAspectRatio: "xMidYMid slice", width: "100%", height: "100%", style: { display: "block" } }, paths));
}

export function icon(paths, size, extra) {
  return el("svg", { width: size || 18, height: size || 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round", style: { flex: "none" }, ...(extra || {}) },
    ...(Array.isArray(paths) ? paths : [paths]).map((d, i) => el("path", { key: i, d })));
}
export const I = {
  rss: (s) => el("svg", { width: s || 16, height: s || 16, viewBox: "0 0 24 24", fill: "currentColor", style: { flex: "none" } },
    el("path", { d: "M4 11a9 9 0 0 1 9 9h2.5A11.5 11.5 0 0 0 4 8.5z" }),
    el("path", { d: "M4 4a16 16 0 0 1 16 16h2.5A18.5 18.5 0 0 0 4 1.5z" }),
    el("circle", { cx: 5.5, cy: 18.5, r: 2.2 })),
  play: (s) => el("svg", { width: s || 22, height: s || 22, viewBox: "0 0 24 24", fill: "currentColor", style: { flex: "none" } }, el("path", { d: "M8 5v14l11-7z" })),
  arrow: (s) => icon("M5 12h14M13 6l6 6-6 6", s),
  chevron: (s) => icon("M6 9l6 6 6-6", s),
  check: (s) => icon("M20 6L9 17l-5-5", s),
  menu: (s) => icon(["M3 6h18", "M3 12h18", "M3 18h18"], s),
  sun: (s) => el("svg", { width: s || 18, height: s || 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.9, strokeLinecap: "round" },
    el("circle", { cx: 12, cy: 12, r: 4 }), ...["M12 2v2", "M12 20v2", "M2 12h2", "M20 12h2", "M5 5l1.5 1.5", "M17.5 17.5L19 19", "M19 5l-1.5 1.5", "M6.5 17.5L5 19"].map((d, i) => el("path", { key: i, d }))),
  moon: (s) => icon("M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z", s),
  monitor: (s) => icon(["M4 5h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z", "M9 20h6", "M12 16v4"], s),
  spinner: (s) => el("svg", { width: s || 18, height: s || 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.4, strokeLinecap: "round",
    style: { animation: "rvspin 0.7s linear infinite" } }, el("path", { d: "M12 3a9 9 0 1 0 9 9", opacity: 0.9 })),
  alert: (s) => icon(["M12 8v5", "M12 17h.01", "M10.3 3.4L1.8 18a2 2 0 0 0 1.7 3h16.9a2 2 0 0 0 1.7-3L13.7 3.4a2 2 0 0 0-3.4 0z"], s),
  info: (s) => icon(["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z", "M12 11v5", "M12 8h.01"], s),
  quote: (s) => icon("M7 7h4v6H5V9a2 2 0 0 1 2-2zm10 0h4v6h-6V9a2 2 0 0 1 2-2z", s),
};

// primary/secondary/ghost pill button style objects
export function btnStyle(kind, opts) {
  opts = opts || {};
  const base = {
    display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8, cursor: "pointer",
    font: `600 ${opts.small ? 13 : 15}px ${S}`, whiteSpace: "nowrap", lineHeight: 1,
    padding: opts.small ? "9px 15px" : "12px 22px", borderRadius: "var(--radius-md)",
    border: "1px solid transparent", transition: "filter .12s, background .12s, border-color .12s", boxSizing: "border-box" };
  if (kind === "primary") return { ...base, background: "var(--primary)", color: "var(--primary-foreground)" };
  if (kind === "ember") return { ...base, background: "var(--ember-strong)", color: "var(--ember-foreground)" };
  if (kind === "secondary") return { ...base, background: "var(--secondary)", color: "var(--secondary-foreground)", borderColor: "var(--border)" };
  return { ...base, background: "none", color: "var(--foreground)", borderColor: "var(--border)" };
}

// injects keyframes once (spinner)
export function KitStyles() {
  return el("style", null, "@keyframes rvspin{to{transform:rotate(360deg)}}");
}
