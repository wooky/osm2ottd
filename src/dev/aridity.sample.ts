/// <reference types="node" />
/**
 * Builds the dry-region grid (docs/climate/plan.md, Phase 9): reduces the 1 km Köppen–Geiger map
 * for 1991–2020 (Beck et al. 2023, CC BY 4.0) to `src/scenario/data/aridity.png`, one grey value
 * per 0.1° cell, the share of the cell's land pixels whose class is a desert climate (`BWh` or
 * `BWk`), × 255. Sea cells take the mean of the land cells around them, a few cells out, so that
 * the share stays right up to the coast when it is interpolated.
 *
 * Run with `KOPPEN=<path to 1991_2020/koppen_geiger_0p00833333.tif> npm run aridity`. The file is
 * in `koppen_geiger_tif.zip` at https://doi.org/10.6084/m9.figshare.21789074 (with `legend.txt`,
 * which gives the class numbers below). It isn't kept in the repo.
 */
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { fromFile } from 'geotiff'
import { expect, it } from 'vitest'
import { encodeGreyscalePng } from '../heightmap/png'
import { decodeAridity, dryShare } from '../scenario/aridity'

const OUT = 'src/scenario/data/aridity.png'
/** `legend.txt`: 4 BWh (arid, desert, hot), 5 BWk (arid, desert, cold); 0 is no data (sea). */
const DESERT_CLASSES = new Set([4, 5])
/** Cells per degree in the grid. */
const PER_DEGREE = 10
/** How many cells out from the land the sea cells take its share. */
const SEA_REACH = 3

const PLACES: { name: string; lat: number; lon: number; dry: boolean }[] = [
  { name: 'Las Vegas', lat: 36.17, lon: -115.14, dry: true },
  { name: 'Phoenix', lat: 33.45, lon: -112.07, dry: true },
  { name: 'Cairo', lat: 30.04, lon: 31.24, dry: true },
  { name: 'Denver', lat: 39.74, lon: -104.99, dry: false },
  { name: 'Utrecht', lat: 52.09, lon: 5.12, dry: false },
]

it('aridity grid', { timeout: 30 * 60_000 }, async () => {
  const path = process.env.KOPPEN
  if (!path) throw new Error('Set KOPPEN to the 1 km 1991–2020 Köppen–Geiger GeoTIFF')
  const tiff = await fromFile(path)
  const image = await tiff.getImage()
  const [width, height] = [image.getWidth(), image.getHeight()]
  const [west, north] = image.getOrigin()
  const [dx, dy] = image.getResolution()
  expect([west, north]).toEqual([-180, 90])
  const scale = Math.round(1 / (dx * PER_DEGREE)) // pixels per cell side
  expect(Math.abs(dx * scale * PER_DEGREE - 1)).toBeLessThan(1e-9)
  expect(Math.abs(dy + dx)).toBeLessThan(1e-12)
  const [gw, gh] = [width / scale, height / scale]
  expect([gw, gh]).toEqual([360 * PER_DEGREE, 180 * PER_DEGREE])
  console.log(`${path}: ${width} × ${height}, ${scale} × ${scale} pixels per cell`)

  const land = new Uint32Array(gw * gh)
  const desert = new Uint32Array(gw * gh)
  // Read in bands of whole cells, a multiple of the file's tile height, so each tile is decoded once.
  const band = scale * Math.max(1, Math.floor((4 * image.getTileHeight()) / scale))
  for (let y0 = 0; y0 < height; y0 += band) {
    const y1 = Math.min(height, y0 + band)
    const [data] = (await image.readRasters({ window: [0, y0, width, y1] })) as unknown as [
      Uint8Array,
    ]
    for (let y = y0; y < y1; y++) {
      const row = Math.floor(y / scale) * gw
      const line = (y - y0) * width
      for (let x = 0; x < width; x++) {
        const v = data[line + x]
        if (v === 0) continue
        const cell = row + Math.floor(x / scale)
        land[cell]++
        if (DESERT_CLASSES.has(v)) desert[cell]++
      }
    }
  }

  const share = new Uint8Array(gw * gh)
  const known = new Uint8Array(gw * gh)
  for (let i = 0; i < share.length; i++) {
    if (!land[i]) continue
    share[i] = Math.round((255 * desert[i]) / land[i])
    known[i] = 1
  }
  // Sea cells next to known cells take their mean, one ring further out each pass.
  for (let pass = 0; pass < SEA_REACH; pass++) {
    const filled: [number, number][] = []
    for (let r = 0; r < gh; r++) {
      for (let c = 0; c < gw; c++) {
        const i = r * gw + c
        if (known[i]) continue
        let sum = 0
        let n = 0
        for (let dr = -1; dr <= 1; dr++) {
          const rr = r + dr
          if (rr < 0 || rr >= gh) continue
          for (let dc = -1; dc <= 1; dc++) {
            const j = rr * gw + ((c + dc + gw) % gw)
            if (known[j]) {
              sum += share[j]
              n++
            }
          }
        }
        if (n) filled.push([i, Math.round(sum / n)])
      }
    }
    for (const [i, v] of filled) {
      share[i] = v
      known[i] = 1
    }
  }

  writeFileSync(OUT, encodeGreyscalePng(share, gw, gh))
  const grid = decodeAridity(new Uint8Array(readFileSync(OUT)))
  const dryCells = share.reduce((a, v) => a + (v >= 128 ? 1 : 0), 0)
  console.log(
    `${OUT}: ${gw} × ${gh}, ${Math.round(statSync(OUT).size / 1024)} KB, ${dryCells} cells half dry or more`,
  )
  for (const p of PLACES) {
    const s = dryShare(grid, p.lat, p.lon)
    console.log(`  ${p.name}: ${s.toFixed(2)}`)
    expect(s, p.name).toBe(p.dry ? 1 : 0)
  }
})
