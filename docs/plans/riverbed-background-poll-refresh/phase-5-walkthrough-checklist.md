# Phase 5 walkthrough — AC 31

**Desktop:** http://localhost:3000/reader
**iPhone:** http://192.0.2.10:3000/reader (same wifi; the dev server is bound to the LAN for this)

Roughly 10 minutes. You are judging *feel*, not correctness — every behaviour below already has a
scripted gate proving it works. The question is whether it's right.

Answer in one line each. "Fine" is a complete answer; the useful ones are where something nags.

---

## Read these three FIRST — they are known and expected, not bugs

If you hit one of these, it is pre-existing and out of scope. Don't report it as a dot defect.

1. **Mark-all's Undo doesn't restore the sidebar *count* in a scoped view.** The items come back
   and the dot behaves; the number next to the feed stays stale until the next full read. Known,
   named in the phase 4 plan, and it's the reason the dot rule can't lean on that count.
2. **A feed at zero unread disappears from the sidebar** unless it's the feed you're currently
   looking at. So "the dot went away" and "the row went away" are different things.
3. **Saving may misbehave** — `gate-save` is red and was red before any of this work. Unrelated.

---

## The five questions, in priority order

### 1. Does Refresh read as instant?
Tap Refresh with a few feeds' worth of unread. **This is the whole spec.** It used to walk the
scope fetching feeds live (30 feeds ≈ 60s of progress bar); now it re-reads what the poller already
has and fetches in the background.

- [ ] Does the tap feel like *revealing* something rather than *starting* something?
- [ ] Anything that reads as a stall?

### 2. Is the dot noticeable without being naggy?
The orange dot on the Refresh control is now the only ambient "something arrived" signal — the
per-item "new" marker was cut from the design.

- [ ] Do you notice it without looking for it?
- [ ] Does it pull at you when you're trying to read?

### 3. Does the 2-minute cadence feel right?
The reader checks for new items every 2 minutes, including with the tab backgrounded, and once
immediately when you come back to it.

- [ ] Fresh enough to trust?
- [ ] Quiet enough to ignore?
- [ ] Switch away for a few minutes and come back — does it feel current on return?

### 4. Are the sidebar dots legible, and telling the truth?
A dot on a feed or folder means it received something since you last had the reader open.

- [ ] Can you see them at a glance, in **both light and dark**? (Contrast is gated at 3:1, but
      gated and comfortable aren't the same thing.)
- [ ] Open a dotted feed — is there actually something new behind it?
- [ ] Does anything stay dotted that shouldn't, or clear when it shouldn't?

### 5. Does the kick report back usefully?

> **Rewritten 2026-08-02.** This question used to ask about a status line reading "Checking…" then
> "Up to date". **That no longer exists** — the string is gone from the app entirely. You rejected
> that shape twice, at the phase 6 and phase 7 walkthroughs, and phases 6-8 replaced it. Asking
> about it again would have you reporting a phantom.

What actually happens now: a tap raises a **toast** answering the question it was asked, either
`N new items` or **`Nothing new`**. An ordinary success and "everything was fetched too recently to
try again" (`all-throttled`) say **nothing at all** — the silence is the design, not a gap. A
failure gets its own separate **warning toast**, "Could not reach some feeds", with a warning glyph.

- [ ] Does **`Nothing new`** land as an *answer* to your tap, rather than as a shrug or an error?
- [ ] When a refresh finds nothing AND a feed fails, **two toasts** appear. Can you read both?
      (This is the one you caught last time: they used to collapse and only the warning was
      visible.)
- [ ] Is the failure toast findable without being alarming?
- [ ] Does silence on an ordinary successful refresh feel right, or does it feel like nothing
      happened?

---

## iPhone specifically

- [ ] Dots visible at arm's length, both themes
- [ ] Refresh reachable and comfortable one-handed
- [ ] Backgrounding Safari and returning — does it feel current?

---

## Anything else

Anything that felt off, even if you can't name why. That's the sort of thing this gate exists to
catch and no scripted assertion will ever surface.
