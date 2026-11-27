import { ChevronDown, ChevronLeft, ChevronRight, Rss } from 'lucide-react'
import React, { useMemo, useState } from 'react'

import type { PostSummary } from '../functions/post.functions'
import { BlogCover } from './BlogCover'

// How many grid cards per page (the featured lead sits above page 1 only).
const PAGE_SIZE = 9

// The /blog index (UI-overhaul Phase 4, AC 17): a featured lead above a 3-up
// card grid, a category filter, and an empty state — rebuilt from the approved
// BlogIndex design on the design system (Tailwind tokens, no inline styles per
// AC 6; the RSS affordance is a lucide icon per AC 8). Posts are server-fetched
// in the route loader; the category filter runs client-side over that set.

function Meta({ post }: { post: PostSummary }) {
  return (
    <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
      {post.author && <span className="font-semibold text-foreground">{post.author}</span>}
      {post.author && <span aria-hidden="true" className="opacity-50">·</span>}
      <span>{post.dateLabel}</span>
      <span aria-hidden="true" className="opacity-50">·</span>
      <span>{post.readMinutes} min</span>
    </div>
  )
}

// schema.org Blog structured data for the index (SEO): the blog plus a list of
// its posts. Absolute URLs, built from the server-provided origin.
function blogJsonLd(posts: PostSummary[], origin: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Blog',
    '@id': `${origin}/blog`,
    name: 'The Riverbed blog',
    description: 'Notes on reading, keeping, and owning your words.',
    url: `${origin}/blog`,
    blogPost: posts.map((p) => ({
      '@type': 'BlogPosting',
      headline: p.title,
      url: `${origin}/blog/${p.slug}`,
      datePublished: p.dateISO,
      ...(p.excerpt ? { description: p.excerpt } : {}),
    })),
  }
}

export function BlogIndex({ posts, origin }: { posts: PostSummary[]; origin: string }) {
  const categories = useMemo(
    () => ['All', ...Array.from(new Set(posts.map((p) => p.category).filter((c): c is string => Boolean(c))))],
    [posts],
  )
  const [category, setCategory] = useState('All')
  const [page, setPage] = useState(1)
  const changeCategory = (c: string) => {
    setCategory(c)
    setPage(1) // a new filter always starts on page 1
  }

  const filtered = category === 'All' ? posts : posts.filter((p) => p.category === category)
  const featured = filtered.find((p) => p.featured) ?? filtered[0]
  const rest = filtered.filter((p) => p !== featured)
  const totalPages = Math.max(1, Math.ceil(rest.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const pageRest = rest.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
  const showFeatured = currentPage === 1

  return (
    <div data-testid="blog-index" className="font-sans">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(blogJsonLd(posts, origin)) }} />
      <div className="mx-auto w-full max-w-5xl px-6 pt-16 sm:pt-20">
        <div className="mb-3 flex items-center gap-2 text-xs font-bold tracking-[0.1em] text-primary uppercase">
          <Rss aria-hidden="true" className="h-4 w-4 shrink-0 text-ember-strong" />
          <span className="leading-none">The Riverbed blog</span>
        </div>
        <h1 className="max-w-[16ch] font-serif text-4xl font-bold tracking-tight text-balance text-foreground sm:text-5xl">
          Notes on reading, keeping, and owning your words.
        </h1>
        {categories.length > 1 && (
          <div className="mt-7 flex sm:justify-end">
            <div className="relative w-full sm:w-52">
              <select
                data-testid="blog-category-select"
                value={category}
                onChange={(e) => changeCategory(e.target.value)}
                aria-label="Filter by category"
                className="w-full appearance-none rounded-md border border-input bg-card px-3.5 py-2.5 pr-9 text-sm text-foreground"
              >
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c === 'All' ? 'All categories' : c}
                  </option>
                ))}
              </select>
              <ChevronDown
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              />
            </div>
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="mx-auto w-full max-w-5xl px-6 py-12 pb-28">
          <div
            data-testid="blog-empty"
            className="flex flex-col items-center rounded-2xl border border-dashed border-border bg-card px-6 py-16 text-center"
          >
            <span className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-accent text-primary">
              <Rss className="h-6 w-6" />
            </span>
            <h2 className="font-serif text-2xl font-bold text-foreground">
              {posts.length === 0 ? 'No posts yet' : `Nothing in ${category} yet`}
            </h2>
            <p className="mt-2 max-w-sm text-[15px] leading-relaxed text-muted-foreground">
              {posts.length === 0
                ? 'The first stories are being written. Subscribe to the feed and they will come to you.'
                : 'Try another category, or subscribe and we will bring new posts to you.'}
            </p>
            <a
              href="/blog/rss.xml"
              data-testid="blog-rss-link"
              className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-ember-strong no-underline hover:underline"
            >
              <Rss className="h-[15px] w-[15px]" />
              Subscribe to the feed
            </a>
          </div>
        </div>
      ) : (
        <div className="mx-auto w-full max-w-5xl px-6 pb-14">
          {showFeatured && featured && (
            <a
              href={`/blog/${featured.slug}`}
              data-testid="blog-featured"
              className="grid items-center gap-8 border-b border-border py-10 no-underline sm:grid-cols-[1.1fr_1fr] sm:gap-12 sm:py-12"
            >
              <BlogCover motif={featured.motif} category={featured.category} ratio="aspect-[4/3]" />
              <div>
                <div className="mb-2.5 text-[11px] font-bold tracking-[0.08em] text-ember-strong uppercase">Featured</div>
                <h2 className="mb-3 font-serif text-3xl font-bold tracking-tight text-balance text-foreground sm:text-4xl">
                  {featured.title}
                </h2>
                {featured.excerpt && (
                  <p className="mb-4 max-w-[48ch] text-lg leading-relaxed text-pretty text-muted-foreground">
                    {featured.excerpt}
                  </p>
                )}
                <Meta post={featured} />
              </div>
            </a>
          )}

          {pageRest.length > 0 && (
            <div className={`grid gap-10 sm:grid-cols-2 lg:grid-cols-3 ${showFeatured ? 'mt-12' : 'mt-4'}`}>
              {pageRest.map((post) => (
                <a
                  key={post.id}
                  href={`/blog/${post.slug}`}
                  data-testid="blog-card"
                  className="flex flex-col gap-3.5 no-underline"
                >
                  <BlogCover motif={post.motif} category={post.category} />
                  <h3 className="font-serif text-xl font-bold tracking-tight text-balance text-foreground">{post.title}</h3>
                  {post.excerpt && <p className="text-[15px] leading-relaxed text-pretty text-muted-foreground">{post.excerpt}</p>}
                  <Meta post={post} />
                </a>
              ))}
            </div>
          )}

          {totalPages > 1 && (
            <nav data-testid="blog-pagination" aria-label="Blog pages" className="mt-16 flex items-center justify-center gap-2">
              <button
                type="button"
                data-testid="blog-page-prev"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                aria-label="Previous page"
                className="flex h-9 w-9 items-center justify-center rounded-md border border-border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              {Array.from({ length: totalPages }, (_, i) => i + 1).map((n) => (
                <button
                  key={n}
                  type="button"
                  data-testid="blog-page"
                  onClick={() => setPage(n)}
                  aria-label={`Page ${n}`}
                  aria-current={n === currentPage ? 'page' : undefined}
                  className={`h-9 min-w-9 rounded-md border px-3 text-sm font-medium transition-colors ${
                    n === currentPage
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border text-foreground hover:bg-accent'
                  }`}
                >
                  {n}
                </button>
              ))}
              <button
                type="button"
                data-testid="blog-page-next"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
                aria-label="Next page"
                className="flex h-9 w-9 items-center justify-center rounded-md border border-border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </nav>
          )}
        </div>
      )}
    </div>
  )
}
