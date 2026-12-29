import React from 'react'

/**
 * Structured data for search engines, in a script tag.
 *
 * The browser ends a script tag at the first `</script>`, also inside a JSON
 * string, so every `<` is written as its JSON escape. It reads back as `<`.
 */
export function JsonLd({ data }: { data: object }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }}
    />
  )
}
