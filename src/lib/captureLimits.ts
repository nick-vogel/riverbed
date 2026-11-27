// One cap, consumed by the field that enforces it AND by every writer that
// must stay under it.
//
// `saves.renderedMarkdown` is a Payload `textarea` with a `maxLength`. Exceeding
// it is a VALIDATION ERROR, which on the save path is a 500 — the single
// outcome the design promises cannot happen. Two writers have to respect it
// (the save-time snapshot and the read-time outbox render), and the collection
// declares it. A bare `1_000_000` repeated in three places is a silent-drift
// hazard in the worst direction: raise the field and the writers truncate too
// early forever; raise a writer and saves start 500ing on long articles.
//
// Zero-import on purpose, like captureDefaults.ts — src/collections/Saves.ts
// imports it, and nothing here should be able to drag Payload into a consumer.
export const SAVES_RENDERED_MARKDOWN_MAX = 1_000_000

// The same shape of problem one collection over: `items.extractedHtml` is a
// textarea with this `maxLength`, while the article fetch body cap is 2MB
// (`feedFetcher.ts`), so a long article really can exceed it.
//
// Storing MORE than this is impossible; storing NOTHING is worse than storing
// a clamped article, because the outbox renders each entry's body from this
// field at read time. An item that failed to cache reports `extractionStatus:
// 'none'` forever, so every future poll renders a header with no body — losing
// content the system had already fetched and converted, permanently, with no
// path to self-heal (a re-extraction produces the same over-cap HTML).
export const ITEMS_EXTRACTED_HTML_MAX = 1_000_000
