// Pure data + types ONLY — zero imports from server code or the Payload
// runtime. Consumed by both the /demo route and the Phase 4 Remotion video
// (its own webpack bundler), so it must stay portable.
//
// Real-publication sample content (The Verge / Ars Technica) with evergreen,
// representative headlines — illustrative demo data, not real articles. One
// river-mode feed (several items, to demo scroll-past auto-mark) and one
// triage-mode feed (a couple items, to demo keep/dismiss). Every item carries a
// stored articleBody so the article view never needs a live fetch. `river-1` is
// the NAMED fixture item the golden-oracle capture diff (gate-demo) is built
// against — its fields are referenced literally in that gate's hand-authored
// expected output, so don't change them without updating the golden fixture too.

export type DemoFolder = {
  folder: string
  feedIds: string[]
}

export type DemoFeed = {
  id: string
  title: string
  mode: 'river' | 'triage'
}

export type DemoItem = {
  id: string
  feedId: string
  title: string
  url: string
  summary: string
  articleBody: string
  // The same body, pre-converted to markdown by `pnpm exec node
  // scripts/gen-demo-markdown.mjs`. GENERATED — do not hand-edit; edit
  // articleBody and re-run the script. It is checked in rather than converted
  // at render time because both consumers (/demo, the Remotion video) are
  // browser bundles and the converter is server-only, and because a literal
  // keeps the demo deterministic so gate-demo's golden string stays stable.
  // demoData.test.ts re-converts and asserts equality, so a stale value fails
  // the suite instead of shipping.
  articleBodyMarkdown: string
  publishedAt: string
}

export const DEMO_FEEDS: DemoFeed[] = [
  { id: 'feed-river', title: 'The Verge', mode: 'river' },
  { id: 'feed-triage', title: 'Ars Technica', mode: 'triage' },
]

export const DEMO_FOLDERS: DemoFolder[] = [
  { folder: 'Reading', feedIds: ['feed-river', 'feed-triage'] },
]

export const DEMO_ITEMS: DemoItem[] = [
  {
    id: 'river-1',
    feedId: 'feed-river',
    title: "Apple's next chip is a bet on on-device AI",
    url: 'https://www.theverge.com/apple-next-chip-on-device-ai',
    summary: 'The new silicon leans hard into running models locally, and away from the cloud.',
    articleBody:
      '<p>The headline number is raw performance, but the real story is where the work happens: on the device, not in a data center. Apple is wagering that privacy and latency win the next platform race.</p><p>What that means for developers, and for the batteries in your pocket, is the rest of this piece.</p>',
    articleBodyMarkdown: "The headline number is raw performance, but the real story is where the work happens: on the device, not in a data center. Apple is wagering that privacy and latency win the next platform race.\n\nWhat that means for developers, and for the batteries in your pocket, is the rest of this piece.",
    publishedAt: '2026-01-15T00:00:00.000Z',
  },
  {
    id: 'river-2',
    feedId: 'feed-river',
    title: 'The browser is quietly becoming an operating system',
    url: 'https://www.theverge.com/browser-becoming-operating-system',
    summary: 'Tabs, extensions, and now local apps. The browser keeps absorbing the desktop.',
    articleBody: '<p>Every year the browser swallows another native capability. This is where that trend is heading.</p>',
    articleBodyMarkdown: "Every year the browser swallows another native capability. This is where that trend is heading.",
    publishedAt: '2026-01-14T00:00:00.000Z',
  },
  {
    id: 'river-3',
    feedId: 'feed-river',
    title: 'Why every gadget wants to be a subscription',
    url: 'https://www.theverge.com/gadgets-and-subscriptions',
    summary: 'Hardware is getting cheaper; the recurring revenue is increasingly the point.',
    articleBody: '<p>The device is the on-ramp. The subscription is the business. A look at how we got here.</p>',
    articleBodyMarkdown: "The device is the on-ramp. The subscription is the business. A look at how we got here.",
    publishedAt: '2026-01-13T00:00:00.000Z',
  },
  {
    id: 'river-4',
    feedId: 'feed-river',
    title: 'The quiet return of the physical button',
    url: 'https://www.theverge.com/return-of-the-physical-button',
    summary: 'After a decade of flat glass, tactile controls are creeping back into cars and cameras.',
    articleBody: '<p>Touchscreens promised infinite flexibility. Drivers and photographers are asking for knobs back.</p>',
    articleBodyMarkdown: "Touchscreens promised infinite flexibility. Drivers and photographers are asking for knobs back.",
    publishedAt: '2026-01-12T00:00:00.000Z',
  },
  {
    id: 'triage-1',
    feedId: 'feed-triage',
    title: 'A deep dive into the new USB-C power spec',
    url: 'https://arstechnica.com/usb-c-power-spec-deep-dive',
    summary: '240 watts over a single cable, and the engineering it takes to do that safely.',
    articleBody: '<p>Pushing this much power through a connector the size of a fingernail is harder than it looks. Here is the physics and the failsafes.</p>',
    articleBodyMarkdown: "Pushing this much power through a connector the size of a fingernail is harder than it looks. Here is the physics and the failsafes.",
    publishedAt: '2026-01-10T00:00:00.000Z',
  },
  {
    id: 'triage-2',
    feedId: 'feed-triage',
    title: 'The physics behind the latest battery breakthrough',
    url: 'https://arstechnica.com/battery-breakthrough-physics',
    summary: 'What a solid-state electrolyte actually changes, explained without the hype.',
    articleBody: '<p>Every few months a battery breakthrough makes headlines. This one is worth understanding, and here is why.</p>',
    articleBodyMarkdown: "Every few months a battery breakthrough makes headlines. This one is worth understanding, and here is why.",
    publishedAt: '2026-01-09T00:00:00.000Z',
  },
]
