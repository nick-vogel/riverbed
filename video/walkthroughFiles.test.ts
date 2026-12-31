// The files `pnpm video:render` wrote, as committed. CI never renders, and it has no
// ffprobe, so this reads the MP4 boxes itself.
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const DIR = fileURLToPath(new URL('../public/video/', import.meta.url))

type Box = { type: string; body: Buffer }

const boxes = (buf: Buffer): Box[] => {
  const found: Box[] = []
  for (let at = 0; at < buf.length; ) {
    const size = buf.readUInt32BE(at)
    // 0 and 1 mean "to the end" and "64-bit size". No file this small needs either.
    if (size < 8) throw new Error(`unsupported box size ${size} at ${at}`)
    found.push({ type: buf.toString('latin1', at + 4, at + 8), body: buf.subarray(at + 8, at + size) })
    at += size
  }
  return found
}

const inside = (buf: Buffer, ...path: string[]): Buffer =>
  path.reduce((body, type) => boxes(body).find((box) => box.type === type)!.body, buf)

/** The bytes of media in one track: `stsz` holds one size for all samples, or a list. */
const sampleBytes = (trak: Buffer): number => {
  const stsz = inside(trak, 'mdia', 'minf', 'stbl', 'stsz')
  const same = stsz.readUInt32BE(4)
  const count = stsz.readUInt32BE(8)
  if (same) return same * count
  return Array.from({ length: count }, (_, i) => stsz.readUInt32BE(12 + i * 4)).reduce((a, b) => a + b, 0)
}

const read = (file: string) => {
  const buf = readFileSync(DIR + file)
  const tracks = boxes(inside(buf, 'moov')).filter((box) => box.type === 'trak')
  const audio = tracks.filter(({ body }) => inside(body, 'mdia', 'hdlr').toString('latin1', 8, 12) === 'soun')
  return {
    order: boxes(buf).map((box) => box.type),
    audioTracks: audio.length,
    audioBytes: audio.reduce((sum, { body }) => sum + sampleBytes(body), 0),
  }
}

describe.each(['light', 'dark'])('the %s walkthrough video', (theme) => {
  const files = readdirSync(DIR).filter((file) => file.endsWith(`-${theme}.mp4`))

  it('is one file', () => expect(files).toHaveLength(1))

  // Without a track, WebKit on a slow connection waits for almost the whole file
  // before it plays. At Remotion's default of 320k, the silence is a third of the file.
  it('carries a silent audio track that costs next to nothing', () => {
    const { audioTracks, audioBytes } = read(files[0])
    expect(audioTracks).toBe(1)
    expect(audioBytes).toBeLessThan(25_000)
  })

  it('has its index before its media, so it plays before it is complete', () => {
    const { order } = read(files[0])
    expect(order.indexOf('moov')).toBeLessThan(order.indexOf('mdat'))
  })
})
