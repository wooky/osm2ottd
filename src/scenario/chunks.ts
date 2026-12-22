/**
 * The chunks of a scenario file, in OpenTTD's own order (docs/scenario/spec.md, "Savegame").
 * Field names and types are OpenTTD 15.3's at savegame version 362 (`saveload/map_sl.cpp`,
 * `misc_sl.cpp`, `settings_sl.cpp`, `town_sl.cpp`, `industry_sl.cpp`, `game_sl.cpp`,
 * `newgrf_sl.cpp`).
 */
import type { Climate } from '../state/climate'
import { DEFAULT_SNOW_LINE_HEIGHT, LANDSCAPE } from './climate'
import { cargoSlot, INVALID_CARGO } from './cargo'
import { Salt, tileHash } from './hash'
import type { Industry } from './industries'
import { INDUSTRY_TYPES } from './industryTypes'
import { ScenarioMap } from './map'
import type { Chunk } from './savegame/writer'
import type { Field, TableRecord } from './savegame/table'

/** One town as the scenario builds it; the rest of its record is set as founding sets it. */
export interface TownInput {
  /** The town's custom name, at most 31 characters. */
  name: string
  /** The centre tile's index. */
  xy: number
  /** A city (`larger_town`). */
  city: boolean
  /** Buildings in the town (a multi-tile house counts once), for its starting growth rate. */
  houses: number
  hasChurch: boolean
  hasStadium: boolean
}

export interface ScenarioOptions {
  startYear: number
  climate: Climate
  /** The sub-arctic snow line; other climates write OpenTTD's default. */
  snowLine?: number
  towns: readonly TownInput[]
  /** Industries, ids from 0 in order; with none, no industry chunks are written. */
  industries?: readonly Industry[]
  /** Seeds the game's random state, so the same request gives the same file. */
  seed: number
}

/** Days from 1 January of year 0 to 1 January of `year` (`DateAtStartOfYear`). */
export function dateAtStartOfYear(year: number): number {
  const leapYears =
    year === 0
      ? 0
      : Math.floor((year - 1) / 4) - Math.floor((year - 1) / 100) + Math.floor((year - 1) / 400) + 1
  return 365 * year + leapYears
}

/** `map_height_limit` as OpenTTD's generator sets it: room above the highest point. */
export function heightLimit(maxHeight: number): number {
  return Math.min(255, Math.max(30, maxHeight + 15))
}

const BLOCK = 1 << 16

function u8Parts(array: Uint8Array): () => Iterable<Uint8Array> {
  return function* () {
    for (let at = 0; at < array.length; at += BLOCK) yield array.subarray(at, at + BLOCK)
  }
}

function u16Parts(array: Uint16Array): () => Iterable<Uint8Array> {
  return function* () {
    for (let at = 0; at < array.length; at += BLOCK) {
      const end = Math.min(array.length, at + BLOCK)
      const out = new Uint8Array((end - at) * 2)
      for (let i = at, o = 0; i < end; i++, o += 2) {
        out[o] = array[i] >>> 8
        out[o + 1] = array[i] & 0xff
      }
      yield out
    }
  }
}

function mapChunks(map: ScenarioMap): Chunk[] {
  const u8 = (tag: string, a: Uint8Array): Chunk => ({
    tag,
    kind: 'riff',
    length: a.length,
    parts: u8Parts(a),
  })
  const u16 = (tag: string, a: Uint16Array): Chunk => ({
    tag,
    kind: 'riff',
    length: a.length * 2,
    parts: u16Parts(a),
  })
  return [
    {
      tag: 'MAPS',
      kind: 'table',
      fields: [
        { name: 'dim_x', type: 'u32' },
        { name: 'dim_y', type: 'u32' },
      ],
      records: [{ dim_x: map.sizeX, dim_y: map.sizeY }],
    },
    u8('MAPT', map.type),
    u8('MAPH', map.height),
    u8('MAPO', map.m1),
    u16('MAP2', map.m2),
    u8('M3LO', map.m3),
    u8('M3HI', map.m4),
    u8('MAP5', map.m5),
    u8('MAPE', map.m6),
    u8('MAP7', map.m7),
    u16('MAP8', map.m8),
  ]
}

const DATE_FIELDS: readonly Field[] = [
  { name: 'date', type: 'i32' },
  { name: 'date_fract', type: 'u16' },
  { name: 'tick_counter', type: 'u64' },
  { name: 'economy_date', type: 'i32' },
  { name: 'economy_date_fract', type: 'u16' },
  { name: 'days_since_last_month', type: 'u32' },
  { name: 'calendar_sub_date_fract', type: 'u16' },
  { name: 'cur_tileloop_tile', type: 'u32' },
  { name: 'next_disaster_start', type: 'u16' },
  { name: 'random_state[0]', type: 'u32' },
  { name: 'random_state[1]', type: 'u32' },
  { name: 'company_tick_counter', type: 'u8' },
  { name: 'trees_tick_counter', type: 'u8' },
  { name: 'pause_mode', type: 'u8' },
  { name: 'id', type: 'string' },
  { name: 'competitors_interval', type: 'u32' },
  { name: 'competitors_interval_elapsed', type: 'u32' },
  { name: 'competitors_interval_fired', type: 'bool' },
]

/** A small deterministic mixer for the seeds. */
function mix(n: number): number {
  let h = n >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
  return (h ^ (h >>> 16)) >>> 0
}

function dateChunk(options: ScenarioOptions): Chunk {
  const date = dateAtStartOfYear(options.startYear)
  return {
    tag: 'DATE',
    kind: 'table',
    fields: DATE_FIELDS,
    records: [
      {
        date,
        date_fract: 0,
        tick_counter: 0n,
        economy_date: date,
        economy_date_fract: 0,
        days_since_last_month: 0,
        calendar_sub_date_fract: 0,
        cur_tileloop_tile: 1,
        // As StartupDisasters sets it: 730 days plus up to 511.
        next_disaster_start: 730 + (mix(options.seed ^ 0xd15a) & 0x1ff),
        'random_state[0]': mix(options.seed),
        'random_state[1]': mix(options.seed + 1),
        company_tick_counter: 0,
        trees_tick_counter: 0,
        pause_mode: 0,
        id: '',
        // A new game's competitor timer: no period, already fired (`Abort`).
        competitors_interval: 0,
        competitors_interval_elapsed: 0,
        competitors_interval_fired: true,
      },
    ],
  }
}

const ZOOM_NORMAL = 2
/** World units per tile (`TILE_SIZE`) and per height level (`TILE_HEIGHT`). */
const TILE_SIZE = 16
const TILE_HEIGHT = 8
/** Pixel scale at normal zoom (`ZOOM_BASE`). */
const ZOOM_BASE = 4
/** The window size assumed for centring; OpenTTD keeps the saved scroll position as it is. */
const ASSUMED_VIEW = { width: 1280, height: 720 }

/** The camera on the map's centre at normal zoom (`RemapCoords`, `MapXYZToViewport`). */
function viewChunk(map: ScenarioMap): Chunk {
  const cx = map.sizeX >> 1
  const cy = map.sizeY >> 1
  const x = cx * TILE_SIZE + TILE_SIZE / 2
  const y = cy * TILE_SIZE + TILE_SIZE / 2
  const z = map.height[map.index(cx, cy)] * TILE_HEIGHT
  const px = (y - x) * 2 * ZOOM_BASE
  const py = (y + x - z) * ZOOM_BASE
  return {
    tag: 'VIEW',
    kind: 'table',
    fields: [
      { name: 'x', type: 'i32' },
      { name: 'y', type: 'i32' },
      { name: 'zoom', type: 'u8' },
    ],
    records: [
      {
        x: px - (ASSUMED_VIEW.width * ZOOM_BASE) / 2,
        y: py - (ASSUMED_VIEW.height * ZOOM_BASE) / 2,
        zoom: ZOOM_NORMAL,
      },
    ],
  }
}

/** Only the settings the map depends on; the rest stay the player's own. */
function settingsChunk(map: ScenarioMap, options: ScenarioOptions): Chunk {
  return {
    tag: 'PATS',
    kind: 'table',
    fields: [
      { name: 'game_creation.landscape', type: 'u8' },
      { name: 'game_creation.snow_line_height', type: 'u8' },
      { name: 'game_creation.starting_year', type: 'i32' },
      { name: 'construction.map_height_limit', type: 'u8' },
      { name: 'construction.freeform_edges', type: 'bool' },
      { name: 'economy.timekeeping_units', type: 'u8' },
    ],
    records: [
      {
        'game_creation.landscape': LANDSCAPE[options.climate],
        'game_creation.snow_line_height': options.snowLine ?? DEFAULT_SNOW_LINE_HEIGHT,
        'game_creation.starting_year': options.startYear,
        'construction.map_height_limit': heightLimit(map.maxHeight()),
        'construction.freeform_edges': true,
        'economy.timekeeping_units': 0, // calendar
      },
    ],
  }
}

/** `MAX_COMPANIES`, `NUM_TAE`. */
const MAX_COMPANIES = 15
const NUM_TAE = 6
/** `TownAcceptanceEffect`: `TAE_WATER`, `TAE_FOOD`. */
const TAE_WATER = 4
const TAE_FOOD = 5
/** `TOWN_GROWTH_WINTER`, `TOWN_GROWTH_DESERT` (`town.h`): any amount, above the snow line or in the desert. */
const TOWN_GROWTH_WINTER = 0xfffffffe
const TOWN_GROWTH_DESERT = 0xffffffff
const RATING_INITIAL = 500
/** `SPECSTR_TOWNNAME_START`: the English town name generator, with no NewGRF. */
const TOWNNAME_ENGLISH = 0x20c0
const COMPANY_INVALID = 0xff
const TOWN_GROWTH_TICKS = 70
const MAX_TOWN_GROWTH_TICKS = 930
/** `TownFlag` bits. */
const HAS_CHURCH = 1 << 1
const HAS_STADIUM = 1 << 2
const LAYOUT_ORIGINAL = 0

const TOWN_FIELDS: readonly Field[] = [
  { name: 'xy', type: 'u32' },
  { name: 'townnamegrfid', type: 'u32' },
  { name: 'townnametype', type: 'u16' },
  { name: 'townnameparts', type: 'u32' },
  { name: 'name', type: 'string' },
  { name: 'flags', type: 'u8' },
  { name: 'statues', type: 'u16' },
  { name: 'have_ratings', type: 'u16' },
  { name: 'ratings', type: 'array', of: 'i16' },
  { name: 'unwanted', type: 'array', of: 'i8' },
  { name: 'goal', type: 'array', of: 'u32' },
  { name: 'text', type: 'string' },
  { name: 'time_until_rebuild', type: 'u16' },
  { name: 'grow_counter', type: 'u16' },
  { name: 'growth_rate', type: 'u16' },
  { name: 'fund_buildings_months', type: 'u8' },
  { name: 'road_build_months', type: 'u8' },
  { name: 'exclusivity', type: 'u8' },
  { name: 'exclusive_counter', type: 'u8' },
  { name: 'larger_town', type: 'bool' },
  { name: 'layout', type: 'u8' },
  { name: 'valid_history', type: 'u64' },
  { name: 'psa_list', type: 'array', of: 'u32' },
  {
    name: 'supplied',
    type: 'struct',
    fields: [
      { name: 'cargo', type: 'u8' },
      {
        name: 'history',
        type: 'struct',
        fields: [
          { name: 'production', type: 'u32' },
          { name: 'transported', type: 'u32' },
        ],
      },
    ],
  },
  {
    name: 'received',
    type: 'struct',
    fields: [
      { name: 'old_max', type: 'u16' },
      { name: 'new_max', type: 'u16' },
      { name: 'old_act', type: 'u16' },
      { name: 'new_act', type: 'u16' },
    ],
  },
]

/** `TownTicksToGameTicks`. */
function townTicksToGameTicks(ticks: number): number {
  return (Math.min(ticks, MAX_TOWN_GROWTH_TICKS) + 1) * TOWN_GROWTH_TICKS - 1
}

/**
 * The growth rate a newly founded town gets (`GetNormalGrowthRate` with no stations, no funding
 * and the default town growth speed); OpenTTD recomputes it every month.
 */
export function initialGrowthRate(houses: number, city: boolean): number {
  let m = 320 >> 1
  if (city) m = Math.floor(m / 2)
  return townTicksToGameTicks(Math.floor(m / (Math.floor(houses / 50) + 1)))
}

/** The grow counter after founding: index % 70, rescaled by `UpdateTownGrowCounter`. */
export function initialGrowCounter(index: number, growthRate: number): number {
  const before = townTicksToGameTicks(250)
  const counter = index % TOWN_GROWTH_TICKS
  // RoundDivSU(counter * (rate + 1), before + 1)
  const b = before + 1
  return counter === 0 ? 0 : Math.floor((counter * (growthRate + 1) + Math.floor(b / 2)) / b)
}

/**
 * The growth goals `DoCreateTown` sets for a town founded in `climate`, by town effect: food in
 * winter for sub-arctic, food and water in the desert for sub-tropical.
 */
export function townGoals(climate: Climate): number[] {
  const goal = new Array(NUM_TAE).fill(0)
  if (climate === 'arctic') goal[TAE_FOOD] = TOWN_GROWTH_WINTER
  if (climate === 'tropic') goal[TAE_FOOD] = goal[TAE_WATER] = TOWN_GROWTH_DESERT
  return goal
}

export function townRecord(
  town: TownInput,
  index: number,
  climate: Climate = 'temperate',
): TableRecord {
  const growthRate = initialGrowthRate(town.houses, town.city)
  return {
    xy: town.xy,
    townnamegrfid: 0,
    townnametype: TOWNNAME_ENGLISH,
    townnameparts: mix(index + 0x70e),
    name: town.name,
    flags: (town.hasChurch ? HAS_CHURCH : 0) | (town.hasStadium ? HAS_STADIUM : 0),
    statues: 0,
    have_ratings: 0,
    ratings: new Array(MAX_COMPANIES).fill(RATING_INITIAL),
    unwanted: new Array(MAX_COMPANIES).fill(0),
    goal: townGoals(climate),
    text: '',
    time_until_rebuild: 10,
    grow_counter: initialGrowCounter(index, growthRate),
    growth_rate: growthRate,
    fund_buildings_months: 0,
    road_build_months: 0,
    exclusivity: COMPANY_INVALID,
    exclusive_counter: 0,
    larger_town: town.city,
    layout: LAYOUT_ORIGINAL,
    valid_history: 0n,
    psa_list: [],
    supplied: [],
    received: Array.from({ length: NUM_TAE }, () => ({
      old_max: 0,
      new_max: 0,
      old_act: 0,
      new_act: 0,
    })),
  }
}

/** Every chunk of the scenario, in OpenTTD's order. */
export function scenarioChunks(map: ScenarioMap, options: ScenarioOptions): Chunk[] {
  return [
    ...mapChunks(map),
    dateChunk(options),
    viewChunk(map),
    settingsChunk(map, options),
    {
      tag: 'CITY',
      kind: 'table',
      fields: TOWN_FIELDS,
      records: options.towns.map((t, k) => townRecord(t, k, options.climate)),
    },
    ...industryChunks(options),
    // No records: no GameScript, rather than the player's configured one.
    {
      tag: 'GSDT',
      kind: 'table',
      fields: [
        { name: 'name', type: 'string' },
        { name: 'settings', type: 'string' },
        { name: 'version', type: 'u32' },
      ],
      records: [],
    },
    // No records: no NewGRFs, rather than the player's new-game ones.
    {
      tag: 'NGRF',
      kind: 'table',
      fields: [
        { name: 'filename', type: 'string' },
        { name: 'ident.grfid', type: 'u32' },
        { name: 'ident.md5sum', type: 'array', of: 'u8' },
        { name: 'version', type: 'u32' },
        { name: 'param', type: 'array', of: 'u32' },
        { name: 'num_params', type: 'u8' },
        { name: 'palette', type: 'u8' },
      ],
      records: [],
    },
  ]
}

/** `HISTORY_RECORDS`: this month, 24 months, 17 quarters and 19 years. */
export const HISTORY_RECORDS = 61
const LAST_MONTH = 1
/** `PRODLEVEL_DEFAULT`. */
const PRODLEVEL_DEFAULT = 0x10
/** `OWNER_NONE` and `INVALID_OWNER`. */
const OWNER_NONE = 0x10
const INVALID_OWNER = 0xff
/** `IndustryConstructionType::MapGeneration`. */
const CONSTRUCTION_MAP_GENERATION = 2
/** `NUM_INDUSTRYTYPES`: the builder keeps a row for every possible type, new ones included. */
const NUM_INDUSTRYTYPES = 240

const INDUSTRY_FIELDS: readonly Field[] = [
  { name: 'location.tile', type: 'u32' },
  { name: 'location.w', type: 'u8' },
  { name: 'location.h', type: 'u8' },
  // References are saved as index + 1, 0 for none.
  { name: 'town', type: 'u32' },
  { name: 'neutral_station', type: 'u32' },
  { name: 'prod_level', type: 'u8' },
  { name: 'counter', type: 'u16' },
  { name: 'type', type: 'u8' },
  { name: 'owner', type: 'u8' },
  { name: 'random_colour', type: 'u8' },
  { name: 'last_prod_year', type: 'i32' },
  { name: 'was_cargo_delivered', type: 'u8' },
  { name: 'ctlflags', type: 'u8' },
  { name: 'founder', type: 'u8' },
  { name: 'construction_date', type: 'i32' },
  { name: 'construction_type', type: 'u8' },
  { name: 'selected_layout', type: 'u8' },
  { name: 'exclusive_supplier', type: 'u8' },
  { name: 'exclusive_consumer', type: 'u8' },
  { name: 'psa', type: 'u32' },
  { name: 'random', type: 'u16' },
  { name: 'text', type: 'string' },
  { name: 'valid_history', type: 'u64' },
  {
    name: 'accepted',
    type: 'struct',
    fields: [
      { name: 'cargo', type: 'u8' },
      { name: 'waiting', type: 'u16' },
      { name: 'last_accepted', type: 'i32' },
      { name: 'accumulated_waiting', type: 'u32' },
      {
        name: 'history',
        type: 'struct',
        fields: [
          { name: 'accepted', type: 'u16' },
          { name: 'waiting', type: 'u16' },
        ],
      },
    ],
  },
  {
    name: 'produced',
    type: 'struct',
    fields: [
      { name: 'cargo', type: 'u8' },
      { name: 'waiting', type: 'u16' },
      { name: 'rate', type: 'u8' },
      {
        name: 'history',
        type: 'struct',
        fields: [
          { name: 'production', type: 'u16' },
          { name: 'transported', type: 'u16' },
        ],
      },
    ],
  },
]

/** A list of cargo slots, with the trailing invalid ones dropped, as the industry keeps them. */
function cargoSlots(climate: Climate, cargos: readonly (string | readonly string[])[]): number[] {
  const slots = cargos.map((c) => cargoSlot(climate, c))
  while (slots.length && slots[slots.length - 1] === INVALID_CARGO) slots.pop()
  return slots
}

/**
 * A production rate as OpenTTD's smooth economy randomises it for a new industry:
 * `(RandomRange(256) + 128) * rate >> 8`, at most 255, the random part from `hash`.
 */
export function initialProductionRate(rate: number, hash: number): number {
  return Math.min(255, (((hash % 256) + 128) * rate) >> 8)
}

/**
 * An industry's `INDY` record, as `DoCreateNewIndustry` sets it for an industry built at map
 * generation (docs/industries/spec.md, "Industry records"): random fields from the industry's
 * hash, each produced cargo's rate randomised and last month's production set to 8 × the rate.
 */
export function industryRecord(
  industry: Industry,
  climate: Climate,
  startYear: number,
): TableRecord {
  const type = INDUSTRY_TYPES[industry.type]
  const seed = industry.seed
  const produced = cargoSlots(
    climate,
    type.produced.map((p) => p.cargo),
  ).map((cargo, k) => {
    if (cargo === INVALID_CARGO) return { cargo, waiting: 0, rate: 0, history: [] }
    const rate = initialProductionRate(
      type.produced[k].rate,
      tileHash(industry.tile, Salt.industryProduction + 16 * k),
    )
    const history = Array.from({ length: HISTORY_RECORDS }, (_, r) => ({
      production: r === LAST_MONTH ? rate * 8 : 0,
      transported: 0,
    }))
    return { cargo, waiting: 0, rate, history }
  })
  const accepted = cargoSlots(climate, type.accepted).map((cargo) => ({
    cargo,
    waiting: 0,
    last_accepted: 0,
    accumulated_waiting: 0,
    history: [],
  }))
  return {
    'location.tile': industry.tile,
    'location.w': industry.w,
    'location.h': industry.h,
    town: industry.town + 1,
    neutral_station: 0,
    prod_level: PRODLEVEL_DEFAULT,
    counter: (seed >>> 4) & 0xfff,
    type: industry.type,
    owner: OWNER_NONE,
    random_colour: seed & 0xf,
    last_prod_year: startYear,
    was_cargo_delivered: 0,
    ctlflags: 0,
    founder: OWNER_NONE,
    construction_date: dateAtStartOfYear(startYear),
    construction_type: CONSTRUCTION_MAP_GENERATION,
    selected_layout: industry.layout + 1,
    exclusive_supplier: INVALID_OWNER,
    exclusive_consumer: INVALID_OWNER,
    psa: 0,
    random: (seed >>> 16) & 0xffff,
    text: '',
    // `UpdateValidHistory` after the first month: only last month is valid.
    valid_history: 2n,
    accepted,
    produced,
  }
}

/**
 * The industries and the industry builder's state as OpenTTD leaves it after generating a map
 * (`IndustryBuildData::Reset`): `wanted_inds` the number of industries × 65536, every type's row
 * reset, so new industries open during the game at the usual pace. Nothing without industries.
 */
function industryChunks(options: ScenarioOptions): Chunk[] {
  const industries = options.industries ?? []
  if (industries.length === 0) return []
  return [
    {
      tag: 'INDY',
      kind: 'table',
      fields: INDUSTRY_FIELDS,
      records: industries.map((ind) => industryRecord(ind, options.climate, options.startYear)),
    },
    {
      tag: 'IBLD',
      kind: 'table',
      fields: [{ name: 'wanted_inds', type: 'u32' }],
      records: [{ wanted_inds: industries.length * 65536 }],
    },
    {
      tag: 'ITBL',
      kind: 'table',
      fields: [
        { name: 'probability', type: 'u32' },
        { name: 'min_number', type: 'u8' },
        { name: 'target_count', type: 'u16' },
        { name: 'max_wait', type: 'u16' },
        { name: 'wait_count', type: 'u16' },
      ],
      records: Array.from({ length: NUM_INDUSTRYTYPES }, () => ({
        probability: 0,
        min_number: 0,
        target_count: 0,
        max_wait: 1,
        wait_count: 0,
      })),
    },
  ]
}
