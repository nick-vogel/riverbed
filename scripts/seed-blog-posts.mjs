// Seed the launch blog posts (UI-overhaul Phase 4, AC 19). Creates each post that
// is missing, and is how a fresh dev DB (and production) gets the launch content.
// The posts are edited in the admin, so one that exists is left alone unless you
// name its slug, and naming slugs writes only those. Topics approved by Nick 2026-07-24: what
// RSS still solves, choosing a feed reader, save-with-why, and markdown-vault
// reading workflows. No em-dashes anywhere (site copy rule).
//
// Usage: BASE_URL=http://localhost:3200 node scripts/seed-blog-posts.mjs
//        node scripts/seed-blog-posts.mjs save-with-why   # overwrite this one

import { requireLane } from './lib/lane.mjs'

const BASE = (await requireLane({ server: true })).base
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

let COOKIE = null
const api = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `JWT ${token}` } : {}),
      ...(COOKIE ? { Cookie: COOKIE } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  let json = null
  try {
    json = await res.json()
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json }
}

// --- lexical node builders (full shapes; the converter renders these directly) -
const txt = (text, format = 0) => ({ type: 'text', detail: 0, format, mode: 'normal', style: '', text, version: 1 })
const kids = (children) => children.map((c) => (typeof c === 'string' ? txt(c) : c))
const para = (...children) => ({ type: 'paragraph', format: '', indent: 0, version: 1, direction: 'ltr', children: kids(children) })
const heading = (tag, text) => ({ type: 'heading', tag, format: '', indent: 0, version: 1, direction: 'ltr', children: [txt(text)] })
const h2 = (text) => heading('h2', text)
const h3 = (text) => heading('h3', text)
const quote = (text) => ({ type: 'quote', format: '', indent: 0, version: 1, direction: 'ltr', children: [txt(text)] })
const li = (children, value) => ({ type: 'listitem', value, format: '', indent: 0, version: 1, direction: 'ltr', children: kids(children) })
const ul = (items) => ({
  type: 'list',
  listType: 'bullet',
  tag: 'ul',
  start: 1,
  format: '',
  indent: 0,
  version: 1,
  direction: 'ltr',
  children: items.map((it, i) => li(Array.isArray(it) ? it : [it], i + 1)),
})
const codeBlock = (text) => ({
  type: 'code',
  format: '',
  indent: 0,
  version: 1,
  direction: 'ltr',
  language: '',
  children: [txt(text)],
})
const bold = (text) => txt(text, 1)
const link = (url, text) => ({
  type: 'link',
  format: '',
  indent: 0,
  version: 3,
  direction: 'ltr',
  fields: { linkType: 'custom', newTab: false, url },
  children: [txt(text)],
})
const body = (children) => ({ root: { type: 'root', format: '', indent: 0, version: 1, direction: 'ltr', children } })

const POSTS = [
  {
    slug: 'what-rss-still-solves',
    title: 'What RSS still solves in 2026',
    category: 'Guides',
    motif: 'river',
    author: 'Nick Vogel',
    authorRole: 'Riverbed',
    publishedDate: '2026-07-21T00:00:00.000Z',
    excerpt:
      'Algorithms decide what most people read. RSS is the quiet alternative that still works: you pick the sources, you see everything they publish, and nothing sits between you and the writing.',
    metaTitle: 'What RSS still solves in 2026 | Riverbed blog',
    metaDescription:
      'RSS is not dead. Here is what a feed reader still does better than any algorithm: complete, chronological, account-free reading you actually control.',
    body: body([
      para(
        'Most people in 2026 read what a recommendation engine hands them. Open any app and a model decides the order, hides most of what your sources published, and quietly optimizes for time-on-screen rather than for you. It works, in the sense that there is always something to tap. It fails at the thing reading is supposed to do, which is to let you follow the writers and outlets you actually chose.',
      ),
      para('RSS is the boring, durable answer to that problem, and it still works the way it always did.'),
      h2('What a feed reader actually gives you'),
      para('Three things, and they are the three things an algorithmic feed takes away.'),
      ul([
        [bold('Completeness. '), 'You see every post a source publishes, not the slice a ranking model surfaced. Nothing is dropped because it did not test well.'],
        [bold('Chronology. '), 'Newest first, in plain order. No resurfacing of a week-old post because it is suddenly getting engagement.'],
        [bold('No account in the middle. '), 'You subscribe to a URL. The publisher does not know it is you, cannot profile your reading, and cannot change the deal later.'],
      ]),
      para(
        'That last one matters more every year. When you follow a site through its feed, there is no login, no tracking pixel deciding what you see next, and no platform sitting between you and the writing that can change the terms whenever it wants.',
      ),
      h2('But is not RSS dead?'),
      para(
        'It is quieter than it was, and that is the whole appeal. The format never went anywhere. Most blogs, news sites, newsletters, podcasts, YouTube channels, and even a lot of Mastodon and forum software still publish a feed, often without advertising it. The readers are still here too. What changed is that feeds stopped being a headline and went back to being infrastructure, which is exactly where a good protocol belongs.',
      ),
      quote('A feed is a promise that a source keeps to you directly, with nothing in between. That promise is worth more now than it was ten years ago.'),
      h2('Where Riverbed fits'),
      para(
        'Riverbed is a feed reader with one strong opinion: the things you choose to keep should be yours. You read your sources in order, and when something is worth holding onto, you save it with a single line about why it mattered. That save becomes a plain markdown file in a vault you own, not a row in a database we control.',
      ),
      para(
        'If you have been meaning to get off the algorithmic treadmill, a feed reader is still the most direct way to do it. You pick the sources. You see everything. You keep what matters, in files that outlive any one app.',
      ),
    ]),
  },
  {
    slug: 'choosing-a-feed-reader',
    title: 'Choosing a feed reader: a Feedly alternative that fits how you read',
    category: 'Guides',
    motif: 'teal',
    author: 'Nick Vogel',
    authorRole: 'Riverbed',
    publishedDate: '2026-07-14T00:00:00.000Z',
    excerpt:
      'Feedly, Inoreader, NetNewsWire, Lire: the readers all sync the same feeds. What separates them is what happens after you read. Here is how to choose.',
    metaTitle: 'Choosing a feed reader: a Feedly alternative | Riverbed blog',
    metaDescription:
      'Every feed reader syncs the same RSS. The real question is what happens to what you keep. A practical guide to choosing a Feedly alternative that fits how you read.',
    body: body([
      para(
        'If you are shopping for a feed reader, the comparison tables will drown you in features that barely differ. Feedly, Inoreader, NetNewsWire, Lire, and a dozen others all do the core job well: they fetch the same RSS, sync your unread count across devices, and show you a list. On the part everyone benchmarks, they are close to interchangeable.',
      ),
      para('So stop benchmarking the fetch. The question worth asking is what happens after you read something good.'),
      h2('The part that actually differs'),
      para('Reading is the easy half. Keeping is where readers quietly diverge, and where you will feel the difference a year from now.'),
      ul([
        [bold('Does saving mean anything? '), 'A star adds a row to a list you never revisit. The better question is whether the app helps you remember why you kept a thing, not just that you did.'],
        [bold('Who owns what you keep? '), 'When your saved articles live only inside the reader, leaving means losing them. When they land in files you control, the app is replaceable and your library is not.'],
        [bold('What does it know about you? '), 'Some readers build a profile of everything you open. A reader that fetches on your behalf and keeps no reading-history profile is a real difference, not a marketing line.'],
        [bold('Can you bring your feeds in and out? '), 'OPML import and export is the table stakes that tells you whether you are a customer or a hostage. If you cannot leave with your subscriptions, that is the answer.'],
      ]),
      h2('A short, honest way to choose'),
      para(
        'Pick the reader whose answer to "what happens to what I keep" matches how you actually work. If you never revisit saved articles, optimize for a fast triage flow and do not overthink it. If you do go back to things, weigh the keeping model heavily, because that is the feature you will live inside.',
      ),
      quote('The readers are a commodity on sync. They are not a commodity on what they do with the things you choose to keep.'),
      h2('Where Riverbed lands'),
      para(
        'Riverbed is built for the second kind of reader. It syncs your feeds like everything else, but when you keep an article it asks for one line about why, and writes the result to a markdown vault you own. Import your Feedly or NetNewsWire subscriptions with OPML, keep your folders intact, and start keeping things in a way you will actually return to.',
      ),
    ]),
  },
  {
    slug: 'save-with-why',
    title: 'Save with a reason, not a star',
    category: 'Product',
    motif: 'ember',
    featured: true,
    author: 'Nick Vogel',
    authorRole: 'Riverbed',
    publishedDate: '2026-07-07T00:00:00.000Z',
    excerpt:
      'A star is a promise you rarely keep. Riverbed asks for one line: why does this matter to you? That line is the difference between a hoard of bookmarks and a library you revisit.',
    metaTitle: 'Save with a reason, not a star | Riverbed blog',
    metaDescription:
      'Bookmarks pile up and never get revisited. Riverbed asks for one line on why you kept something, and writes it to a vault you own. Here is why that changes everything.',
    body: body([
      para(
        'A star is the laziest promise in software. You tap it, a list gets one item longer, and you never look at that list again. Everyone who has used a read-it-later app knows the feeling of a saved folder that has quietly become a graveyard. The saving was never the problem. The problem is that a saved thing carried no reason.',
      ),
      h2('The one line that changes everything'),
      para(
        'When you keep an article in Riverbed, we ask for a single line: why does this matter to you? Not a tag, not a folder, a sentence. It takes three seconds, and it changes what the save is for.',
      ),
      para(
        'Months later, when you are looking for that half-remembered piece, the why-line is what you actually search against. It is how you wrote it, in your own words, at the moment it mattered. That is a far better index than a title you skimmed and a star you tapped on autopilot.',
      ),
      quote('That line is the difference between a hoard of bookmarks and a library you can actually revisit.'),
      h2('Where it goes'),
      para(
        'Every save becomes a markdown file in a vault you own. The article, the source, and your why-line, written to disk. Here is roughly what one looks like:',
      ),
      codeBlock(
        [
          '---',
          'title: What RSS still solves in 2026',
          'source: riverbed.blog',
          'saved: 2026-07-21',
          '---',
          '',
          '> Why I kept this: the clearest case I have',
          '> read for owning your own feeds.',
        ].join('\n'),
      ),
      h3('What that unlocks'),
      ul([
        'Your reading outlives any one app, because the files are plain markdown.',
        'Search that actually works, because you wrote the index yourself.',
        ['Nothing to export later. It is ', bold('already yours'), '.'],
      ]),
      h2('A warm point in a cool app'),
      para(
        'Riverbed is blue almost everywhere: the water, the river, the navigation. The save gesture is the single place we let ember through, because keeping something is the one warm, deliberate act in a reader. It should feel like it. Read widely, keep deliberately, and own what you keep.',
      ),
    ]),
  },
  {
    slug: 'markdown-vault-reading-workflows',
    title: 'Reading into a vault you own: markdown workflows for RSS',
    category: 'Guides',
    motif: 'slate',
    author: 'Nick Vogel',
    authorRole: 'Riverbed',
    publishedDate: '2026-06-30T00:00:00.000Z',
    excerpt:
      'If you keep notes in Obsidian or a plain folder of markdown, your reading should land there too. Here is a workflow that turns articles you keep into durable notes you own.',
    metaTitle: 'Markdown vault reading workflows for RSS | Riverbed blog',
    metaDescription:
      'A reading workflow for Obsidian and plain-markdown note-takers: subscribe with RSS, keep what matters with a why-line, and write it straight to a vault you own.',
    body: body([
      para(
        'If you already keep notes in Obsidian, Logseq, or a plain folder of markdown files, you have made a quiet bet: that plain text you own will outlast any app you happen to use this year. It is a good bet. The odd thing is that most people who make it for their notes do not make it for their reading.',
      ),
      para(
        'Reading tends to live in a silo. Bookmarks pile up in a browser, saves accumulate in a read-it-later app, and none of it ever reaches the vault where your actual thinking happens. The workflow below closes that gap.',
      ),
      h2('The shape of the workflow'),
      ul([
        [bold('Subscribe with RSS. '), 'Follow your sources by feed, so you see everything they publish in order, with no algorithm in the way.'],
        [bold('Read, then decide. '), 'Most of what you read is worth reading once and letting go. The point is not to keep everything.'],
        [bold('Keep with a reason. '), 'When something is worth holding onto, write one line about why, and send it to your vault instead of a silo.'],
      ]),
      h2('What lands in the vault'),
      para(
        'A kept article becomes a single markdown file: frontmatter with the title, source, and date, and your why-line in the body. Something like this:',
      ),
      codeBlock(
        [
          '---',
          'title: The Web We Lost',
          'source: example.com',
          'saved: 2026-06-30',
          'tags: [reading, ownership]',
          '---',
          '',
          '> Why I kept this: the sharpest argument',
          '> I have for owning your own feeds.',
        ].join('\n'),
      ),
      para(
        'Because it is a plain file in your own folder tree, it is greppable, linkable, and portable. It shows up in your daily notes search alongside everything else you think about, which is the entire point of keeping a vault.',
      ),
      h2('Why plain files win'),
      ul([
        'They outlive the app. Any markdown editor can open them in ten years.',
        'They are searchable with tools you already trust, from your editor to ripgrep.',
        'They link into the rest of your notes, so a kept article can feed a project, an essay, or a second read.',
      ]),
      quote('Your notes are already plain text you own. Your reading should land in the same place, on the same terms.'),
      h2('How Riverbed does it'),
      para(
        'Riverbed reads your feeds and, when you keep something, writes it straight to your vault through a small outbox, using a template you control. The first client is an Obsidian companion, but the format is just markdown written to a folder, so it is not tied to any one app. Subscribe, read, keep what matters, and watch it show up where your thinking already lives.',
      ),
    ]),
  },
  {
    slug: 'hidden-rss-feeds-reddit-github-youtube-and-more',
    title: 'Hidden RSS feeds: Reddit, GitHub, YouTube, and more sites that still publish one',
    category: 'Guides',
    motif: 'dusk',
    author: 'Nick Vogel',
    authorRole: 'Riverbed',
    publishedDate: '2026-07-29T00:00:00.000Z',
    excerpt:
      'Reddit, GitHub, and YouTube all still publish RSS. None of them link to it anywhere. The URL patterns for each, tested and working, plus how to find a feed on almost any other site.',
    metaTitle: 'Hidden RSS feeds: Reddit, GitHub, YouTube, and more | Riverbed blog',
    metaDescription:
      'Reddit, GitHub, YouTube, Mastodon, and Stack Overflow all still expose RSS feeds, they just stopped advertising them. Verified URL patterns for each, plus how to find one on any other site.',
    body: body([
      para(
        'Reddit, GitHub, and YouTube all still publish RSS feeds for pretty much everything on their sites. You\'d never know it from the pages themselves. No feed icon, no mention in settings, nothing. The feeds work fine. They\'re just unlisted.',
      ),
      para(
        'I tested every URL pattern in this post before writing it, because a lot of the "hidden RSS feeds" posts out there are recycling each other from 2019. Here\'s what actually works today, where the rate limits are, and how to find a feed on almost any site that still has one.',
      ),
      h2('Reddit: add .rss to almost any URL'),
      para(
        'Stick .rss on the end of a subreddit, a user profile, a search, or a multireddit, before any query string, and you get a working feed. It survived the 2023 API changes that killed off most of the third-party Reddit ecosystem, and it still works today.',
      ),
      codeBlock(
        ['https://www.reddit.com/r/technology/.rss', 'https://www.reddit.com/r/technology/top/.rss?t=week', 'https://www.reddit.com/user/some-username/.rss'].join(
          '\n',
        ),
      ),
      para('The same sort and time filters the website supports work in the URL too, so a weekly top-posts feed for a subreddit is one query string away.'),
      para(
        'One caveat, and I hit it myself while testing. Reddit rate-limits these endpoints hard, roughly one request per IP every 30 to 60 seconds. My first request came back with a valid feed and a header saying I had zero requests left. The second one got a 429. So if you paste a few subreddit feeds into your browser back to back and they start failing, that\'s a rate limit, not the feeds being broken. A feed reader stays under the limit by spreading its fetches out on a schedule instead of loading everything at once. Adding several in a row is just slow, because each one waits its turn.',
      ),
      h2('GitHub: three feeds per repo, zero setup'),
      para('Every public GitHub repo exposes Atom feeds for releases, tags, and commits. No configuration, no token, nothing to enable.'),
      codeBlock(
        [
          'https://github.com/:owner/:repo/releases.atom',
          'https://github.com/:owner/:repo/tags.atom',
          'https://github.com/:owner/:repo/commits.atom',
        ].join('\n'),
      ),
      para(
        'The releases feed is the one I\'d recommend. Subscribe to it for the dependencies you work with, and you find out the moment a maintainer cuts a release instead of whenever you next remember to check the repo.',
      ),
      h2('YouTube: a feed for every channel, no API key'),
      para('Every public YouTube channel exposes an XML feed of its 15 most recent uploads. No login, no API quota to burn through.'),
      codeBlock(['https://www.youtube.com/feeds/videos.xml?channel_id=CHANNEL_ID'].join('\n')),
      para(
        'The channel ID is the part of a /channel/ URL that starts with "UC". If all you have is a handle URL (/@somechannel), you need to visit the channel to resolve it to the ID first, but once you have that, the feed just works. It\'s also the closest you can get to a subscriptions page that YouTube doesn\'t reorder for you.',
      ),
      h2('Mastodon: .rss works on profiles and hashtags'),
      para('Any Mastodon instance serves RSS for a public profile or a hashtag page. Append .rss to the URL. I tested both patterns against mastodon.social and both came back clean.'),
      codeBlock(['https://mastodon.social/@username.rss', 'https://mastodon.social/tags/rss.rss'].join('\n')),
      para('You only get that account\'s public posts. No boosts you didn\'t ask for, no algorithm deciding what sits on top. Just the posts, in the order they were written.'),
      h2('Stack Overflow: a feed for every tag'),
      para('Every tag page on Stack Overflow exposes an Atom feed of new questions. No account, no key.'),
      codeBlock(['https://stackoverflow.com/feeds/tag/typescript'].join('\n')),
      para(
        'Swap in whatever you follow, a language, a framework, a library. Watching a tag\'s feed is a surprisingly fast way to notice when a breaking change starts confusing everyone at once.',
      ),
      h2('How to find a feed on any other site'),
      para(
        'Not every site is this tidy about it, but plenty still declare a feed inside the page itself. View the page source and search for this in the head:',
      ),
      codeBlock(['<link rel="alternate" type="application/rss+xml" href="...">'].join('\n')),
      para(
        'WordPress, Ghost, and most static-site blogs (Hugo, Jekyll, plenty of hand-built Next.js sites) still emit that tag, years after the visible icon disappeared. And when the tag isn\'t there, the URL is often guessable anyway. Try /feed, /feed/, /rss, /rss.xml, or /atom.xml on the site root or a section. It won\'t always work, but it works far more often than you\'d think.',
      ),
      h2('Why the feeds are all hidden'),
      para(
        'So why do these companies keep the feeds running and hide them at the same time? Because RSS costs almost nothing to serve, and a feed gives them nothing to count. A subscriber in a feed reader doesn\'t see ads, doesn\'t log in, and can\'t be recommended anything. Every company on this list would rather you follow them inside their app, where your attention can be measured and sold. The feed stayed because removing it would break tooling people rely on. The icon left because advertising the feed costs them money.',
      ),
      quote('None of these feeds needed an API key, a developer account, or anyone\'s permission. They were already public.'),
      h2('Using them in Riverbed'),
      para(
        'Once you have a feed URL, Riverbed treats it like any other subscription. Paste it in, and it reads in order next to everything else you follow. If you\'re still choosing between readers, see ',
        link('/blog/choosing-a-feed-reader', 'choosing a feed reader'),
        ', and if you want the bigger argument for RSS itself, that\'s ',
        link('/blog/what-rss-still-solves', 'what RSS still solves in 2026'),
        '.',
      ),
    ]),
  },
  {
    slug: 'why-i-built-my-own-rss-reader',
    title: 'Why I Built My Own RSS Reader',
    category: 'Guides',
    motif: 'ember',
    author: 'Nick Vogel',
    authorRole: 'Riverbed',
    publishedDate: '2026-08-01T15:00:00.000Z',
    excerpt:
      'I\'ve read in feed readers for years, marked things as read, and moved on. Nothing I read ever went anywhere. Riverbed exists because reading without doing anything about it wasn\'t enough.',
    metaTitle: 'Why I built my own RSS reader | Riverbed blog',
    metaDescription:
      'I read in feed readers for years, marked things as read, and moved on. Riverbed exists because reading without acting on it was not enough. The honest story, including who should not use it.',
    body: body([
      para(
        'I decided years ago that there had to be a better way to use an RSS reader. I\'ve tried many over the years, and none gave me a way to act on anything I\'d read. I would read something, mark it as read, and move on.',
      ),
      para(
        'RSS is still a great way to stay informed on the topics you care about without visiting a bunch of sites. But reading without action leaves a lot on the table. I wanted a reader where I could read stories from sources I trust and then do something about them. Nobody built that, so I did.',
      ),
      h2('Where the other readers lost me'),
      para(
        'Feedly came closest to what I wanted, and I used it for free for years. Even so, it falls short, with a sometimes clunky UI and a mess of feed management. For a long while my complaint was that it didn\'t accept webp images. Now I don\'t think a feed reader needs images at all. I\'m not in there for media or clickbait thumbnails. I want the meat and I want out.',
      ),
      para(
        'And to be fair to Feedly: it was reliable the whole time I used it. Fear of the service dying was never my reason for building. Building bought me something else. Since I made Riverbed and use it every day, I know it isn\'t going anywhere, and I know I can make it better each day.',
      ),
      h2('My thoughts belong to me'),
      para(
        'Most feed readers make it hard to export your reading and your learning in any meaningful way. If my notes and thoughts are trapped in an app, they don\'t do much for me. My thoughts belong to me, and they should end up wherever they benefit me most.',
      ),
      para(
        'For me that\'s a markdown directory I call my second brain. Everything I\'ve read and learned lands there as plain files, sorted so that both I and my AI assistant can work with it. That\'s the ownership that means something to me. Not a data-export button buried in settings, but my reading landing, automatically, in files I control.',
      ),
      h2('What Riverbed refuses to do'),
      para(
        'I don\'t plan on putting ads in the feed. Algorithmic serving is off the table too. I don\'t want to be another place that pulls readers into an endless scroll just for ad revenue. And as much as I can help it, outside of rendering what a feed itself contains, I don\'t use images. The point is the reading.',
      ),
      para(
        'Riverbed also has a triage mode, for when you\'re reading for information with intent. Nothing gets marked as read unless you deem it so. And if you want to save an article, you have to say why. There are no lazy saves here.',
      ),
      para(
        'All of this has a cost. If you want a pretty, magazine-style reader full of images, or an app that guesses what you\'ll like, Riverbed will feel spartan. That\'s by design, and it\'s not for everyone.',
      ),
      h2('The unread count'),
      para(
        'When an unread count gets too high, it gives me anxiety. So Riverbed handles it two ways. When you add a new feed, you choose how many posts to bring in, instead of inheriting a thousand-item backlog. And there\'s a river mode that marks items as read as you scroll, so you can catch the headlines and the first couple of sentences, decide whether to click in, and never think about marking anything.',
      ),
      h2('Who shouldn\'t use it'),
      para(
        'If you just want to mark things as read, or move articles into a read-later tab you\'ll never open again, you don\'t need Riverbed. Feedly or any of the established readers will serve you fine. Riverbed is for people who want their learning stored somewhere external, in their own vault or a hosted directory through Riverbed, where they\'ll actually use it later.',
      ),
      h2('If Riverbed disappeared tomorrow'),
      para(
        'If Riverbed disappeared tomorrow, my feeds would survive. My future learning would wither.',
      ),
      para(
        'That\'s the idea in two sentences. Saving an article with the reason I saved it, and having that flow from an outbox directly into my second brain on a schedule, means I never forget about a great post again. The reading was never the hard part. Keeping what the reading taught you is, and that\'s the problem I built Riverbed to solve.',
      ),
    ]),
  },
  {
    slug: 'rss-to-obsidian-reading-workflow',
    title: 'My Reading Workflow: RSS to Obsidian, With Nothing Lost in Between',
    category: 'Guides',
    motif: 'teal',
    author: 'Nick Vogel',
    authorRole: 'Riverbed',
    publishedDate: '2026-08-01T12:00:00.000Z',
    excerpt:
      'I read feeds a few times a day, save the good ones with a reason why, and every save is stored as a markdown file in my Obsidian vault. Here\'s the whole process, including the part an AI assistant does.',
    metaTitle: 'My reading workflow: RSS to Obsidian | Riverbed blog',
    metaDescription:
      'Read by feed, save with a reason, and store every keep as markdown in an Obsidian vault. A complete daily RSS-to-Obsidian workflow, including the AI-assistant sorting step.',
    body: body([
      para(
        'Here\'s my process in one paragraph. I read my feeds in Riverbed a few times a day. When something\'s worth keeping, I save it with a sentence about why. That save becomes a markdown file in my second brain, an Obsidian vault, where an AI assistant sorts it and enriches it for research, future writing, or quick reference. Reading in, markdown out, nothing lost in between.',
      ),
      para(
        'That\'s the workflow. The rest of this post is how each piece works day to day.',
      ),
      h2('When I actually read'),
      para(
        'I open my reader a few times a day. If I need a brain break from coding, or I\'m just hanging out on the couch, that\'s a great time to open Riverbed and swipe through a couple of articles. I use it on my phone as a progressive web app and on my computer.',
      ),
      para(
        'I don\'t spend energy deciding what gets read now versus later. A few trusted sources I\'ll read immediately. If something\'s interesting but needs more investigation, I save it. If the headline doesn\'t do anything for me, I skip it. That\'s my entire triage system, and it keeps me informed without getting overwhelmed.',
      ),
      h2('The save'),
      para(
        'When something\'s worth keeping, I use Riverbed\'s save-with-why. The why-line is a sentence or two, just long enough for me to remember why it was worth coming back to. I always write one because the app doesn\'t let a save through without a reason. That constraint sounds arbitrary, but it\'s why the system works. A save with a why is a note, and a save without one is a bookmark I know I\'ll never open again.',
      ),
      para(
        'From there, Riverbed writes a markdown file of the full content, important information about the article included, to my vault through an outbox on a schedule. I don\'t copy-and-paste anything, I don\'t clip anything, I don\'t share-sheet anything.',
      ),
      h2('Where it ends up: an inbox I never touch'),
      para(
        'Everything goes to an inbox folder, and I don\'t touch it after that. My AI assistant sorts through the inbox using my why-lines, asks questions when it isn\'t sure what goes where, and files each save into a research library. I don\'t worry about organizing it "right," because there\'s a set of written instructions for how sorting works, and when something feels off, I think it through and update the instructions.',
      ),
      para(
        'I may not have a video ready to make or a blog post to write right then, but I know I will. When that day comes, my second brain ties the related topics together, and I come in and add the original thought. Reading I did months ago keeps paying off.',
      ),
      h2('What I used before (the graveyard)'),
      para(
        'Before I had a second brain, saved things were just lost to the ether, or they\'d end up in Apple Notes, buried in a Safari read-later list, lost somewhere in an unstructured vault, or forgotten entirely. Once the second brain existed, I ran the Obsidian web clipper and the iOS share sheet for a while. That worked, but it needed me to do the moving every time. I wanted that streamlined, so I built it.',
      ),
      h2('The weak point of Riverbed'),
      para(
        'The process is tied to Obsidian, and that\'s a real limitation, not a footnote. The outbox writes markdown, and today the client that picks it up is the Obsidian plugin, so this workflow asks you to be an Obsidian person first. My own vault is synced, and I still know that sync is the single thread the archive hangs on. If I lost it, the reading would keep working and the keeping would stop, which is exactly backwards from what I built this for.',
      ),
      para(
        'So I\'d like more destinations over time, Notion among them, and a hosted option in Riverbed itself for people who don\'t keep a vault at all. That\'s the direction this is heading. I\'m building what I need first and widening it from there, and I\'d rather tell you the shortfalls plainly than pretend they aren\'t there.',
      ),
      h2('If you\'re starting with 500 bookmarks'),
      para(
        'First, be honest about which of the 500 you\'ll actually read. You saved them once, so maybe there\'s something useful in there, and maybe not. Either way: feed the list to your AI assistant, let it interview you to figure out what\'s still important to you, delete the rest, and enrich what remains. Then start this loop going forward, reading by feed, saving with a reason, and letting the vault fill up with things you can actually find again.',
      ),
    ]),
  },
]

// Before any auth, so a typo cannot burn a one-time sign-in code.
const KNOWN_POSTS = POSTS.map((post) => post.slug)
const requested = process.argv.slice(2)
const unknown = requested.filter((s) => !KNOWN_POSTS.includes(s))
if (unknown.length) {
  console.error(`unknown post(s): ${unknown.join(', ')}. Known: ${KNOWN_POSTS.join(', ')}`)
  process.exit(1)
}

// --- write -------------------------------------------------------------------
let token = (await api('POST', '/users/login', { body: ADMIN })).json?.token ?? null
if (!token) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  token = first.json?.token ?? (await api('POST', '/users/login', { body: ADMIN })).json?.token
}
if (!token) {
  // Riverbed prod is purposefully passwordless (Better Auth): sign in via email
  // OTP, same flow as access-matrix.mjs. Set OTP=<code> after the email arrives,
  // or run interactively and paste it at the prompt. Session cookie carries auth.
  const email = process.env.ADMIN_EMAIL || ADMIN.email
  let otp = process.env.OTP
  if (!otp) {
    await fetch(`${BASE}/auth/email-otp/send-verification-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, type: 'sign-in' }),
    })
    const { createInterface } = await import('node:readline/promises')
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    otp = (await rl.question(`sign-in code emailed to ${email}: `)).trim()
    rl.close()
  }
  const signIn = await fetch(`${BASE}/auth/sign-in/email-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, otp }),
  })
  COOKIE = signIn.headers.get('set-cookie')?.split(';')[0] ?? null
  if (!signIn.ok || !COOKIE) {
    console.error('seed-blog-posts: cannot authenticate (password login and OTP sign-in both failed)')
    process.exit(1)
  }
}

const targets = requested.length ? POSTS.filter((post) => requested.includes(post.slug)) : POSTS
const failed = []
const leftAlone = []
for (const post of targets) {
  const existing = (await api('GET', `/posts?where[slug][equals]=${post.slug}&limit=1&depth=0`, { token })).json?.docs?.[0]
  if (existing && !requested.length) {
    console.log(`left alone  ${post.slug} (exists)`)
    leftAlone.push(post.slug)
    continue
  }
  const payloadBody = { ...post, _status: 'published' }
  const r = existing
    ? await api('PATCH', `/posts/${existing.id}`, { token, body: payloadBody })
    : await api('POST', '/posts', { token, body: payloadBody })
  console.log(`${existing ? 'updated' : 'created'}  ${post.slug} (${r.status})`)
  if (r.status >= 400) failed.push(`${post.slug} (${r.status})`)
}
const writes = targets.length - leftAlone.length
if (failed.length) {
  console.error(`seed-blog-posts: ${failed.length} of ${writes} writes failed: ${failed.join(', ')}`)
  process.exit(1)
}
console.log(`seed-blog-posts: ${writes} posts seeded, ${leftAlone.length} left alone`)
if (leftAlone.length) {
  console.log(`To overwrite a post, name it, e.g. \`node scripts/seed-blog-posts.mjs ${leftAlone[0]}\`.`)
}
