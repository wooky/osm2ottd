/**
 * Development page (dev/sources.html): checks the heightmap and town data sources from a real
 * browser.
 * Not part of the production build.
 */
import { CrossingIndex, seaMask, wayToTileCoords } from '../heightmap/coastline'
import { coastlinePieces, createOverpassSource } from '../heightmap/sources/overpass'
import { createTerrariumSource } from '../heightmap/sources/terrarium'
import { mapGrid, type MapGrid } from '../heightmap/tiles'
import { TileCounts } from '../towns/buildings'
import { chooseTowns, type Town } from '../towns/choose'
import { landUseTiles } from '../towns/landuse'
import { townsJson } from '../towns/output'
import { parsePlaces } from '../towns/places'
import { createTownSource, townPieces } from '../towns/sources/overpass'
import { classifyTiles } from '../towns/tiles'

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

/** One character per tile, with the chosen towns marked. */
function townMap(tiles: Uint8Array, grid: MapGrid, towns: readonly Town[]): string[] {
  const rows = Array.from({ length: grid.height }, (_, r) =>
    Array.from(tiles.subarray(r * grid.width, (r + 1) * grid.width), (d) => '.hfC'[d]),
  )
  for (const t of towns) rows[t.row][t.col] = '@'
  return rows.map((r) => r.join(''))
}

async function checkTowns() {
  const out = output('towns-out')
  try {
    const source = createTownSource({
      onRetry: (r) => out.line(`retrying after: ${r.error.message}`),
    })
    // About 7 × 7 km around Amersfoort, 64 × 64 tiles of about 110 m.
    const grid = mapGrid({
      bounds: { north: 52.185, south: 52.125, west: 5.335, east: 5.435 },
      map: { width: 64, height: 64 },
    })
    let start = performance.now()
    const survey = await source.survey(grid, true, townPieces(grid))
    const json = survey.places
    const estimate = survey.estimate
    if (!estimate) throw new Error('No places found.')
    const places = parsePlaces(json, grid, { includeVillages: true, englishNames: false })
    out.line(
      `Places and counts in one request: ${json.elements.length} elements, ${places.length} kept (${places.map((p) => `${p.name} (${p.type})`).join(', ')}), ${Math.round(performance.now() - start)} ms.`,
      places.some((p) => p.name === 'Amersfoort') ? 'pass' : 'fail',
    )
    out.line(
      `Count: ${estimate.buildings} buildings (${estimate.buildingMegabytes.toFixed(2)} MB), ${estimate.landUseAreas} land-use areas (${estimate.landUseMegabytes.toFixed(2)} MB), ${Math.round(performance.now() - start)} ms.`,
    )

    start = performance.now()
    const counts = new TileCounts(grid)
    let bytes = 0
    let counted = 0
    await source.fetchBuildings(estimate.buildingPieces, (csv, piece) => {
      bytes += csv.length
      counted += counts.addCsv(csv, piece)
    })
    out.line(
      `Buildings: ${counted} counted in the box, ${(bytes / 1e6).toFixed(2)} MB, ${(bytes / Math.max(1, estimate.buildings)).toFixed(1)} bytes each, ${Math.round(performance.now() - start)} ms.`,
    )
    const tiles = classifyTiles(counts)
    const chosen = chooseTowns(places, tiles, grid)
    const share = tiles.reduce((a, d) => a + (d ? 1 : 0), 0) / tiles.length
    out.line(
      `Town tiles: ${(share * 100).toFixed(0)}%. Towns: ${chosen.towns.map((t) => `${t.name} ${t.population}`).join(', ')}; ${chosen.dropped} dropped for spacing.`,
      chosen.towns[0]?.name === 'Amersfoort' ? 'pass' : 'fail',
    )
    for (const line of townMap(tiles, grid, chosen.towns)) out.line(line)

    start = performance.now()
    const landUse = new Uint8Array(grid.width * grid.height)
    await source.fetchLandUse(estimate.landUsePieces, (j) => landUseTiles(j, grid, landUse))
    const fromLandUse = chooseTowns(places, landUse, grid)
    out.line(
      `Land use: ${Math.round(performance.now() - start)} ms. Towns: ${fromLandUse.towns.map((t) => `${t.name} ${t.population}`).join(', ')}.`,
    )
    for (const line of townMap(landUse, grid, fromLandUse.towns)) out.line(line)

    out.line('Town file for OpenTTD 16:')
    out.line(townsJson(chosen.towns, grid, 16))
  } catch (e) {
    out.line(`FAIL: ${e instanceof Error ? e.message : String(e)}`, 'fail')
  }
}

document.getElementById('terrarium')!.addEventListener('click', checkTerrarium)
document.getElementById('overpass')!.addEventListener('click', checkOverpass)
document.getElementById('towns')!.addEventListener('click', checkTowns)
