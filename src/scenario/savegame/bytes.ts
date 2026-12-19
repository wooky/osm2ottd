/**
 * A growable big-endian byte buffer, for building savegame chunks (see docs/scenario/spec.md,
 * "Savegame"). Every number in an OpenTTD savegame is big-endian (`saveload.cpp`).
 */

/**
 * OpenTTD's "gamma" code for lengths and counts (`SlWriteSimpleGamma`): 1 byte below 2^7,
 * then 2, 3, 4 or 5 bytes, the leading bits of the first byte saying how many follow.
 */
export function gammaLength(n: number): number {
  return 1 + +(n >= 1 << 7) + +(n >= 1 << 14) + +(n >= 1 << 21) + +(n >= 1 << 28)
}

const encoder = new TextEncoder()

export class ByteWriter {
  private buf: Uint8Array
  length = 0

  constructor(capacity = 256) {
    this.buf = new Uint8Array(capacity)
  }

  private ensure(n: number): void {
    if (this.length + n <= this.buf.length) return
    let size = this.buf.length * 2
    while (size < this.length + n) size *= 2
    const next = new Uint8Array(size)
    next.set(this.buf.subarray(0, this.length))
    this.buf = next
  }

  u8(v: number): this {
    this.ensure(1)
    this.buf[this.length++] = v & 0xff
    return this
  }

  i8(v: number): this {
    return this.u8(v)
  }

  u16(v: number): this {
    this.ensure(2)
    this.buf[this.length++] = (v >>> 8) & 0xff
    this.buf[this.length++] = v & 0xff
    return this
  }

  i16(v: number): this {
    return this.u16(v)
  }

  u32(v: number): this {
    return this.u16(v >>> 16).u16(v & 0xffff)
  }

  i32(v: number): this {
    return this.u32(v >>> 0)
  }

  /** 64-bit values as bigint, two's complement for negative ones. */
  u64(v: bigint): this {
    const x = BigInt.asUintN(64, v)
    return this.u32(Number(x >> 32n)).u32(Number(x & 0xffffffffn))
  }

  i64(v: bigint): this {
    return this.u64(v)
  }

  gamma(n: number): this {
    if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) throw new RangeError(`Bad gamma ${n}`)
    if (n >= 1 << 7) {
      if (n >= 1 << 14) {
        if (n >= 1 << 21) {
          if (n >= 1 << 28) {
            this.u8(0xf0)
            this.u8(n >>> 24)
          } else {
            this.u8(0xe0 | (n >>> 24))
          }
          this.u8(n >>> 16)
        } else {
          this.u8(0xc0 | (n >>> 16))
        }
        this.u8(n >>> 8)
      } else {
        this.u8(0x80 | (n >>> 8))
      }
    }
    return this.u8(n)
  }

  bytes(data: Uint8Array): this {
    this.ensure(data.length)
    this.buf.set(data, this.length)
    this.length += data.length
    return this
  }

  /** A string as OpenTTD saves `std::string`: its UTF-8 length in gamma, then the bytes. */
  string(s: string): this {
    const data = encoder.encode(s)
    return this.gamma(data.length).bytes(data)
  }

  /** The bytes written so far (a copy). */
  toBytes(): Uint8Array {
    return this.buf.slice(0, this.length)
  }
}
