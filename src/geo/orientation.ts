/**
 * The map's orientation: how the selected box lies on OpenTTD's tile axes (docs/frontend/spec.md,
 * "Orientation"). Grid cells are the box's tiles as seen on the world map: column `c` from west to
 * east, row `r` from north to south, `width × height` of them. OpenTTD's tiles are (x, y) on a
 * `sizeX × sizeY` map, with tile (0, 0) at the top of its view.
 *
 * The orientation is a number of quarter turns, clockwise on the world map, of OpenTTD's axes:
 *
 * | turns | +x points | +y points | most positive corner | sizeX × sizeY   |
 * |-------|-----------|-----------|----------------------|-----------------|
 * | 0     | west      | south     | south-west           | width × height  |
 * | 1     | north     | west      | north-west           | height × width  |
 * | 2     | east      | north     | north-east           | width × height  |
 * | 3     | south     | east      | south-east           | height × width  |
 *
 * 0 is what OpenTTD's counter-clockwise heightmap import gives an image of the box as it is.
 * None of them mirrors the map.
 */

export const ORIENTATIONS = [0, 1, 2, 3] as const
export type Orientation = (typeof ORIENTATIONS)[number]
export const DEFAULT_ORIENTATION: Orientation = 0

export type Compass = 'north' | 'east' | 'south' | 'west'

export function isOrientation(n: unknown): n is Orientation {
  return ORIENTATIONS.includes(n as Orientation)
}

/** The next orientation: OpenTTD's axes turned a further 90° clockwise. */
export function rotated(q: Orientation): Orientation {
  return ((q + 1) % 4) as Orientation
}

const X_DIRECTION: readonly Compass[] = ['west', 'north', 'east', 'south']

/** The world directions +x and +y point in. */
export function axisDirections(q: Orientation): { x: Compass; y: Compass } {
  return { x: X_DIRECTION[q], y: X_DIRECTION[(q + 3) % 4] }
}

/**
 * The box's most positive corner (where x and y are largest), as its north/south and east/west
 * sides.
 */
export function positiveCorner(q: Orientation): { ns: 'north' | 'south'; ew: 'east' | 'west' } {
  const { x, y } = axisDirections(q)
  const ns = [x, y].includes('north') ? 'north' : 'south'
  const ew = [x, y].includes('east') ? 'east' : 'west'
  return { ns, ew }
}

const OPPOSITE: Record<Compass, Compass> = {
  north: 'south',
  east: 'west',
  south: 'north',
  west: 'east',
}

/**
 * The box edges that hold OpenTTD's x = 0 column and y = 0 row, which it turns into void unless
 * they are all sea: the two edges away from the most positive corner. North or south comes first.
 */
export function voidEdges(q: Orientation): [Compass, Compass] {
  const { x, y } = axisDirections(q)
  const edges = [OPPOSITE[x], OPPOSITE[y]]
  return (edges[0] === 'north' || edges[0] === 'south' ? edges : edges.reverse()) as [
    Compass,
    Compass,
  ]
}

/** OpenTTD's map size for a `width × height` box. */
export function orientedSize(
  width: number,
  height: number,
  q: Orientation,
): { sizeX: number; sizeY: number } {
  return q % 2 ? { sizeX: height, sizeY: width } : { sizeX: width, sizeY: height }
}

/** The tile (x, y) of grid cell (`c`, `r`) in a `width × height` box. */
export function cellToTile(
  c: number,
  r: number,
  width: number,
  height: number,
  q: Orientation,
): { x: number; y: number } {
  switch (q) {
    case 0:
      return { x: width - 1 - c, y: r }
    case 1:
      return { x: height - 1 - r, y: width - 1 - c }
    case 2:
      return { x: c, y: height - 1 - r }
    case 3:
      return { x: r, y: c }
  }
}

/** The grid cell (c, r) of tile (`x`, `y`): the inverse of `cellToTile`. */
export function tileToCell(
  x: number,
  y: number,
  width: number,
  height: number,
  q: Orientation,
): { c: number; r: number } {
  switch (q) {
    case 0:
      return { c: width - 1 - x, r: y }
    case 1:
      return { c: width - 1 - y, r: height - 1 - x }
    case 2:
      return { c: x, r: height - 1 - y }
    case 3:
      return { c: y, r: x }
  }
}

/**
 * The image to save for a box's per-cell values (row by row, `width × height`) so that OpenTTD's
 * counter-clockwise heightmap import, which puts pixel (c', r') of a `W' × H'` image on tile
 * (W' − 1 − c', r'), gives the tiles of orientation `q`. The image is `sizeX × sizeY`.
 */
export function orientImage(
  cells: ArrayLike<number>,
  width: number,
  height: number,
  q: Orientation,
): { pixels: Uint8Array; width: number; height: number } {
  const { sizeX, sizeY } = orientedSize(width, height, q)
  const pixels = new Uint8Array(sizeX * sizeY)
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      const { x, y } = cellToTile(c, r, width, height, q)
      pixels[y * sizeX + (sizeX - 1 - x)] = cells[r * width + c]
    }
  }
  return { pixels, width: sizeX, height: sizeY }
}
