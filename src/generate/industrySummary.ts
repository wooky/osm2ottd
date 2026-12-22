/**
 * The result panel's industry lines (docs/industries/spec.md, "User interface"): the number of
 * industries with the most common types, and the sites left out by reason.
 */
import type { SiteDrop } from '../scenario/industries'

/** Types listed by name before "…". */
export const LISTED_INDUSTRY_TYPES = 4

const n = (x: number) => x.toLocaleString('en-US')

/** A type's name for people, from `IndustryType.name`: `coal_mine` → coal mine. */
export function industryLabel(name: string, count: number): string {
  const base = name.replace(/_tropic_arctic$|_2$/, '').replaceAll('_', ' ')
  if (count === 1 || /(works|wells)$/.test(base)) return base
  if (/[^aeiou]y$/.test(base)) return `${base.slice(0, -1)}ies`
  return `${base}s`
}

/** "18 industries: 12 farms, 4 coal mines, 2 power stations", most common first. */
export function industriesLine(industries: Readonly<Record<string, number>>): string {
  const types = Object.entries(industries)
    .filter(([, c]) => c > 0)
    .sort(([a, ca], [b, cb]) => cb - ca || (a < b ? -1 : 1))
  const total = types.reduce((sum, [, c]) => sum + c, 0)
  const head = `${n(total)} ${total === 1 ? 'industry' : 'industries'}`
  if (!total) return head
  const listed = types
    .slice(0, LISTED_INDUSTRY_TYPES)
    .map(([name, c]) => `${n(c)} ${industryLabel(name, c)}`)
  if (types.length > LISTED_INDUSTRY_TYPES) listed.push('…')
  return `${head}: ${listed.join(', ')}`
}

const REASONS: [Exclude<SiteDrop, 'noTown'>, string][] = [
  ['climate', 'with no industry in this climate'],
  ['notAllowed', "where the climate doesn't allow them"],
  ['tooClose', 'too close to another of the same type'],
  ['noRoom', 'with no room'],
]

/**
 * "17 sites left out: 11 with no industry in this climate, 4 where the climate doesn't allow
 * them, 2 with no room", or null when none were. Sites left out for want of a town aren't
 * listed: the panel says so on its own.
 */
export function droppedLine(dropped: Readonly<Record<SiteDrop, number>>): string | null {
  const parts = REASONS.filter(([key]) => dropped[key] > 0)
  const total = parts.reduce((sum, [key]) => sum + dropped[key], 0)
  if (!total) return null
  const site = total === 1 ? 'site' : 'sites'
  return `${n(total)} ${site} left out: ${parts.map(([key, text]) => `${n(dropped[key])} ${text}`).join(', ')}`
}
