import { describe, expect, it } from 'vitest'
import { unpairedBridgeHeads } from './bridges'
import { ScenarioMap } from './map'
import { DiagDir, Owner, setRoadBridgeHead } from './tiles'

describe('unpairedBridgeHeads', () => {
  const head = (map: ScenarioMap, x: number, y: number, dir: DiagDir) =>
    setRoadBridgeHead(map, map.index(x, y), { owner: Owner.none, bridgeType: 0, dir })

  it('pairs each head with the next one facing back', () => {
    const map = new ScenarioMap(64, 64)
    head(map, 2, 5, DiagDir.SW)
    head(map, 6, 5, DiagDir.NE)
    head(map, 9, 1, DiagDir.SE)
    head(map, 9, 8, DiagDir.NW)
    expect(unpairedBridgeHeads(map)).toEqual([])
  })

  it('finds a head with nothing facing back, as when a tile ends two bridges', () => {
    const map = new ScenarioMap(64, 64)
    head(map, 4, 2, DiagDir.SE)
    head(map, 4, 6, DiagDir.NW)
    // (4, 6) also starts a bridge east, so its first bridge's head now faces SW.
    head(map, 4, 6, DiagDir.SW)
    head(map, 9, 6, DiagDir.NE)
    expect(unpairedBridgeHeads(map)).toEqual([map.index(4, 2)])
  })
})
