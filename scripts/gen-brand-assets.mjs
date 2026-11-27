// Regenerates every raster brand asset from the Riverbed mark (Option 2 penstroke).
// Source of truth for the vectors: public/brand/riverbed-mark.svg + docs/design/brief.md.
// Run: node scripts/gen-brand-assets.mjs   (sharp is a repo dependency)
import sharp from 'sharp'
import { writeFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pub = join(root, 'public')

// The three wave paths in a 0..44 viewBox (top two = water, bottom = ember bed).
const W1 = 'M5 13 C12 7.5 18 7.5 22 11 C26 14.5 32 14.5 39 13 C32 18.5 26 18.5 22 15 C18 11.5 12 11.5 5 13 Z'
const W2 = 'M5 22 C12 16.5 18 16.5 22 20 C26 23.5 32 23.5 39 22 C32 27.5 26 27.5 22 24 C18 20.5 12 20.5 5 22 Z'
const W3 = 'M5 31 C12 25.5 18 25.5 22 29 C26 32.5 32 32.5 39 31 C32 36.5 26 36.5 22 33 C18 29.5 12 29.5 5 31 Z'

// A square tile: brand-blue ground, white water, ember bed. `frac` is the mark's share of the
// canvas (smaller = more safe margin, for maskable). `radius` rounds the corners (favicon only).
function tile(size, { bg = '#0E4D6E', water = '#FBFCFD', bed = '#E68A45', frac = 0.62, radius = 0 } = {}) {
  const s = (size * frac) / 44
  const off = (size - 44 * s) / 2
  const rect = radius ? `<rect width="${size}" height="${size}" rx="${radius}" fill="${bg}"/>` : `<rect width="${size}" height="${size}" fill="${bg}"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
${rect}
<g transform="translate(${off} ${off}) scale(${s})">
<path d="${W1}" fill="${water}"/><path d="${W2}" fill="${water}"/><path d="${W3}" fill="${bed}"/>
</g></svg>`
}

// Open-air mark (no tile), for the OG card.
function mark(size, { water = '#0E4D6E', bed = '#D5772C' } = {}) {
  const s = size / 44
  return `<g transform="scale(${s})"><path d="${W1}" fill="${water}"/><path d="${W2}" fill="${water}"/><path d="${W3}" fill="${bed}"/></g>`
}

// Monochrome silhouette for Safari's pinned-tab mask icon (Safari colors it via the link).
function maskIcon() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 44 44"><path d="${W1}" fill="#000"/><path d="${W2}" fill="#000"/><path d="${W3}" fill="#000"/></svg>`
}

function ogCard() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<rect width="1200" height="630" fill="#FBFCFD"/>
<g transform="translate(96 232)">${mark(150)}</g>
<text x="270" y="300" font-family="Helvetica, Arial, sans-serif" font-size="86" font-weight="800" letter-spacing="-2">
<tspan fill="#0E4D6E">River</tspan><tspan fill="#14232B">bed</tspan></text>
<text x="272" y="356" font-family="Helvetica, Arial, sans-serif" font-size="31" fill="#5A6B73">An RSS reader that saves what you keep to your markdown vault.</text>
<g transform="translate(0 560)"><path d="M0 40 C200 6 400 6 600 30 C800 54 1000 54 1200 22 L1200 90 L0 90 Z" fill="#D5772C" opacity="0.16"/></g>
<g transform="translate(0 574)"><path d="M0 40 C200 10 400 10 600 32 C800 54 1000 54 1200 26 L1200 90 L0 90 Z" fill="#0E4D6E" opacity="0.10"/></g>
</svg>`
}

async function png(svg, out, size) {
  const buf = await sharp(Buffer.from(svg)).resize(size, size).png().toBuffer()
  await writeFile(out, buf)
  return buf
}

async function main() {
  await mkdir(join(pub, 'icons'), { recursive: true })

  // PWA "any" icons — full-bleed square tiles
  await png(tile(192, { frac: 0.62 }), join(pub, 'icons/icon-192.png'), 192)
  await png(tile(512, { frac: 0.62 }), join(pub, 'icons/icon-512.png'), 512)
  // Maskable — extra safe margin (mark within the center 80%)
  await png(tile(192, { frac: 0.54 }), join(pub, 'icons/icon-maskable-192.png'), 192)
  await png(tile(512, { frac: 0.54 }), join(pub, 'icons/icon-maskable-512.png'), 512)
  // Apple touch — iOS rounds it, so full-bleed square
  await png(tile(180, { frac: 0.62 }), join(pub, 'icons/apple-touch-icon.png'), 180)

  // OG
  await sharp(Buffer.from(ogCard())).png().toFile(join(pub, 'og-default.png'))

  // Favicons — broad coverage: PNG (16/32, works in Safari and everywhere), SVG (modern
  // enhancement), ICO (legacy + Safari fallback). Safari desktop does not reliably render
  // SVG favicons, and iOS Home Screen uses apple-touch-icon (above), not the manifest.
  await writeFile(join(pub, 'favicon.svg'), tile(64, { frac: 0.66, radius: 14 }))
  const fav16 = await png(tile(16, { frac: 0.7, radius: 3 }), join(pub, 'favicon-16.png'), 16)
  const fav32 = await png(tile(32, { frac: 0.66, radius: 7 }), join(pub, 'favicon-32.png'), 32)
  // Safari pinned-tab mask icon (monochrome)
  await writeFile(join(pub, 'mask-icon.svg'), maskIcon())
  // favicon.ico wrapping the 32px PNG
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(1, 4)
  const entry = Buffer.alloc(16)
  entry.writeUInt8(32, 0); entry.writeUInt8(32, 1); entry.writeUInt16LE(1, 4); entry.writeUInt16LE(32, 6)
  entry.writeUInt32LE(fav32.length, 8); entry.writeUInt32LE(22, 12)
  await writeFile(join(pub, 'favicon.ico'), Buffer.concat([header, entry, fav32]))

  console.log('brand assets generated:')
  console.log(' icons/icon-192.png, icon-512.png, icon-maskable-192.png, icon-maskable-512.png, apple-touch-icon.png')
  console.log(' og-default.png, favicon.svg, favicon-16.png, favicon-32.png, favicon.ico, mask-icon.svg')
}

main().catch((e) => { console.error(e); process.exit(1) })
