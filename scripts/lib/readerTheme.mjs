/**
 * Put a gate's browser into a named theme, and prove it landed.
 *
 * ⚠ SEEDING `payload-theme` IS NOT ENOUGH ON ANY READER SURFACE (#120). That key
 * only drives `InitTheme`'s stamp on `<html>`. The reader's authoritative theme
 * is `users.theme`, SSR-baked onto `[data-reader-root]`, and it defaults to
 * `system` — on which `reader.tsx` re-stamps `<html>` from `prefers-color-scheme`
 * on mount, overwriting the seeded value. Headless Chromium prefers light, so a
 * seed-only dark leg rendered the LIGHT palette and every dark-labelled
 * assertion in it measured the wrong theme while staying green.
 *
 * `assertThemeApplied` is the control that closes it, and it is the point of
 * this module: a gate calls it after the page settles, so a silent revert to
 * light fails the leg instead of passing under a `dark:` label.
 */
import { precondition } from './precondition.mjs'

/**
 * Which element's cascade a themed surface paints in, resolved in one place for
 * every gate that probes a token.
 *
 * The reader stamps `data-theme` on its own root; every other surface leaves it
 * on `<html>`, whose cascade is observed through `<body>`. A probe appended
 * anywhere else resolves the tokens of a cascade the surface does not paint in.
 *
 * Injected as SOURCE and `eval`ed inside `page.evaluate`, because the page's
 * own realm cannot see this module. `gate-feed-health.mjs` passes its contrast
 * helper the same way.
 */
export const CASCADE_HOST_SRC = String(() => {
  const readerRoot = document.querySelector('[data-reader-root][data-theme]')
  return {
    root: readerRoot ?? document.documentElement,
    host: readerRoot ?? document.body,
    onReaderRoot: readerRoot !== null,
  }
})

/**
 * Seed the shared key and write the server-side override the reader obeys.
 *
 * Call BEFORE the navigation that should come up themed: `addInitScript` applies
 * to the next load, and the override is SSR-baked, so both need the page to be
 * (re)loaded afterwards.
 *
 * ORDER MATTERS ON A REUSED PAGE. Each call leaves another init script behind
 * and they run in the order they were added, so it is the LAST call before a
 * load that decides the seeded key; a caller that wants an earlier theme back
 * must call again rather than rely on the earlier seed still being there.
 *
 * Both halves are preconditions, not assertions: a leg whose override never
 * landed measures the wrong palette rather than measuring a failure, so it must
 * abort instead of scoring a line (`precondition.mjs`).
 */
export async function applyTheme({ context, page, base, theme }) {
  await page.addInitScript((t) => window.localStorage.setItem('payload-theme', t), theme)
  const me = await context.request.get(`${base}/api/users/me`).then((r) => r.json())
  const id = me?.user?.id
  precondition(id, `${theme}: no authenticated user, so there is nobody to carry the theme override`)
  const res = await context.request.patch(`${base}/api/users/${id}`, { data: { theme } })
  precondition(res.ok(), `${theme}: the theme override was not written server-side (HTTP ${res.status()})`)
}

/**
 * Read the theme the page actually resolved, off the element that carries it.
 *
 * The token probe is appended INSIDE whichever element won the cascade, so it
 * resolves the same tokens the surface paints in rather than the ones
 * `document.body` happens to sit in.
 */
async function measureTheme(page) {
  return page.evaluate((cascadeSrc) => {
    const { root, host, onReaderRoot } = eval(cascadeSrc)()
    const probe = document.createElement('div')
    probe.style.backgroundColor = 'var(--sidebar)'
    host.appendChild(probe)
    const sidebar = getComputedStyle(probe).backgroundColor
    probe.remove()
    const channels = (color) => {
      const m = color.match(/rgba?\(([^)]+)\)/)
      return m ? m[1].split(',').map((x) => parseFloat(x)) : null
    }
    const luminance = (color) => {
      const parsed = channels(color)
      if (!parsed) return null
      const [r, g, b] = parsed.slice(0, 3).map((x) => {
        const s = x / 255
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const sidebarChannels = channels(sidebar)
    const sidebarLum = luminance(sidebar)
    return {
      rootTheme: root.getAttribute('data-theme'),
      // Named for the element it was read from, because the two disagree
      // whenever the bug this module exists for is back.
      stampedOn: onReaderRoot ? 'reader root' : 'html',
      sidebar,
      // An UNDEFINED `--sidebar` computes to `rgba(0, 0, 0, 0)`, whose luminance
      // is 0, so a missing token reads as the dark palette and would pass the
      // dark leg. Alpha is the only thing that tells the two apart.
      sidebarResolved: sidebarChannels !== null && (sidebarChannels.length < 4 || sidebarChannels[3] > 0),
      // Mid grey's luminance, measured the same way rather than transcribed, so
      // there is no constant here to mistype.
      darkerThanMidGrey: sidebarLum !== null && sidebarLum < luminance('rgb(128, 128, 128)'),
    }
  }, CASCADE_HOST_SRC)
}

/**
 * The control. Both axes have to agree: what the app says it resolved, and the
 * palette it actually painted.
 *
 * Leave the context's `prefers-color-scheme` at its default (light) wherever
 * this is used. Forcing `colorScheme: 'dark'` would let a dropped override still
 * produce a dark palette, which is the vacuity this replaces.
 *
 * Each message states the RULE rather than the reading, so it is still true
 * when it is printed as a failure.
 */
export async function assertThemeApplied({ page, theme, assert, label = theme }) {
  const measured = await measureTheme(page)
  precondition(
    measured.sidebarResolved,
    `${label}: --sidebar computed to "${measured.sidebar}", which is no colour at all. The palette axis below measures nothing on a missing token, and it would read the transparent value as dark.`,
  )
  assert(
    measured.rootTheme === theme,
    `${label}: data-theme on the ${measured.stampedOn} is "${theme}", the theme this leg asked for (read "${measured.rootTheme}")`,
  )
  assert(
    measured.darkerThanMidGrey === (theme === 'dark'),
    `${label}: --sidebar (${measured.sidebar}) is ${theme === 'dark' ? 'darker' : 'lighter'} than mid grey, which is the ${theme} palette`,
  )
  return measured
}
