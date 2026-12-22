/**
 * Each climate's cargo slots (`_default_climate_cargo`, `table/cargo_const.h`): a cargo is saved
 * as its slot number in the climate, 0 to 11. A slot holding no cargo in the climate is null.
 */
import type { Climate } from '../state/climate'
import type { CargoRef } from './industryTypes'

export const CLIMATE_CARGO: Readonly<Record<Climate, readonly (string | null)[]>> = {
  temperate: [
    'PASS',
    'COAL',
    'MAIL',
    'OIL_',
    'LVST',
    'GOOD',
    'GRAI',
    'WOOD',
    'IORE',
    'STEL',
    'VALU',
    null,
  ],
  arctic: [
    'PASS',
    'COAL',
    'MAIL',
    'OIL_',
    'LVST',
    'GOOD',
    'WHEA',
    'WOOD',
    null,
    'PAPR',
    'GOLD',
    'FOOD',
  ],
  tropic: [
    'PASS',
    'RUBR',
    'MAIL',
    'OIL_',
    'FRUT',
    'GOOD',
    'MAIZ',
    'WOOD',
    'CORE',
    'WATR',
    'DIAM',
    'FOOD',
  ],
  toyland: [
    'PASS',
    'SUGR',
    'MAIL',
    'TOYS',
    'BATT',
    'SWET',
    'TOFF',
    'COLA',
    'CTCD',
    'BUBL',
    'PLST',
    'FZDR',
  ],
}

/** `INVALID_CARGO`. */
export const INVALID_CARGO = 0xff

/**
 * The slot of a cargo in the climate, or `INVALID_CARGO` when the climate doesn't have it. A mixed
 * cargo type is the first of its labels the climate has (`GetActiveCargoLabel`).
 */
export function cargoSlot(climate: Climate, cargo: CargoRef): number {
  const slots = CLIMATE_CARGO[climate]
  for (const label of typeof cargo === 'string' ? [cargo] : cargo) {
    const slot = slots.indexOf(label)
    if (slot >= 0) return slot
  }
  return INVALID_CARGO
}
