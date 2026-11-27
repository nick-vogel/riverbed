import { ArrowLeft, ArrowRight, Rss } from 'lucide-react'
import React from 'react'

import { postJsonLd, type PostLink, type RenderedPost } from '../functions/post.functions'
import { BlogCover } from './BlogCover'

// The /blog/$slug post page (UI-overhaul Phase 4, AC 17): category, serif title,
// byline with a subtle RSS link, the motif cover, the full body (lexical → HTML,
// rendered in a serif reading column), and an end-of-post subscribe row. Rebuilt
// from the approved BlogPost design on the design system — Tailwind tokens, no
// inline styles (AC 6), lucide icons only (AC 8).
export function BlogPost({ post, prev, next }: { post: RenderedPost; prev?: PostLink | null; next?: PostLink | null }) {
  return (
    <article data-testid="blog-post" className="mx-auto w-full max-w-2xl px-6 pt-10 pb-24 font-sans sm:pt-12">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(postJsonLd(post)) }} />
      <a
        href="/blog"
        data-testid="blog-back-link"
        className="mb-6 inline-flex items-center gap-2 text-[13px] font-semibold text-primary no-underline hover:underline"
      >
        <ArrowLeft className="h-[15px] w-[15px]" />
        All posts
      </a>

      {post.category && (
        <div className="mb-3 text-xs font-bold tracking-[0.08em] text-ember-strong uppercase">{post.category}</div>
      )}
      <h1 className="font-serif text-3xl font-bold tracking-tight text-balance text-foreground sm:text-4xl lg:text-5xl">
        {post.title}
      </h1>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        {post.author && (
          <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-accent text-sm font-bold text-primary">
            {post.author.charAt(0)}
          </span>
        )}
        <div className="flex flex-col">
          {post.author && <span className="text-sm font-semibold text-foreground">{post.author}</span>}
          <span className="text-[13px] text-muted-foreground">
            {[post.dateLabel, `${post.readMinutes} min read`].filter(Boolean).join(' · ')}
          </span>
        </div>
        <div className="flex-1" />
        <a
          href="/blog/rss.xml"
          data-testid="blog-rss-link"
          title="Subscribe to the feed"
          className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-muted-foreground no-underline hover:text-foreground"
        >
          <Rss className="h-[15px] w-[15px]" />
          Subscribe
        </a>
      </div>

      <BlogCover motif={post.motif} ratio="aspect-[16/8]" className="mt-8 rounded-2xl" />

      <div
        data-testid="blog-post-body"
        className="mt-9 font-serif text-[1.15rem] leading-[1.75] text-foreground [&_a]:font-semibold [&_a]:text-primary [&_a]:underline [&_blockquote]:my-6 [&_blockquote]:border-l-[3px] [&_blockquote]:border-ember [&_blockquote]:pl-5 [&_blockquote]:text-xl [&_blockquote]:italic [&_code]:rounded [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.88em] [&_h2]:mt-10 [&_h2]:mb-3.5 [&_h2]:text-2xl [&_h2]:font-bold [&_h2]:tracking-tight [&_h3]:mt-7 [&_h3]:mb-2.5 [&_h3]:text-xl [&_h3]:font-bold [&_img]:my-6 [&_img]:rounded-lg [&_li]:mb-2 [&_ol]:mb-5 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:mb-[18px] [&_pre]:my-6 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:border [&_pre]:border-border [&_pre]:bg-card [&_pre]:p-4 [&_pre]:font-mono [&_pre]:text-[0.85em] [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_ul]:mb-5 [&_ul]:list-disc [&_ul]:pl-6"
        dangerouslySetInnerHTML={{ __html: post.bodyHtml }}
      />

      {(prev || next) && (
        <nav data-testid="blog-post-nav" aria-label="More posts" className="mt-12 grid gap-4 border-t border-border pt-8 sm:grid-cols-2">
          {prev ? (
            <a
              href={`/blog/${prev.slug}`}
              data-testid="blog-post-prev"
              className="group flex flex-col gap-1 rounded-lg border border-border bg-card p-4 no-underline transition-colors hover:border-primary/40"
            >
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                <ArrowLeft className="h-3.5 w-3.5" />
                Previous
              </span>
              <span className="font-serif text-base font-bold text-foreground group-hover:text-primary">{prev.title}</span>
            </a>
          ) : (
            <span aria-hidden="true" />
          )}
          {next && (
            <a
              href={`/blog/${next.slug}`}
              data-testid="blog-post-next"
              className="group flex flex-col gap-1 rounded-lg border border-border bg-card p-4 text-right no-underline transition-colors hover:border-primary/40 sm:col-start-2"
            >
              <span className="inline-flex items-center justify-end gap-1.5 text-xs font-semibold text-muted-foreground">
                Next
                <ArrowRight className="h-3.5 w-3.5" />
              </span>
              <span className="font-serif text-base font-bold text-foreground group-hover:text-primary">{next.title}</span>
            </a>
          )}
        </nav>
      )}

      <div className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-6">
        <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
          <Rss className="h-[17px] w-[17px] text-ember-strong" />
          <span>
            New posts land in the feed first.{' '}
            <a href="/blog/rss.xml" className="font-semibold text-ember-strong hover:underline">
              Subscribe
            </a>
            .
          </span>
        </div>
        <a
          href="/#waitlist"
          className="inline-flex items-center justify-center rounded-md border border-border bg-secondary px-4 py-2.5 text-sm font-semibold text-secondary-foreground no-underline transition-colors hover:bg-accent"
        >
          Join the waitlist
        </a>
      </div>
    </article>
  )
}
