/**
 * Features the user can bring over from OSM on top of the terrain (see docs/frontend/spec.md).
 *
 * This list drives both the store's defaults and the Scenario settings menu, so adding, removing or
 * disabling a feature is a change here only. Railways are deliberately absent: OpenTTD track must
 * belong to a company.
 */

export interface FeatureOptionDef {
  id: string
  label: string
  default: boolean
}

export interface FeatureDef {
  id: string
  label: string
  /** Short hint shown under the label. */
  description: string
  defaultEnabled: boolean
  /**
   * Whether the converter can produce this feature. Unsupported features are listed as
   * "coming soon" and can't be enabled.
   */
  supported: boolean
  /** Level-of-detail sub-options. */
  options: readonly FeatureOptionDef[]
  /** Another feature this one needs, and the hint shown while that one is off. */
  needs?: { id: string; hint: string }
}

export const FEATURES = [
  {
    id: 'towns',
    label: 'Cities and towns',
    description: 'Real towns, sized from their buildings',
    defaultEnabled: true,
    supported: true,
    options: [
      { id: 'includeVillages', label: 'Include villages', default: false },
      { id: 'englishNames', label: 'English names', default: false },
    ],
  },
  {
    id: 'roads',
    label: 'Major roads',
    description: 'Motorways, trunk and primary roads',
    defaultEnabled: true,
    supported: true,
    options: [{ id: 'includeSecondary', label: 'Include secondary roads', default: false }],
  },
  {
    id: 'water',
    label: 'Water',
    description: 'Lakes and rivers (the sea is always there)',
    defaultEnabled: true,
    supported: true,
    options: [],
  },
  {
    id: 'forests',
    label: 'Forests',
    description: 'Woods and forests as trees',
    defaultEnabled: false,
    supported: true,
    options: [],
  },
  {
    id: 'industries',
    label: 'Industries',
    description:
      'Real mines, power stations, factories, farms and other industries that the climate has. Others are left out.',
    defaultEnabled: false,
    supported: true,
    options: [],
    needs: { id: 'towns', hint: 'Industries need towns: OpenTTD gives every industry one.' },
  },
] as const satisfies readonly FeatureDef[]

export type FeatureId = (typeof FEATURES)[number]['id']

export interface FeatureSetting {
  enabled: boolean
  options: Record<string, boolean>
}

export type FeatureSettings = Record<FeatureId, FeatureSetting>

export function featureDef(id: FeatureId): FeatureDef {
  return FEATURES.find((f) => f.id === id)!
}

export function defaultFeatures(): FeatureSettings {
  return Object.fromEntries(
    FEATURES.map((f: FeatureDef) => [
      f.id,
      {
        enabled: f.supported && f.defaultEnabled,
        options: Object.fromEntries(f.options.map((o) => [o.id, o.default])),
      },
    ]),
  ) as FeatureSettings
}
