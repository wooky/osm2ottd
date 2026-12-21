import { describe, expect, it } from 'vitest'
import {
  axisDirections,
  cellToTile,
  orientedSize,
  orientImage,
  ORIENTATIONS,
  positiveCorner,
  rotated,
  tileToCell,
  voidEdges,
} from './orientation'

const [W, H] = [5, 3]

describe('orientation', () => {
  it('turns the axes clockwise, a quarter at a time', () => {
    expect(ORIENTATIONS.map(axisDirections)).toEqual([
      { x: 'west', y: 'south' },
      { x: 'north', y: 'west' },
      { x: 'east', y: 'north' },
      { x: 'south', y: 'east' },
    ])
    expect(ORIENTATIONS.map(rotated)).toEqual([1, 2, 3, 0])
    expect(ORIENTATIONS.map(positiveCorner)).toEqual([
      { ns: 'south', ew: 'west' },
      { ns: 'north', ew: 'west' },
      { ns: 'north', ew: 'east' },
      { ns: 'south', ew: 'east' },
    ])
  })

  for (const q of ORIENTATIONS) {
    it(`maps every cell to a different tile and back, with +x and +y as named (${q})`, () => {
      const { sizeX, sizeY } = orientedSize(W, H, q)
      const seen = new Set<number>()
      for (let r = 0; r < H; r++) {
        for (let c = 0; c < W; c++) {
          const { x, y } = cellToTile(c, r, W, H, q)
          expect(x).toBeGreaterThanOrEqual(0)
          expect(x).toBeLessThan(sizeX)
          expect(y).toBeGreaterThanOrEqual(0)
          expect(y).toBeLessThan(sizeY)
          seen.add(y * sizeX + x)
          expect(tileToCell(x, y, W, H, q)).toEqual({ c, r })
        }
      }
      expect(seen.size).toBe(W * H)
      // A step towards each axis's direction adds 1 to that axis.
      const step = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] }
      const { x: dx, y: dy } = axisDirections(q)
      const at = cellToTile(2, 1, W, H, q)
      const toX = cellToTile(2 + step[dx][0], 1 + step[dx][1], W, H, q)
      const toY = cellToTile(2 + step[dy][0], 1 + step[dy][1], W, H, q)
      expect(toX).toEqual({ x: at.x + 1, y: at.y })
      expect(toY).toEqual({ x: at.x, y: at.y + 1 })
      // The most positive corner's cell is tile (sizeX − 1, sizeY − 1).
      const { ns, ew } = positiveCorner(q)
      const corner = cellToTile(ew === 'west' ? 0 : W - 1, ns === 'north' ? 0 : H - 1, W, H, q)
      expect(corner).toEqual({ x: sizeX - 1, y: sizeY - 1 })
    })

    it(`saves an image that OpenTTD's counter-clockwise import turns into these tiles (${q})`, () => {
      const cells = Uint8Array.from({ length: W * H }, (_, k) => k + 1)
      const image = orientImage(cells, W, H, q)
      const { sizeX, sizeY } = orientedSize(W, H, q)
      expect([image.width, image.height]).toEqual([sizeX, sizeY])
      for (let r = 0; r < image.height; r++) {
        for (let c = 0; c < image.width; c++) {
          // Counter clockwise: pixel (c, r) is tile (width − 1 − c, r).
          const cell = tileToCell(image.width - 1 - c, r, W, H, q)
          expect(image.pixels[r * image.width + c]).toBe(cells[cell.r * W + cell.c])
        }
      }
    })
  }

  it('leaves the image as it is in the default orientation', () => {
    const cells = Uint8Array.from({ length: W * H }, (_, k) => k)
    expect([...orientImage(cells, W, H, 0).pixels]).toEqual([...cells])
  })

  it('puts the void edges away from the most positive corner', () => {
    expect(voidEdges(0)).toEqual(['north', 'east'])
    expect(voidEdges(1)).toEqual(['south', 'east'])
    expect(voidEdges(2)).toEqual(['south', 'west'])
    expect(voidEdges(3)).toEqual(['north', 'west'])
  })
})
