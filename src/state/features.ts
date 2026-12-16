/**
 * Features the user can bring over from OSM on top of the terrain (see docs/frontend/spec.md).
 * Industries are left out until the spec's open question about them is settled.
 * Phase 7 adds labels and the rest of the per-feature data used by the Features dropdown.
 */
export type FeatureId = 'towns' | 'roads' | 'water' | 'forests'

export interface FeatureSetting {
  enabled: boolean
  /** Level-of-detail sub-options, e.g. whether towns include villages. */
  options: Record<string, boolean>
}

export type FeatureSettings = Record<FeatureId, FeatureSetting>

export function defaultFeatures(): FeatureSettings {
  return {
    towns: { enabled: true, options: { includeVillages: false } },
    roads: { enabled: true, options: { includeSecondary: false } },
    water: { enabled: true, options: {} },
    forests: { enabled: false, options: {} },
  }
}
