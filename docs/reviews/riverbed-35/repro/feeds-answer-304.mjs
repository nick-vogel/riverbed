const FEEDS = ['https://feeds.arstechnica.com/arstechnica/index', 'https://xkcd.com/atom.xml', 'https://daringfireball.net/feeds/main']
const agent = { 'User-Agent': 'feed-check/1.0' }
for (const url of FEEDS) {
  const first = await fetch(url, { headers: agent })
  await first.text()
  const conditional = { ...agent }
  if (first.headers.get('etag')) conditional['If-None-Match'] = first.headers.get('etag')
  if (first.headers.get('last-modified')) conditional['If-Modified-Since'] = first.headers.get('last-modified')
  const replay = await fetch(url, { headers: conditional })
  await replay.text()
  console.log(url, first.status, '->', replay.status)
}
