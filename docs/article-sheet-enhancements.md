# ArticleSheet enhancements (backlog capture)

Net-new ArticleSheet work, **beyond the current reader-v2 spec** (Phase 1-3 ACs 1-28 do not
cover these). Captured 2026-07-22 so it isn't lost; to be sequenced (fold into a Phase 3
design pass on the sheet, or a small post-ship follow-up spec). Not started.

## Items

1. **Read-time estimate.** Show an estimated reading time (e.g. "~4 min read") in the sheet's
   top region, near the date / source link. Source data is already available: the article
   extraction produces the full HTML, so a word-count → minutes estimate is cheap (no new
   pipeline). Decide the WPM basis and rounding when built. Nick confirmed he wants this
   (2026-07-22).

2. **New loading state for the sheet.** A different loading state for the article sheet.
   **Design already exists** (Nick has it) but its location is TBD — check the Riverbed Claude
   Design project (the revised `ArticleSheet` component / `uploads/`) and the vault inbox.
   Locate the design before building, then implement to it. Replaces whatever the sheet shows
   today between "open" and "article HTML rendered."

## Sequencing note

Both touch a Phase 1 surface the reader-v2 spec treats as done, so building them is a spec
touch. Cleanest path: if Nick includes them in the ArticleSheet design during the Phase 3
Step 1 checkpoint, fold them in as a small scoped add with a one-line spec addendum; otherwise
they become a short follow-up feature after the AC 28 ship gate. Locate the loading-state design
first either way.
