import { unzlibSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { decodePng, decodePngPixels, encodeGreyscalePng, type PngText } from './png'

interface Chunk {
  type: string
  data: Uint8Array
}

/** Split a PNG into chunks, checking the signature and every CRC. */
function readChunks(png: Uint8Array): Chunk[] {
  expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  const chunks: Chunk[] = []
  let i = 8
  while (i < png.length) {
    const length = view.getUint32(i)
    const type = String.fromCharCode(...png.subarray(i + 4, i + 8))
    const data = png.subarray(i + 8, i + 8 + length)
    expect(view.getUint32(i + 8 + length), `CRC of ${type}`).toBe(
      crc32(png.subarray(i + 4, i + 8 + length)),
    )
    chunks.push({ type, data })
    i += 12 + length
  }
  return chunks
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const b of bytes) {
    crc ^= b
    for (let k = 0; k < 8; k++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

/** Decode an 8-bit greyscale PNG written by any filter type. */
function decode(png: Uint8Array) {
  const chunks = readChunks(png)
  const ihdr = new DataView(chunks[0].data.buffer, chunks[0].data.byteOffset, 13)
  expect(chunks[0].type).toBe('IHDR')
  const width = ihdr.getUint32(0)
  const height = ihdr.getUint32(4)
  const header = [...chunks[0].data.subarray(8)]
  const idat = chunks.filter((c) => c.type === 'IDAT')
  const raw = unzlibSync(new Uint8Array(idat.flatMap((c) => [...c.data])))
  const pixels = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (width + 1)]
    for (let x = 0; x < width; x++) {
      const v = raw[y * (width + 1) + 1 + x]
      const left = x > 0 ? pixels[y * width + x - 1] : 0
      const up = y > 0 ? pixels[(y - 1) * width + x] : 0
      const prediction = [0, left, up, (left + up) >> 1][filter]
      if (prediction === undefined) throw new Error(`filter ${filter} not handled in test decoder`)
      pixels[y * width + x] = (v + prediction) & 0xff
    }
  }
  const text: PngText[] = chunks
    .filter((c) => c.type === 'tEXt' || c.type === 'iTXt')
    .map((c) => {
      const nul = c.data.indexOf(0)
      const keyword = String.fromCharCode(...c.data.subarray(0, nul))
      if (c.type === 'tEXt') return [keyword, String.fromCharCode(...c.data.subarray(nul + 1))]
      return [keyword, new TextDecoder().decode(c.data.subarray(nul + 5))]
    })
  return { width, height, header, pixels, text, types: chunks.map((c) => c.type) }
}

function gradient(width: number, height: number): Uint8Array {
  const pixels = new Uint8Array(width * height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) pixels[y * width + x] = (x * 7 + y * 3) & 0xff
  return pixels
}

describe('encodeGreyscalePng', () => {
  it('round-trips pixels and writes an 8-bit greyscale header', () => {
    const pixels = gradient(37, 11)
    const png = decode(encodeGreyscalePng(pixels, 37, 11))
    expect(png.width).toBe(37)
    expect(png.height).toBe(11)
    // bit depth 8, colour type 0 (greyscale), compression 0, filter 0, no interlace
    expect(png.header).toEqual([8, 0, 0, 0, 0])
    expect(png.pixels).toEqual(pixels)
    expect(png.types).toEqual(['IHDR', 'IDAT', 'IEND'])
  })

  it('round-trips the full byte range, including wrap-around differences', () => {
    const pixels = Uint8Array.from([0, 255, 1, 254, 128, 0, 0, 255])
    expect(decode(encodeGreyscalePng(pixels, 4, 2)).pixels).toEqual(pixels)
  })

  it('handles a one-pixel image', () => {
    expect(decode(encodeGreyscalePng(Uint8Array.of(42), 1, 1)).pixels).toEqual(Uint8Array.of(42))
  })

  it('writes text chunks before the image data, in order', () => {
    const text: PngText[] = [
      ['Software', 'osm2ottd 0.0.0'],
      ['Copyright', 'Coastline data © OpenStreetMap contributors, ODbL'],
    ]
    const png = decode(encodeGreyscalePng(gradient(4, 4), 4, 4, text))
    expect(png.types).toEqual(['IHDR', 'tEXt', 'tEXt', 'IDAT', 'IEND'])
    expect(png.text).toEqual(text)
  })

  it('falls back to UTF-8 iTXt for text outside Latin-1', () => {
    const text: PngText[] = [['Comment', 'Zürich → Москва']]
    const png = decode(encodeGreyscalePng(gradient(2, 2), 2, 2, text))
    expect(png.types).toContain('iTXt')
    expect(png.text).toEqual(text)
  })

  it('gives identical bytes for identical input', () => {
    const pixels = gradient(300, 200)
    const text: PngText[] = [['Comment', '{"version":1}']]
    expect(encodeGreyscalePng(pixels, 300, 200, text)).toEqual(
      encodeGreyscalePng(pixels, 300, 200, text),
    )
  })

  it('rejects a pixel count that does not match the size', () => {
    expect(() => encodeGreyscalePng(new Uint8Array(5), 2, 2)).toThrow(/Expected 4 pixels/)
    expect(() => encodeGreyscalePng(new Uint8Array(0), 0, 0)).toThrow(/Invalid PNG size/)
  })

  it('rejects invalid keywords', () => {
    expect(() => encodeGreyscalePng(new Uint8Array(1), 1, 1, [['', 'x']])).toThrow(/keyword/)
    expect(() => encodeGreyscalePng(new Uint8Array(1), 1, 1, [['x'.repeat(80), 'x']])).toThrow(
      /keyword/,
    )
  })
})

describe('decodePngPixels', () => {
  it('reads back a grey PNG as written, and as RGBA', () => {
    const pixels = Uint8Array.from({ length: 6 * 3 }, (_, i) => (i * 37) % 256)
    const png = encodeGreyscalePng(pixels, 6, 3)
    expect(decodePngPixels(png)).toEqual({ width: 6, height: 3, channels: 1, pixels })
    const { rgba } = decodePng(png)
    expect([...rgba.subarray(4, 8)]).toEqual([37, 37, 37, 255])
  })
})
