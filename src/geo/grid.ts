/** Grid lines closer together than this on screen are replaced by a coarser step. */
export const MIN_GRID_SPACING_PX = 8

/**
 * The smallest power-of-two tile step whose grid lines are at least `minSpacingPx` apart.
 *
 * `tilesAcross` is the map size along one axis (a power of two), `pixelsAcross` the box's
 * on-screen size along the same axis. Returns `tilesAcross` when even one cell is too small,
 * which means no inner lines are drawn.
 */
export function gridStep(
  tilesAcross: number,
  pixelsAcross: number,
  minSpacingPx = MIN_GRID_SPACING_PX,
): number {
  const pxPerTile = pixelsAcross / tilesAcross
  let step = 1
  while (step < tilesAcross && step * pxPerTile < minSpacingPx) step *= 2
  return step
}
