# Fixtures

## `2026-11-24_10-15-42-capture.md`: the AC 22 vault exemplar

A **synthetic capture** in the exact shape the obsidian-riverbed plugin writes into a vault.
It is the acceptance criterion's subject: `captureTemplateExemplar.test.ts` renders
`DEFAULT_BODY_TEMPLATE` from values parsed back out of this file and asserts the result is
byte-identical to it. The article, the people and the links are invented; every link points at
`example.com` or `example.org`.

It replaced a real capture delivered into Nick's vault on 2026-07-26 against production v1.1.0.
That capture was a copied news article, which a public repository cannot carry
(nick-vogel/riverbed#220). The replacement keeps that capture's shape: the same six header lines,
the blank line, the converter's `  |  ` byline and stray ` | ` line, inline links, curly quotes,
escaped brackets, and a closing heading with one trailing newline.

**It is committed so the check cannot skip.** The gate previously read the exemplar from
`VAULT_EXEMPLAR_PATH` and passed silently when that was unset, which meant AC 22 could only
ever be proven by hand. The env var still overrides this file, and is now the way to certify a
fresh real capture; a path that is set but missing fails rather than falling back here.

**Replacing it is a deliberate act.** If the default template changes shape, this file no
longer matches. The right fix is a real capture rendered by the new template, checked through
`VAULT_EXEMPLAR_PATH`, and then a synthetic file rewritten in that capture's shape. Never edit
this file to match a template change by itself.

## Conversion fixtures

`article-full.html` and `article-quotes.html` are **real article HTML produced by this repo's own `extractFromHtml`**
(`src/lib/extractFromHtml.ts`), not hand-written markup, so the converter is tested against the
shape Readability actually emits, including its attribute noise, wrapper divs and
highlighter `<span>`s. Every retained node is byte-identical to Readability's output; the
only editorial act was *selecting* which of its subtrees to keep, to get the files down to a
few KB.

| File | Source | Author | License |
|---|---|---|---|
| `article-full.html` | GitHub Docs, ["Workflow syntax for GitHub Actions"](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax) | GitHub, Inc. and the [github/docs](https://github.com/github/docs) contributors | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `article-quotes.html` | Wikipedia, ["Regular expression"](https://en.wikipedia.org/wiki/Regular_expression) | Wikipedia contributors ([page history](https://en.wikipedia.org/w/index.php?title=Regular_expression&action=history)) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |

Excerpted for testing only. The excerpts are modified: whole subtrees were dropped to reduce
the size, and nothing inside a kept subtree was changed. The image the Wikipedia excerpt links,
[`Antony08.gif`](https://en.wikipedia.org/wiki/File:Antony08.gif), is referenced by URL and not
stored here. Absolute URLs inside the fixtures resolve against
`https://example.com/a`, the base URL passed to `extractFromHtml` when they were generated.

## Why two files, when the plan called for one

The plan specified a single real article containing all five constructs (headings, nested
lists, blockquotes, GFM tables, fenced code). **No such article was found.** 22 candidates
were fetched and run through `extractFromHtml`: docs sites (GitHub, Kubernetes, MDN, Django,
PEP 8, SQLite, the Rust book and reference), engineering blogs (Go, Rust, Cloudflare) and
Wikipedia. The best scored 4 of 5. Blockquote is the holdout: modern docs sites render notes
and callouts as styled `<div>`s, so the sites that have real `<blockquote>`s (Wikipedia,
SQLite) are the same ones that don't emit `<pre><code>`, and vice versa. **No candidate had
both `<blockquote>` and `<pre><code>`.**

Rather than hand-write the missing constructs (which is what the plan chose a real article to
avoid), the fixture is split in two, both still real Readability output:

- `article-full.html`: headings, nested lists, GFM table, `pre > code` fenced code
- `article-quotes.html`: blockquote, bare `<pre>` (no `<code>`), and a `<figure>`/`<figcaption>`
  with an image

The second file also covers a case the plan did not anticipate: **bare `<pre>` with no `<code>`
child**, which is what Wikipedia, Django's docs, PEPs and SQLite's docs all emit. turndown's
built-in code rules both require `pre > code`, so a bare `<pre>` was falling through to
ordinary block handling, losing the fence *and* markdown-escaping the code (`SELECT *` became
`SELECT \*`). See the `fencedPre` rule in `../articleToMarkdown.ts`.
