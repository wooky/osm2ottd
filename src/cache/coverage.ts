/**
 * Which needed cells the cache covers (docs/caching/spec.md, "Answering a cell from the cache"),
 * from the index alone. A cell is covered by its own entry, by an entry of a larger cell holding
 * it, or by its four children, each covered by these same rules. A cell partly covered is split,
 * and only its uncovered children are downloaded, down to the finest level with an entry inside
 * it.
 */
import { cellName, children, parent, parseCellName, type Cell, compareNames } from './cells'
import { cellKey, type DownloadCache, type IndexRow } from './store'

export interface Coverage {
  /** The entries that cover needed cells, each once, in key order. */
  cached: IndexRow[]
  /** The cells to download, each once, in name order. */
  missing: Cell[]
}

/** A cell and the cells holding it, from the cell itself up to level 0. */
function selfAndAncestors(cell: Cell): Cell[] {
  const out: Cell[] = []
  for (let c: Cell | null = cell; c; c = parent(c)) out.push(c)
  return out
}

/** The cell an entry of `kind` is for. */
export function entryCell(kind: string, key: string): Cell {
  return parseCellName(key.slice(cellKey(kind, '').length))
}

export async function cover(
  store: DownloadCache | null,
  kind: string,
  cells: readonly Cell[],
): Promise<Coverage> {
  const cached = new Map<string, IndexRow>()
  const missing = new Map<string, Cell>()
  if (!store) {
    for (const c of cells) missing.set(cellName(c), c)
    return finish(cached, missing)
  }

  const lookups = cells.map((c) => selfAndAncestors(c).map((a) => cellKey(kind, cellName(a))))
  const found = new Map((await store.rows([...new Set(lookups.flat())])).map((r) => [r.key, r]))

  for (let n = 0; n < cells.length; n++) {
    const hit = lookups[n].find((k) => found.has(k))
    if (hit) {
      cached.set(hit, found.get(hit)!)
      continue
    }
    const inside = await store.range(cellKey(kind, cellName(cells[n])))
    split(cells[n], inside)
  }
  return finish(cached, missing)

  /** Cover `cell` from the entries inside it (not the cell itself, which has none). */
  function split(cell: Cell, inside: IndexRow[]) {
    if (!inside.length) {
      missing.set(cellName(cell), cell)
      return
    }
    for (const child of children(cell)) {
      const key = cellKey(kind, cellName(child))
      const own = inside.find((r) => r.key === key)
      if (own) cached.set(key, own)
      else
        split(
          child,
          inside.filter((r) => r.key.startsWith(key)),
        )
    }
  }

  function finish(c: Map<string, IndexRow>, m: Map<string, Cell>): Coverage {
    store?.pin([...c.keys()])
    return {
      cached: [...c.values()].sort((a, b) => compareNames(a.key, b.key)),
      missing: [...m.keys()].sort(compareNames).map((k) => m.get(k)!),
    }
  }
}
