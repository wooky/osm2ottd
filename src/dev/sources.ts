/**
 * Development page (dev/sources.html): checks the heightmap data sources from a real browser.
 * Not part of the production build.
 */
import { CrossingIndex, seaMask, wayToTileCoords } from '../heightmap/coastline'
import { coastlinePieces, createOverpassSource } from '../heightmap/sources/overpass'
import { createTerrariumSource } from '../heightmap/sources/terrarium'
import { mapGrid } from '../heightmap/tiles'

/** Values for tile 10/525/337 decoded outside the browser (Python + Pillow), in 1/256 m. */
const TERRARIUM_EXPECTED = {
  tile: { z: 10, x: 525, y: 337, column: 525 },
  points: { '0,0': -856, '128,128': -1639, '255,255': -466, '17,200': -1021, '200,17': -1659 },
  sum: -61713503,
  min: -2063,
  max: 1810,
}

function output(id: string) {
  const pre = document.getElementById(id)!
  pre.textContent = ''
  return {
    line: (text: string, cls?: 'pass' | 'fail') => {
      const span = document.createElement('span')
      if (cls) span.className = cls
      span.textContent = text + '\n'
      pre.append(span)
    },
  }
}

async function checkTerrarium() {
  const out = output('terrarium-out')
  try {
    const source = createTerrariumSource()
    let elevations: Int32Array | undefined
    const start = performance.now()
    await source.fetchTiles([TERRARIUM_EXPECTED.tile], (_t, e) => (elevations = e))
    out.line(`Downloaded and decoded in ${Math.round(performance.now() - start)} ms.`)
    const e = elevations!
    let sum = 0
    let min = Infinity
    let max = -Infinity
    for (const v of e) {
      sum += v
      min = Math.min(min, v)
      max = Math.max(max, v)
    }
    let ok = true
    for (const [key, expected] of Object.entries(TERRARIUM_EXPECTED.points)) {
      const [x, y] = key.split(',').map(Number)
      const got = e[y * 256 + x]
      ok &&= got === expected
      out.line(`pixel ${key}: ${got} (expected ${expected})`, got === expected ? 'pass' : 'fail')
    }
    for (const [name, got, expected] of [
      ['sum', sum, TERRARIUM_EXPECTED.sum],
      ['min', min, TERRARIUM_EXPECTED.min],
      ['max', max, TERRARIUM_EXPECTED.max],
    ] as const) {
      ok &&= got === expected
      out.line(`${name}: ${got} (expected ${expected})`, got === expected ? 'pass' : 'fail')
    }
    out.line(
      ok ? 'PASS: the browser decodes Terrarium tiles unchanged.' : 'FAIL: values differ.',
      ok ? 'pass' : 'fail',
    )
  } catch (e) {
    out.line(`FAIL: ${e instanceof Error ? e.message : String(e)}`, 'fail')
  }
}

async function checkOverpass() {
  const out = output('overpass-out')
  try {
    const source = createOverpassSource()
    const grid = mapGrid({
      bounds: { north: 52.45, south: 52.3, west: 4.4, east: 4.65 },
      map: { width: 64, height: 64 },
    })
    const pieces = coastlinePieces(grid)
    const estimate = await source.estimate(pieces)
    out.line(
      `Estimate: ${estimate.ways} ways, ${estimate.megabytes.toFixed(2)} MB, ${estimate.seconds.toFixed(1)} s.`,
    )
    const index = new CrossingIndex(grid.width, grid.height)
    let ways = 0
    const start = performance.now()
    await source.fetchPieces(pieces, (way) => {
      ways++
      index.addWay(wayToTileCoords(grid, way))
    })
    const mask = seaMask(index)
    if (!mask) throw new Error('No coastline crossed the box.')
    const share = mask.reduce((a, b) => a + b, 0) / mask.length
    out.line(`Downloaded ${ways} ways in ${Math.round(performance.now() - start)} ms.`)
    for (let r = 0; r < grid.height; r += 4) {
      out.line(Array.from(mask.subarray(r * 64, r * 64 + 64), (s) => (s ? '~' : '#')).join(''))
    }
    const seaWest = mask[32 * 64] === 1 && mask[32 * 64 + 63] === 0
    out.line(
      `Sea share ${share.toFixed(3)}; sea in the west, land in the east: ${seaWest ? 'yes' : 'no'}`,
      seaWest ? 'pass' : 'fail',
    )
    const near = await source.nearest({ lat: 31.5, lng: 35.45 }, 20_000)
    out.line(
      `Coastline ways within 20 km of the Dead Sea: ${near.length} (expected 0)`,
      near.length === 0 ? 'pass' : 'fail',
    )
  } catch (e) {
    out.line(`FAIL: ${e instanceof Error ? e.message : String(e)}`, 'fail')
  }
}

document.getElementById('terrarium')!.addEventListener('click', checkTerrarium)
document.getElementById('overpass')!.addEventListener('click', checkOverpass)
