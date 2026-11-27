import { describe, expect, it } from 'vitest'

import { ApiTokens } from '../collections/ApiTokens'
import { OpmlImports } from '../collections/OpmlImports'
import { Waitlist } from '../collections/Waitlist'

// Payload derives a collection's admin label from its slug when `labels` is
// absent, and its derivation mangles three of ours: `api-tokens` title-cases to
// "Api Tokens", `opml-imports` to "Opml Imports", and `waitlist` to "Waitlists"
// (which names the list rather than its rows). Setting `labels` on the
// collection config is the whole fix.
//
// So this file pins the three strings and nothing else. An earlier version tried
// to police the CONVENTION with casing predicates, and its `isTitleCase`
// happily accepted "Api Tokens", "Opml Imports" and "Waitlists" — every label
// this exists to prevent. A predicate that admits the defect is worse than no
// predicate, because it reads like coverage.

describe('admin collection labels', () => {
  it('overrides the three labels Payload derives badly', () => {
    expect(ApiTokens.labels).toEqual({ singular: 'API Token', plural: 'API Tokens' })
    expect(OpmlImports.labels).toEqual({ singular: 'OPML Import', plural: 'OPML Imports' })
    expect(Waitlist.labels).toEqual({ singular: 'Waitlist Signup', plural: 'Waitlist Signups' })
  })
})
