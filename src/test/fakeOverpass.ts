/**
 * A fake Overpass server for tests of the cell downloads: it answers the queries the sources make
 * (data, CSV rows and `out count`) from a small made-up world, the way a real server would, so
 * tests can run the real sources, cache and pipelines against it and count the requests.
 */
import { vi } from 'vitest'
import type { Bounds } from '../geo/mercator'
import type { FetchDeps } from '../heightmap/fetch'
import { OVERPASS_ENDPOINTS } from '../heightmap/sources/overpass'

type Point = { lat: number; lon: number }

export interface FakeElement {
  type: string
  id: number
  tags?: Record<string, string>
  /** A way's node ids. */
  nodes?: number[]
  /** A node's position. */
  lat?: number
  lon?: number
  geometry?: Point[]
}

export interface FakeBuilding {
  lat: number
  lon: number
  building: string
}

/** What the world holds, by the tag its queries ask for. */
export interface FakeWorld {
  places?: FakeElement[]
  buildings?: FakeBuilding[]
  landUse?: FakeElement[]
  coastlines?: FakeElement[]
  /** Ways with `highway=*`; each road layer's query gets its own classes. */
  roads?: FakeElement[]
  water?: FakeElement[]
  forests?: FakeElement[]
  /** Desert and rainforest areas. */
  zones?: FakeElement[]
  green?: FakeElement[]
  industries?: FakeElement[]
}

const BOX = /\((-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)\)/

function parseBox(segment: string): Bounds {
  const m = BOX.exec(segment)
  if (!m) throw new Error(`No bounding box in ${segment}`)
  const [south, west, north, east] = m.slice(1).map(Number)
  return { south, west, north, east }
}

const inBox = (b: Bounds, p: Point) =>
  p.lat >= b.south && p.lat <= b.north && p.lon >= b.west && p.lon <= b.east

/** Whether an element touches a box, as Overpass's bounding-box filter would have it. */
function touches(b: Bounds, e: FakeElement): boolean {
  if (e.lat !== undefined && e.lon !== undefined) return inBox(b, { lat: e.lat, lon: e.lon })
  const g = e.geometry ?? []
  if (!g.length) return false
  const lats = g.map((p) => p.lat)
  const lons = g.map((p) => p.lon)
  return (
    Math.min(...lats) <= b.north &&
    Math.max(...lats) >= b.south &&
    Math.min(...lons) <= b.east &&
    Math.max(...lons) >= b.west
  )
}

const centre = (e: FakeElement): Point => {
  if (e.lat !== undefined && e.lon !== undefined) return { lat: e.lat, lon: e.lon }
  const g = e.geometry!
  const lats = g.map((p) => p.lat)
  const lons = g.map((p) => p.lon)
  return {
    lat: (Math.min(...lats) + Math.max(...lats)) / 2,
    lon: (Math.min(...lons) + Math.max(...lons)) / 2,
  }
}

/** The elements of the world a statement asks for, in its box. */
function select(world: FakeWorld, segment: string): (FakeElement | FakeBuilding)[] {
  const b = parseBox(segment)
  const near = (list?: FakeElement[]) => (list ?? []).filter((e) => touches(b, e))
  const highway = /"highway"~"\^\(([a-z_|]+)\)/.exec(segment)
  if (highway) {
    const classes = highway[1].split('|')
    return near(world.roads).filter((e) =>
      classes.includes((e.tags?.highway ?? '').replace(/_link$/, '')),
    )
  }
  if (segment.includes('"waterway"')) return near(world.water)
  if (segment.includes('"landuse"="forest"')) return near(world.forests)
  if (segment.includes('"leisure"')) return near(world.green)
  if (segment.includes('"wetland"')) return near(world.zones)
  if (segment.includes('"petroleum_well"')) return near(world.industries)
  if (segment.includes('"place"')) return (world.places ?? []).filter((e) => touches(b, e))
  if (segment.includes('"building"')) return (world.buildings ?? []).filter((e) => inBox(b, e))
  if (segment.includes('"landuse"')) return (world.landUse ?? []).filter((e) => touches(b, e))
  if (segment.includes('"coastline"')) return (world.coastlines ?? []).filter((e) => touches(b, e))
  throw new Error(`The fake server doesn't know ${segment}`)
}

const count = (n: number) => ({ type: 'count', id: 0, tags: { total: String(n) } })

/** The JSON an output statement gives for an element. */
function output(e: FakeElement, out: string): object {
  if (out.includes('center') && e.type !== 'node') {
    return { type: e.type, id: e.id, tags: e.tags, center: centre(e) }
  }
  return e
}

export interface FakeServer {
  deps: FetchDeps
  /** Each request's query. */
  queries: string[]
  /** The bounding boxes each data request asked for (not the counts). */
  dataBoxes: Bounds[][]
  /** The bounding boxes each count request asked for. */
  countBoxes: Bounds[][]
}

export function fakeOverpass(world: FakeWorld): FakeServer {
  const server: FakeServer = {
    deps: { fetch: async () => new Response(), sleep: vi.fn<FetchDeps['sleep']>(async () => {}) },
    queries: [],
    dataBoxes: [],
    countBoxes: [],
  }
  server.deps.fetch = vi.fn<FetchDeps['fetch']>(async (url, init) => {
    if (!(OVERPASS_ENDPOINTS as readonly string[]).includes(String(url))) {
      throw new Error(`Not an Overpass server: ${String(url)}`)
    }
    const query = new URLSearchParams(String(init?.body)).get('data')!
    server.queries.push(query)
    const header = /^(\[[^\]]*\])+;/.exec(query)![0]
    const csv = header.includes('out:csv')
    const segments = query.slice(header.length).split('out count;').slice(0, -1)
    const outputs = segments.map((s) => /out [a-z ]*;$/.exec(s)?.[0])
    const boxes = segments.map(parseBox)
    if (outputs.every((o) => o)) server.dataBoxes.push(boxes)
    else server.countBoxes.push(boxes)

    if (csv) {
      const rows: string[] = []
      for (const s of segments) {
        const found = select(world, s) as FakeBuilding[]
        for (const b of found) rows.push(`${b.lat}\t${b.lon}\t${b.building}\t\t\t`)
        rows.push(`\t\t\t\t\t${found.length}`)
      }
      return new Response(rows.map((r) => `${r}\n`).join(''))
    }
    const elements: object[] = []
    segments.forEach((s, n) => {
      const found = select(world, s)
      const out = outputs[n]
      if (out) for (const e of found) elements.push(output(e as FakeElement, out))
      elements.push(count(found.length))
    })
    return new Response(JSON.stringify({ elements }))
  })
  return server
}
