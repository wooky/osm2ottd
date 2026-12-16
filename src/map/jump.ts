import type L from 'leaflet'
import type { Bounds } from '../geo/mercator'
import { fromLeafletBounds, toLeafletBounds } from './selectionLayer'

/** Don't zoom in further than this when jumping to a place: tiny places make tiny boxes. */
export const JUMP_MAX_ZOOM = 12

/** Show `bounds` on the map without animation, and return the view the map ends up with. */
export function jumpTo(map: L.Map, bounds: Bounds): Bounds {
  map.fitBounds(toLeafletBounds(bounds), { animate: false, maxZoom: JUMP_MAX_ZOOM })
  return fromLeafletBounds(map.getBounds())
}
