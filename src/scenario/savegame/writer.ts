/**
 * The savegame container (docs/scenario/spec.md, "Savegame"; OpenTTD's `saveload.cpp`):
 *
 *   'OTTZ'  version << 16 (big-endian u32)  zlib( chunks..., u32 0 )
 *
 * Each chunk is its 4-byte tag and its body. A `CH_RIFF` body is a big-endian u32 holding the
 * length (low 24 bits, plus bits 24–27 in the top nibble; the chunk type 0 fills the rest),
 * then the raw bytes. A `CH_TABLE` body comes from `table.ts`.
 *
 * Compression is fflate's streaming zlib, so the output is the same in every browser and a
 * large map is compressed as it is produced rather than held twice.
 */
import { Zlib } from 'fflate'
import { tableChunkBody, type Field, type TableRecord } from './table'

/** What OpenTTD 15.0–15.3 write; OpenTTD 16 loads it too. */
export const SAVEGAME_VERSION = 362
/** fflate's default level, fixed so the bytes never change with a library default. */
const ZLIB_LEVEL = 6

export type Chunk =
  | {
      tag: string
      kind: 'riff'
      /** Total bytes of all parts. */
      length: number
      /** Called once; yields the body in pieces, so large arrays needn't exist in one piece. */
      parts: () => Iterable<Uint8Array>
    }
  | { tag: string; kind: 'table'; fields: readonly Field[]; records: readonly TableRecord[] }

const MAX_RIFF_LENGTH = 1 << 28

function tagBytes(tag: string): Uint8Array {
  if (!/^[\x20-\x7e]{4}$/.test(tag)) throw new Error(`Bad chunk tag ${JSON.stringify(tag)}`)
  return Uint8Array.from(tag, (c) => c.charCodeAt(0))
}

function u32(v: number): Uint8Array {
  return Uint8Array.of(v >>> 24, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff)
}

/** The RIFF length word: `(len & 0xFFFFFF) | ((len >> 24) << 28)`, chunk type 0. */
export function riffLength(length: number): Uint8Array {
  if (length < 0 || length >= MAX_RIFF_LENGTH)
    throw new RangeError(`RIFF chunk too long: ${length}`)
  return u32(((length & 0xffffff) | ((length >>> 24) << 28)) >>> 0)
}

/**
 * Write a savegame. Returns the file as a list of parts (for a `Blob`), header first.
 * `onChunk` is told each tag as it is written, for progress.
 */
export function writeSavegame(
  chunks: Iterable<Chunk>,
  onChunk?: (tag: string) => void,
): Uint8Array[] {
  const out: Uint8Array[] = []
  const header = new Uint8Array(8)
  header.set(tagBytes('OTTZ'))
  header.set(u32((SAVEGAME_VERSION << 16) >>> 0), 4)
  out.push(header)

  const zlib = new Zlib({ level: ZLIB_LEVEL }, (data) => out.push(data))
  const tags = new Set<string>()
  for (const chunk of chunks) {
    if (tags.has(chunk.tag)) throw new Error(`Chunk ${chunk.tag} written twice`)
    tags.add(chunk.tag)
    onChunk?.(chunk.tag)
    zlib.push(tagBytes(chunk.tag))
    if (chunk.kind === 'table') {
      zlib.push(tableChunkBody(chunk.fields, chunk.records))
      continue
    }
    zlib.push(riffLength(chunk.length))
    let written = 0
    for (const part of chunk.parts()) {
      written += part.length
      zlib.push(part)
    }
    if (written !== chunk.length) {
      throw new Error(`Chunk ${chunk.tag}: ${written} bytes written, ${chunk.length} declared`)
    }
  }
  zlib.push(u32(0), true)
  return out
}

/** Join parts into one array (for tests and Node scripts; the page uses a `Blob`). */
export function concatParts(parts: readonly Uint8Array[]): Uint8Array {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    all.set(p, at)
    at += p.length
  }
  return all
}
