/**
 * A minimal, deterministic PNG writer for 8-bit greyscale heightmaps.
 *
 * Output depends only on the inputs: fixed filter (Sub on every row), fixed deflate level, no
 * timestamps. fflate is used instead of the browser's CompressionStream so the bytes are the
 * same in every browser.
 */
import { zlibSync } from 'fflate'

/** A text chunk: keyword (1–79 Latin-1 characters) and value. */
export type PngText = readonly [keyword: string, value: string]

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const COLOR_TYPE_GREYSCALE = 0
const FILTER_SUB = 1
const DEFLATE_LEVEL = 9

let crcTable: Uint32Array | undefined

function crc32(bytes: Uint8Array, crc = 0xffffffff): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  for (const b of bytes) crc = crcTable[(crc ^ b) & 0xff] ^ (crc >>> 8)
  return crc
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  view.setUint32(8 + data.length, (crc32(out.subarray(4, 8 + data.length)) ^ 0xffffffff) >>> 0)
  return out
}

function isLatin1(s: string): boolean {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 0xff) return false
  return true
}

function latin1(s: string): Uint8Array {
  return Uint8Array.from(s, (c) => c.charCodeAt(0))
}

/**
 * A tEXt chunk when the value is Latin-1, otherwise an uncompressed iTXt chunk (UTF-8), so any
 * text survives.
 */
function textChunk([keyword, value]: PngText): Uint8Array {
  if (keyword.length < 1 || keyword.length > 79 || !isLatin1(keyword) || keyword.includes('\0')) {
    throw new Error(`Invalid PNG text keyword: ${JSON.stringify(keyword)}`)
  }
  const key = latin1(keyword)
  if (isLatin1(value)) {
    const v = latin1(value)
    const data = new Uint8Array(key.length + 1 + v.length)
    data.set(key)
    data.set(v, key.length + 1)
    return chunk('tEXt', data)
  }
  // iTXt: keyword \0, compression flag 0, method 0, empty language tag \0, empty translated
  // keyword \0, UTF-8 text.
  const v = new TextEncoder().encode(value)
  const data = new Uint8Array(key.length + 5 + v.length)
  data.set(key)
  data.set(v, key.length + 5)
  return chunk('iTXt', data)
}

/** Encode `pixels` (row-major, one byte per pixel) as an 8-bit greyscale PNG. */
export function encodeGreyscalePng(
  pixels: Uint8Array,
  width: number,
  height: number,
  text: readonly PngText[] = [],
): Uint8Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error(`Invalid PNG size ${width}×${height}`)
  }
  if (pixels.length !== width * height) {
    throw new Error(`Expected ${width * height} pixels, got ${pixels.length}`)
  }

  const ihdr = new Uint8Array(13)
  const ihdrView = new DataView(ihdr.buffer)
  ihdrView.setUint32(0, width)
  ihdrView.setUint32(4, height)
  ihdr[8] = 8 // bit depth
  ihdr[9] = COLOR_TYPE_GREYSCALE
  // compression, filter method and interlace stay 0

  // Each row: filter byte, then each pixel minus the one to its left (mod 256).
  const raw = new Uint8Array(height * (width + 1))
  for (let y = 0; y < height; y++) {
    const src = y * width
    const dst = y * (width + 1)
    raw[dst] = FILTER_SUB
    raw[dst + 1] = pixels[src]
    for (let x = 1; x < width; x++)
      raw[dst + 1 + x] = (pixels[src + x] - pixels[src + x - 1]) & 0xff
  }

  const parts = [
    Uint8Array.from(SIGNATURE),
    chunk('IHDR', ihdr),
    ...text.map(textChunk),
    chunk('IDAT', zlibSync(raw, { level: DEFLATE_LEVEL })),
    chunk('IEND', new Uint8Array(0)),
  ]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.length
  }
  return out
}
