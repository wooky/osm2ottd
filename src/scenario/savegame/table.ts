/**
 * `CH_TABLE` chunks: a header naming every field and its type, then the records
 * (`SlTableHeader`, `SlSetLength`, `SlObject` in OpenTTD's `saveload.cpp`).
 *
 * Layout of a table chunk's body (after its 4-byte tag):
 *   - the chunk type, 3;
 *   - gamma(header length + 1), then the header: for each field a type byte and its name (as a
 *     string), a 0 byte, then the header of every struct field in turn, depth first;
 *   - for each record, gamma(record length + 1) and the record; records are numbered from 0;
 *   - gamma(0).
 * OpenTTD matches fields by name, skips names it doesn't know, and rejects a known name with
 * a different type.
 */
import { ByteWriter } from './bytes'

export type NumberType = 'i8' | 'u8' | 'i16' | 'u16' | 'i32' | 'u32'
export type BigType = 'i64' | 'u64'
export type ScalarType = NumberType | BigType | 'bool' | 'string'

export type Field =
  | { name: string; type: ScalarType }
  /** A list of numbers (`SL_ARR`, `SL_VECTOR`, `SL_REFVECTOR`): gamma(count), then each. */
  | { name: string; type: 'array'; of: NumberType }
  /** A list of sub-records (`SL_STRUCTLIST`): gamma(count), then each sub-record. */
  | { name: string; type: 'struct'; fields: readonly Field[] }

export type FieldValue =
  number | bigint | boolean | string | readonly number[] | readonly TableRecord[]
export type TableRecord = { readonly [name: string]: FieldValue }

/** `SLE_FILE_*` from `saveload.h`. */
export const FILE_TYPE = {
  i8: 1,
  u8: 2,
  i16: 3,
  u16: 4,
  i32: 5,
  u32: 6,
  i64: 7,
  u64: 8,
  string: 10,
  struct: 11,
} as const
export const HAS_LENGTH = 0x10
export const CH_TABLE = 3

/** The type byte a field has in the header (`GetSavegameFileType`). */
export function fieldTypeByte(f: Field): number {
  switch (f.type) {
    case 'bool':
      return FILE_TYPE.i8 // SLE_BOOL is saved as an int8
    case 'string':
      return FILE_TYPE.string | HAS_LENGTH
    case 'array':
      return FILE_TYPE[f.of] | HAS_LENGTH
    case 'struct':
      return FILE_TYPE.struct | HAS_LENGTH
    default:
      return FILE_TYPE[f.type]
  }
}

function writeHeader(w: ByteWriter, fields: readonly Field[]): void {
  for (const f of fields) w.u8(fieldTypeByte(f)).string(f.name)
  w.u8(0)
  for (const f of fields) if (f.type === 'struct') writeHeader(w, f.fields)
}

function writeNumber(w: ByteWriter, type: NumberType, v: number): void {
  if (!Number.isInteger(v)) throw new TypeError(`Not an integer: ${v}`)
  w[type](v)
}

function writeRecord(w: ByteWriter, fields: readonly Field[], record: TableRecord): void {
  for (const f of fields) {
    const v = record[f.name]
    if (v === undefined) throw new Error(`Missing field ${f.name}`)
    switch (f.type) {
      case 'bool':
        w.i8(v ? 1 : 0)
        break
      case 'string':
        w.string(v as string)
        break
      case 'i64':
      case 'u64':
        w[f.type](BigInt(v as bigint | number))
        break
      case 'array': {
        const list = v as readonly number[]
        w.gamma(list.length)
        for (const x of list) writeNumber(w, f.of, x)
        break
      }
      case 'struct': {
        const list = v as readonly TableRecord[]
        w.gamma(list.length)
        for (const r of list) writeRecord(w, f.fields, r)
        break
      }
      default:
        writeNumber(w, f.type, v as number)
    }
  }
}

/** A table chunk's body: type byte, header, records and the closing 0. */
export function tableChunkBody(
  fields: readonly Field[],
  records: readonly TableRecord[],
): Uint8Array {
  const header = new ByteWriter()
  writeHeader(header, fields)
  const w = new ByteWriter()
  w.u8(CH_TABLE)
    .gamma(header.length + 1)
    .bytes(header.toBytes())
  for (const r of records) {
    const rec = new ByteWriter()
    writeRecord(rec, fields, r)
    // An empty record would be read as "no record at this index" (SlIterateArray).
    if (rec.length === 0) throw new Error('Empty table record')
    w.gamma(rec.length + 1).bytes(rec.toBytes())
  }
  return w.gamma(0).toBytes()
}
