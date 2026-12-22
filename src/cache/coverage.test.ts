import { describe, expect, it } from 'vitest'
import { cellAt, cellName, children, parseCellName, type Cell } from './cells'
import { cover } from './coverage'
import { cellKey, createMemoryStore, type DownloadCache } from './store'

const KIND = 'test.1'
const cell = (name: string) => parseCellName(name)
const names = (cells: Cell[]) => cells.map(cellName)

async function storeWith(...cells: string[]): Promise<DownloadCache> {
  const store = createMemoryStore()
  for (const c of cells) await store.put(cellKey(KIND, c), KIND, `answer ${c}`)
  return store
}

const keys = (cov: { cached: { key: string }[] }) =>
  cov.cached.map((r) => r.key.slice(cellKey(KIND, '').length))

describe('cover', () => {
  it('downloads everything without a store', async () => {
    const cov = await cover(null, KIND, [cell('52,5/1'), cell('52,5/0')])
    expect(cov.cached).toEqual([])
    expect(names(cov.missing)).toEqual(['52,5/0', '52,5/1'])
  })

  it('covers a cell by its own entry', async () => {
    const store = await storeWith('52,5/01')
    const cov = await cover(store, KIND, [cell('52,5/01'), cell('52,5/02')])
    expect(keys(cov)).toEqual(['52,5/01'])
    expect(names(cov.missing)).toEqual(['52,5/02'])
  })

  it('covers cells by a larger cell holding them, read once', async () => {
    const store = await storeWith('52,5/0')
    const cov = await cover(store, KIND, [cell('52,5/01'), cell('52,5/02'), cell('52,5/1')])
    expect(keys(cov)).toEqual(['52,5/0'])
    expect(names(cov.missing)).toEqual(['52,5/1'])
  })

  it('covers a cell by its children', async () => {
    const store = await storeWith(...children(cell('52,5/0')).map(cellName))
    const cov = await cover(store, KIND, [cell('52,5/0')])
    expect(keys(cov)).toEqual(['52,5/00', '52,5/01', '52,5/02', '52,5/03'])
    expect(cov.missing).toEqual([])
  })

  it('downloads only the gaps of a partly covered cell', async () => {
    // Of 52,5/0: child 00 whole, child 01 by two of its own children, 02 and 03 nothing.
    const store = await storeWith('52,5/00', '52,5/011', '52,5/013')
    const cov = await cover(store, KIND, [cell('52,5/0')])
    expect(keys(cov)).toEqual(['52,5/00', '52,5/011', '52,5/013'])
    expect(names(cov.missing)).toEqual(['52,5/010', '52,5/012', '52,5/02', '52,5/03'])
  })

  it('ignores other downloads and neighbouring cells with similar names', async () => {
    const store = await storeWith('52,50/', '52,5/1')
    await store.put(cellKey('other.1', '52,5/0'), 'other.1', 'x')
    const cov = await cover(store, KIND, [cell('52,5/0')])
    expect(cov.cached).toEqual([])
    expect(names(cov.missing)).toEqual(['52,5/0'])
  })

  it('ignores expired entries', async () => {
    const clock = { now: 0 }
    const store = createMemoryStore({ now: () => clock.now })
    await store.put(cellKey(KIND, '52,5/0'), KIND, 'x')
    clock.now = 8 * 24 * 3600 * 1000
    const cov = await cover(store, KIND, [cell('52,5/0')])
    expect(cov.cached).toEqual([])
    expect(names(cov.missing)).toEqual(['52,5/0'])
  })

  it('pins what it found, so the run keeps it', async () => {
    const store = await storeWith('52,5/0')
    const pinned: string[] = []
    store.pin = (k) => void pinned.push(...k)
    await cover(store, KIND, [cellAt(3, 52.9, 5.1)])
    expect(pinned).toEqual([cellKey(KIND, '52,5/0')])
  })
})
