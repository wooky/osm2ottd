/**
 * Reads savegames the way OpenTTD's loader does, as far as the scenario writer needs: the
 * container, the chunk list, `CH_RIFF` bodies, and `CH_TABLE` headers and records. For tests
 * and dev scripts only; the app never reads savegames.
 */
import { unzlibSync } from 'fflate'
import { FILE_TYPE, HAS_LENGTH } from './table'

export interface ReadField {
  name: string
  type: number
  /** Sub-fields of a struct field. */
  fields?: ReadField[]
}

export type ReadValue = number | bigint | string | ReadValue[] | ReadRecord[]
export type ReadRecord = { [name: string]: ReadValue }

export type ReadChunk =
  | { tag: string; kind: 'riff'; data: Uint8Array }
  | { tag: string; kind: 'table'; header: ReadField[]; records: ReadRecord[] }

export interface ReadSavegame {
  tag: string
  version: number
  chunks: ReadChunk[]
}

const decoder = new TextDecoder('utf-8', { fatal: true })

class Cursor {
  at = 0
  constructor(private readonly data: Uint8Array) {}

  get done(): boolean {
    return this.at >= this.data.length
  }

  u8(): number {
    if (this.at >= this.data.length) throw new Error('Unexpected end of data')
    return this.data[this.at++]
  }

  u16(): number {
    return (this.u8() << 8) | this.u8()
  }

  u32(): number {
    return ((this.u16() << 16) | this.u16()) >>> 0
  }

  u64(): bigint {
    return (BigInt(this.u32()) << 32n) | BigInt(this.u32())
  }

  gamma(): number {
    let i = this.u8()
    if (i & 0x80) {
      i &= ~0x80
      if (i & 0x40) {
        i &= ~0x40
        if (i & 0x20) {
          i &= ~0x20
          if (i & 0x10) {
            if (i & 0x08) throw new Error('Unsupported gamma')
            i = this.u8()
          }
          i = i * 256 + this.u8()
        }
        i = i * 256 + this.u8()
      }
      i = i * 256 + this.u8()
    }
    return i
  }

  bytes(n: number): Uint8Array {
    if (this.at + n > this.data.length) throw new Error('Unexpected end of data')
    const b = this.data.subarray(this.at, this.at + n)
    this.at += n
    return b
  }

  string(): string {
    return decoder.decode(this.bytes(this.gamma()))
  }
}

function readHeader(c: Cursor): ReadField[] {
  const fields: ReadField[] = []
  for (;;) {
    const type = c.u8()
    if (type === 0) break
    fields.push({ name: c.string(), type })
  }
  for (const f of fields) {
    if ((f.type & 0xf) === FILE_TYPE.struct) f.fields = readHeader(c)
  }
  return fields
}

function readScalar(c: Cursor, base: number): number | bigint {
  switch (base) {
    case FILE_TYPE.i8:
      return (c.u8() << 24) >> 24
    case FILE_TYPE.u8:
      return c.u8()
    case FILE_TYPE.i16:
      return (c.u16() << 16) >> 16
    case FILE_TYPE.u16:
    case 9: // StringID
      return c.u16()
    case FILE_TYPE.i32:
      return c.u32() | 0
    case FILE_TYPE.u32:
      return c.u32()
    case FILE_TYPE.i64:
      return BigInt.asIntN(64, c.u64())
    case FILE_TYPE.u64:
      return c.u64()
    default:
      throw new Error(`Unknown field type ${base}`)
  }
}

function readRecord(c: Cursor, fields: ReadField[]): ReadRecord {
  const record: ReadRecord = {}
  for (const f of fields) {
    const base = f.type & 0xf
    if (base === FILE_TYPE.string) {
      record[f.name] = c.string()
    } else if (base === FILE_TYPE.struct) {
      const n = c.gamma()
      const list: ReadRecord[] = []
      for (let i = 0; i < n; i++) list.push(readRecord(c, f.fields!))
      record[f.name] = list
    } else if (f.type & HAS_LENGTH) {
      const n = c.gamma()
      const list: ReadValue[] = []
      for (let i = 0; i < n; i++) list.push(readScalar(c, base))
      record[f.name] = list
    } else {
      record[f.name] = readScalar(c, base)
    }
  }
  return record
}

function readTable(c: Cursor, tag: string): ReadChunk {
  const headerLength = c.gamma() - 1
  const headerEnd = c.at + headerLength
  const header = readHeader(c)
  if (c.at !== headerEnd) throw new Error(`${tag}: header length ${headerLength} is wrong`)
  const records: ReadRecord[] = []
  for (;;) {
    const length = c.gamma()
    if (length === 0) break
    const end = c.at + length - 1
    records.push(readRecord(c, header))
    if (c.at !== end) throw new Error(`${tag}: record ${records.length - 1} length is wrong`)
  }
  return { tag, kind: 'table', header, records }
}

export function readSavegame(file: Uint8Array): ReadSavegame {
  const head = new Cursor(file)
  const tag = String.fromCharCode(...head.bytes(4))
  const version = head.u32() >>> 16
  const rest = file.subarray(8)
  let body: Uint8Array
  if (tag === 'OTTZ') body = unzlibSync(rest)
  else if (tag === 'OTTN') body = rest
  else throw new Error(`Unsupported compression ${tag}`)

  const c = new Cursor(body)
  const chunks: ReadChunk[] = []
  for (;;) {
    const id = c.u32()
    if (id === 0) break
    const chunkTag = String.fromCharCode(
      id >>> 24,
      (id >>> 16) & 0xff,
      (id >>> 8) & 0xff,
      id & 0xff,
    )
    const m = c.u8()
    const type = m & 0xf
    if (type === 0) {
      const length = ((m >> 4) << 24) | (c.u8() << 16) | (c.u8() << 8) | c.u8()
      chunks.push({ tag: chunkTag, kind: 'riff', data: c.bytes(length) })
    } else if (type === 3) {
      chunks.push(readTable(c, chunkTag))
    } else {
      throw new Error(`${chunkTag}: chunk type ${type} not supported by this reader`)
    }
  }
  if (!c.done) throw new Error('Data after the closing chunk')
  return { tag, version, chunks }
}

/** The chunk with `tag`, or an error. */
export function chunk<K extends ReadChunk['kind']>(
  save: ReadSavegame,
  tag: string,
  kind: K,
): Extract<ReadChunk, { kind: K }> {
  const found = save.chunks.find((c) => c.tag === tag)
  if (!found || found.kind !== kind) throw new Error(`No ${kind} chunk ${tag}`)
  return found as Extract<ReadChunk, { kind: K }>
}
