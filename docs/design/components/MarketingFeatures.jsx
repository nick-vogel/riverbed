import React from "react";
import { S, SERIF, MONO, I, Motif, Logo, btnStyle, KitStyles } from "./marketingKit.jsx";
import { WaitlistCTA } from "./WaitlistCTA.jsx";

const el = React.createElement;

// deep-dive rows: alternating text / visual
const ROWS = [
  {
    motif: "river", eyebrow: "Your feeds",
    title: "Bring everything over, keep your shape",
    body: "Import an OPML export from Feedly, NetNewsWire, or Inoreader and map each source folder to a Riverbed folder on the way in. Read in a clean river with condensed, comfortable, or full density — whatever the moment wants.",
    points: ["OPML import with folder mapping", "Three reading densities", "Per-feed refresh and mark-all"],
    visual: "feeds",
  },
  {
    motif: "ember", eyebrow: "The keep", flip: true,
    title: "Save with a reason, not just a star",
    body: "A star is a promise you never keep. When you save an article, Riverbed asks for one line — why this matters to you. That note is how you find it again, and it's the single warm, ember-colored gesture in the whole app.",
    points: ["One-line why-note on every save", "The one ember moment in a cool app", "Searchable in your own words"],
    visual: "keep",
  },
  {
    motif: "teal", eyebrow: "Your vault",
    title: "Everything you keep is a file you own",
    body: "Each save is written to plain markdown in a vault on your own disk or synced drive — the article, the source, and your why-note. No export step. Your reading outlives Riverbed because it was never locked inside it.",
    points: ["Plain markdown on your disk", "No lock-in, nothing to export", "Syncs with your existing tools"],
    visual: "vault",
  },
];

const SPOTS = [
  { icon: "rss", title: "Real RSS, no middleman", body: "Feeds are fetched on your behalf and cached on your device." },
  { icon: "check", title: "A history you can delete", body: "Riverbed records when an article is marked read, so Recently read works. Delete your account and the record goes with it." },
  { icon: "quote", title: "Editorial reading", body: "A serif reading column tuned for long articles, not skimming." },
  { icon: "arrow", title: "Keyboard-first", body: "Move through the river, open, keep, and next — without the mouse." },
  { icon: "info", title: "Outbox that waits", body: "Each save waits until your companion app collects it, so your computer can be off when you save from your phone." },
  { icon: "play", title: "Opens in waves", body: "We bring people in gradually so the service stays fast and calm." },
];

function RowVisual(props) {
  const kind = props.visual;
  const inner = (() => {
    if (kind === "keep") {
      // a markdown card with an ember why-line
      return el("div", { style: { position: "absolute", inset: 0, display: "grid", placeItems: "center", padding: 22 } },
        el("div", { style: { width: "100%", maxWidth: 340, background: "var(--background)", borderRadius: "var(--radius-lg)", border: "1px solid var(--border)", boxShadow: "0 16px 40px rgba(0,0,0,.2)", overflow: "hidden" } },
          el("div", { style: { padding: "12px 16px", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", gap: 8, font: `12px ${MONO}`, color: "var(--muted-foreground)" } },
            el("span", { style: { width: 8, height: 8, borderRadius: 999, background: "var(--ember-strong)" } }), "the-web-we-lost.md"),
          el("div", { style: { padding: "16px 18px" } },
            el("div", { style: { font: `12px/1.7 ${MONO}`, color: "var(--muted-foreground)" } }, "title: The Web We Lost", el("br"), "source: wired.com", el("br"), "saved: 2026-06-20"),
            el("div", { style: { marginTop: 14, paddingLeft: 12, borderLeft: "3px solid var(--ember)", font: `italic 15px/1.5 ${SERIF}`, color: "var(--foreground)" } },
              "Why I kept this: the sharpest case I have read for owning your own feeds."))));
    }
    if (kind === "vault") {
      // a small file tree
      const files = ["design/", "  blue-is-the-water.md", "  slower-software.md", "faith/", "  unknown-hour.md", "craft/", "  kyoto-bronze.md"];
      return el("div", { style: { position: "absolute", inset: 0, display: "grid", placeItems: "center", padding: 22 } },
        el("div", { style: { width: "100%", maxWidth: 300, background: "var(--background)", borderRadius: "var(--radius-lg)", border: "1px solid var(--border)", boxShadow: "0 16px 40px rgba(0,0,0,.2)", padding: "16px 18px" } },
          el("div", { style: { display: "flex", alignItems: "center", gap: 8, marginBottom: 12 } }, el(Logo, { size: 18, markOnly: true }), el("span", { style: { font: `600 13px ${S}`, color: "var(--foreground)" } }, "vault")),
          files.map((f, i) => el("div", { key: i, style: { font: `13px/1.9 ${MONO}`, color: f.endsWith("/") ? "var(--primary)" : "var(--muted-foreground)", fontWeight: f.endsWith("/") ? 600 : 400, whiteSpace: "pre" } }, f))));
    }
    // "feeds" — density preview rows
    return el("div", { style: { position: "absolute", inset: 0, display: "grid", placeItems: "center", padding: 22 } },
      el("div", { style: { width: "100%", maxWidth: 320, background: "var(--background)", borderRadius: "var(--radius-lg)", border: "1px solid var(--border)", boxShadow: "0 16px 40px rgba(0,0,0,.2)", padding: "10px 8px" } },
        [["#14232B", 0.9], ["#D5772C", 0.6], ["#2E8F8A", 0.8], ["#3C5A66", 0.5], ["#14232B", 0.7]].map((r, i) => el("div", { key: i, style: { display: "flex", alignItems: "center", gap: 9, padding: "9px 10px", borderRadius: 8, background: i === 1 ? "var(--accent)" : "none" } },
          el("span", { style: { width: 11, height: 11, borderRadius: 3, flex: "none", background: r[0] } }),
          el("span", { style: { height: 8, width: `${r[1] * 100}%`, borderRadius: 3, background: i === 1 ? "var(--primary)" : "var(--border)" } }),
          el("span", { style: { marginLeft: "auto", font: `11px ${S}`, fontWeight: 700, color: "var(--muted-foreground)" } }, i === 1 ? "" : `${(5 - i) * 3}`)))));
  })();

  return el("div", { style: { position: "relative", aspectRatio: "4 / 3", borderRadius: "var(--radius-xl)", overflow: "hidden", border: "1px solid var(--border)" } },
    el(Motif, { variant: props.motif, seed: props.seed || 0 }), inner);
}

export function MarketingFeatures(props) {
  const mobile = props.mobile;
  const pad = mobile ? "0 20px" : "0 40px";

  const header = el("section", { style: { position: "relative", overflow: "hidden" } },
    el("div", { style: { maxWidth: 820, margin: "0 auto", padding: mobile ? "48px 20px 32px" : "88px 40px 56px", textAlign: "center" } },
      el("div", { style: { display: "inline-flex", alignItems: "center", gap: 8, font: `700 12px ${S}`, letterSpacing: ".1em", textTransform: "uppercase", color: "var(--primary)", marginBottom: 14 } },
        el("span", { style: { display: "flex", color: "var(--ember-strong)" } }, I.rss(15)), "What Riverbed does"),
      el("h1", { style: { margin: 0, font: `700 ${mobile ? 38 : 58}px/1.03 ${SERIF}`, letterSpacing: "-.03em", color: "var(--foreground)", textWrap: "balance" } },
        "Read widely. Keep deliberately. Own what you keep."),
      el("p", { style: { margin: `${mobile ? 18 : 24}px auto 0`, maxWidth: 560, font: `${mobile ? 17 : 20}px/1.6 ${S}`, color: "var(--muted-foreground)", textWrap: "pretty" } },
        "Every feature in Riverbed serves one idea: the things you choose to keep should be yours — in files you own, with the reason you kept them.")),
    el("div", { "aria-hidden": true, style: { position: "absolute", top: -160, left: "50%", transform: "translateX(-50%)", width: 720, height: 420, pointerEvents: "none",
      background: "radial-gradient(circle at 50% 30%, color-mix(in oklab, var(--primary) 16%, transparent), transparent 62%)" } }));

  const rows = el("section", { style: { maxWidth: 1080, margin: "0 auto", padding: mobile ? "8px 20px 20px" : "24px 40px 40px", display: "flex", flexDirection: "column", gap: mobile ? 56 : 104 } },
    ROWS.map((r, i) => el("div", { key: i, style: { display: "grid", gridTemplateColumns: mobile ? "1fr" : "1fr 1fr", gap: mobile ? 26 : 64, alignItems: "center" } },
      el("div", { style: { order: mobile ? 2 : (r.flip ? 2 : 1) } },
        el("div", { style: { font: `700 12px ${S}`, letterSpacing: ".1em", textTransform: "uppercase", color: r.motif === "ember" ? "var(--ember-strong)" : "var(--primary)", marginBottom: 12 } }, r.eyebrow),
        el("h2", { style: { margin: "0 0 14px", font: `700 ${mobile ? 28 : 38}px/1.1 ${SERIF}`, letterSpacing: "-.02em", color: "var(--foreground)", textWrap: "balance" } }, r.title),
        el("p", { style: { margin: "0 0 20px", font: `${mobile ? 16 : 18}px/1.65 ${S}`, color: "var(--muted-foreground)", maxWidth: "46ch", textWrap: "pretty" } }, r.body),
        el("ul", { style: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 11 } },
          r.points.map((p, j) => el("li", { key: j, style: { display: "flex", alignItems: "flex-start", gap: 11, font: `${mobile ? 15 : 16}px/1.45 ${S}`, color: "var(--foreground)" } },
            el("span", { style: { flex: "none", width: 22, height: 22, borderRadius: 999, display: "grid", placeItems: "center", background: r.motif === "ember" ? "color-mix(in oklab, var(--ember) 22%, transparent)" : "var(--accent)", color: r.motif === "ember" ? "var(--ember-strong)" : "var(--primary)", marginTop: 1 } }, I.check(14)), p)))),
      el("div", { style: { order: mobile ? 1 : (r.flip ? 1 : 2) } }, el(RowVisual, { visual: r.visual, motif: r.motif, seed: i + 1 })))));

  const spots = el("section", { style: { background: "var(--card)", borderTop: "1px solid var(--border)", borderBottom: "1px solid var(--border)" } },
    el("div", { style: { maxWidth: 1080, margin: "0 auto", padding: mobile ? "48px 20px" : "80px 40px" } },
      el("h2", { style: { margin: "0 0 8px", font: `700 ${mobile ? 28 : 38}px/1.1 ${SERIF}`, letterSpacing: "-.02em", color: "var(--foreground)", textWrap: "balance" } }, "And the details that keep it calm."),
      el("p", { style: { margin: "0 0 40px", maxWidth: 520, font: `${mobile ? 16 : 18}px/1.6 ${S}`, color: "var(--muted-foreground)" } }, "The small decisions that add up to a reader you can trust for years."),
      el("div", { style: { display: "grid", gridTemplateColumns: mobile ? "1fr" : "repeat(3, 1fr)", gap: mobile ? 26 : 32 } },
        SPOTS.map((s, i) => el("div", { key: i },
          el("span", { style: { display: "grid", placeItems: "center", width: 40, height: 40, borderRadius: "var(--radius-md)", background: "var(--accent)", color: "var(--primary)", marginBottom: 14 } }, I[s.icon] ? I[s.icon](19) : null),
          el("h3", { style: { margin: "0 0 6px", font: `700 ${mobile ? 17 : 18}px ${S}`, color: "var(--foreground)" } }, s.title),
          el("p", { style: { margin: 0, font: `${mobile ? 14.5 : 15}px/1.55 ${S}`, color: "var(--muted-foreground)", textWrap: "pretty" } }, s.body))))));

  const cta = el("div", { id: "waitlist" }, el(WaitlistCTA, { state: "empty", band: true, mobile,
    heading: "Ready to keep what you read?", sub: "Riverbed is opening in waves. Join the waitlist and we'll bring you in with the next one." }));

  return el("div", null, el(KitStyles), header, rows, spots, cta);
}
