import { unzlibSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { ByteWriter, gammaLength } from './bytes'
import { chunk, readSavegame } from './reader'
import { tableChunkBody, type Field, type FieldValue } from './table'
import { concatParts, riffLength, writeSavegame, type Chunk } from './writer'

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ')

describe('gamma', () => {
  it('uses 1 to 5 bytes, with the leading bits saying how many', () => {
    const cases: [number, string][] = [
      [0, '00'],
      [127, '7f'],
      [128, '80 80'],
      [0x3fff, 'bf ff'],
      [0x4000, 'c0 40 00'],
      [0x1fffff, 'df ff ff'],
      [0x200000, 'e0 20 00 00'],
      [0xfffffff, 'ef ff ff ff'],
      [0x10000000, 'f0 10 00 00 00'],
      [0xffffffff, 'f0 ff ff ff ff'],
    ]
    for (const [n, bytes] of cases) {
      const w = new ByteWriter().gamma(n)
      expect(hex(w.toBytes()), String(n)).toBe(bytes)
      expect(gammaLength(n)).toBe(w.length)
    }
  })

  it('rejects values it cannot encode', () => {
    expect(() => new ByteWriter().gamma(-1)).toThrow()
    expect(() => new ByteWriter().gamma(2 ** 32)).toThrow()
    expect(() => new ByteWriter().gamma(1.5)).toThrow()
  })
})

describe('ByteWriter', () => {
  it('writes big-endian numbers and UTF-8 strings with a gamma length', () => {
    const w = new ByteWriter(2)
      .u16(0x1234)
      .i16(-2)
      .u32(0xdeadbeef)
      .i32(-1)
      .u64(0x0102030405060708n)
      .i64(-2n)
      .string('Zürich')
    expect(hex(w.toBytes())).toBe(
      '12 34 ff fe de ad be ef ff ff ff ff 01 02 03 04 05 06 07 08 ff ff ff ff ff ff ff fe 07 5a c3 bc 72 69 63 68',
    )
  })
})

describe('riffLength', () => {
  it('keeps bits 24–27 of the length in the top nibble, under chunk type 0', () => {
    expect(hex(riffLength(5))).toBe('00 00 00 05')
    expect(hex(riffLength(0x1234567))).toBe('10 23 45 67')
    expect(hex(riffLength(4096 * 4096 * 2))).toBe('20 00 00 00')
    expect(() => riffLength(1 << 28)).toThrow()
  })
})

const EVERY_TYPE: readonly Field[] = [
  { name: 'a_i8', type: 'i8' },
  { name: 'a_u8', type: 'u8' },
  { name: 'a_i16', type: 'i16' },
  { name: 'a_u16', type: 'u16' },
  { name: 'a_i32', type: 'i32' },
  { name: 'a_u32', type: 'u32' },
  { name: 'a_i64', type: 'i64' },
  { name: 'a_u64', type: 'u64' },
  { name: 'a_bool', type: 'bool' },
  { name: 'a_string', type: 'string' },
  { name: 'a_array', type: 'array', of: 'i16' },
  {
    name: 'a_struct',
    type: 'struct',
    fields: [
      { name: 'b_u8', type: 'u8' },
      { name: 'b_list', type: 'struct', fields: [{ name: 'c_u32', type: 'u32' }] },
    ],
  },
  { name: 'z_last', type: 'u8' },
]

const RECORD = {
  a_i8: -5,
  a_u8: 250,
  a_i16: -300,
  a_u16: 65000,
  a_i32: -70000,
  a_u32: 4000000000,
  a_i64: -3n,
  a_u64: 2n ** 40n,
  a_bool: true,
  a_string: 'Utrecht',
  a_array: [500, -1, 0],
  a_struct: [
    { b_u8: 1, b_list: [{ c_u32: 7 }, { c_u32: 8 }] },
    { b_u8: 2, b_list: [] },
  ],
  z_last: 9,
}

describe('table chunks', () => {
  it('writes the header and type bytes as OpenTTD does', () => {
    const body = tableChunkBody(
      [
        { name: 'dim_x', type: 'u32' },
        { name: 'on', type: 'bool' },
        { name: 's', type: 'string' },
      ],
      [{ dim_x: 64, on: true, s: '' }],
    )
    // type 3; header 15 bytes (+1); fields: 06 "dim_x", 01 "on", 1a "s", end 0;
    // record 6 bytes (+1): 00 00 00 40, 01, gamma(0); then the end 0.
    expect(hex(body)).toBe(
      '03 10 06 05 64 69 6d 5f 78 01 02 6f 6e 1a 01 73 00 07 00 00 00 40 01 00 00',
    )
  })

  it('reads back every field type, including nested struct lists', () => {
    const save = readSavegame(
      concatParts(
        writeSavegame([
          { tag: 'TEST', kind: 'table', fields: EVERY_TYPE, records: [RECORD, RECORD] },
        ]),
      ),
    )
    const table = chunk(save, 'TEST', 'table')
    expect(table.header.map((f) => [f.name, f.type])).toEqual([
      ['a_i8', 1],
      ['a_u8', 2],
      ['a_i16', 3],
      ['a_u16', 4],
      ['a_i32', 5],
      ['a_u32', 6],
      ['a_i64', 7],
      ['a_u64', 8],
      ['a_bool', 1],
      ['a_string', 0x1a],
      ['a_array', 0x13],
      ['a_struct', 0x1b],
      ['z_last', 2],
    ])
    expect(table.header[11].fields!.map((f) => [f.name, f.type])).toEqual([
      ['b_u8', 2],
      ['b_list', 0x1b],
    ])
    expect(table.records).toHaveLength(2)
    expect(table.records[1]).toEqual({ ...RECORD, a_bool: 1 })
  })

  it('writes a header even with no records', () => {
    const save = readSavegame(
      concatParts(writeSavegame([{ tag: 'NONE', kind: 'table', fields: EVERY_TYPE, records: [] }])),
    )
    const table = chunk(save, 'NONE', 'table')
    expect(table.header).toHaveLength(EVERY_TYPE.length)
    expect(table.records).toEqual([])
  })

  it('refuses a record that leaves out a field', () => {
    const partial: { [name: string]: FieldValue } = { ...RECORD }
    delete partial.z_last
    expect(() => tableChunkBody(EVERY_TYPE, [partial])).toThrow(/z_last/)
  })
})

describe('writeSavegame', () => {
  const riff = (tag: string, data: Uint8Array): Chunk => ({
    tag,
    kind: 'riff',
    length: data.length,
    parts: () => [data.subarray(0, 3), data.subarray(3)],
  })

  it('writes OTTZ and version 362, then the zlib stream ending in a 0 tag', () => {
    const file = concatParts(writeSavegame([riff('MAPT', Uint8Array.of(1, 2, 3, 4, 5))]))
    expect(hex(file.subarray(0, 8))).toBe('4f 54 54 5a 01 6a 00 00')
    const body = unzlibSync(file.subarray(8))
    expect(hex(body)).toBe('4d 41 50 54 00 00 00 05 01 02 03 04 05 00 00 00 00')
    const save = readSavegame(file)
    expect(save.version).toBe(362)
    expect(chunk(save, 'MAPT', 'riff').data).toEqual(Uint8Array.of(1, 2, 3, 4, 5))
  })

  it('gives the same bytes every time', () => {
    const make = () =>
      concatParts(
        writeSavegame([
          riff(
            'MAPH',
            new Uint8Array(100000).map((_, i) => (i * 7) & 0xff),
          ),
          { tag: 'TEST', kind: 'table', fields: EVERY_TYPE, records: [RECORD] },
        ]),
      )
    expect(make()).toEqual(make())
  })

  it('rejects a chunk whose parts do not add up to its length, and duplicate tags', () => {
    expect(() =>
      writeSavegame([{ tag: 'MAPH', kind: 'riff', length: 4, parts: () => [new Uint8Array(3)] }]),
    ).toThrow(/3 bytes written, 4 declared/)
    expect(() =>
      writeSavegame([riff('MAPH', new Uint8Array(4)), riff('MAPH', new Uint8Array(4))]),
    ).toThrow(/twice/)
    expect(() => writeSavegame([riff('MAP', new Uint8Array(4))])).toThrow(/tag/)
  })

  it('reports each chunk as it is written', () => {
    const seen: string[] = []
    writeSavegame([riff('MAPT', new Uint8Array(1)), riff('MAPH', new Uint8Array(1))], (t) =>
      seen.push(t),
    )
    expect(seen).toEqual(['MAPT', 'MAPH'])
  })
})
