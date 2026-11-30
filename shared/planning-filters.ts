import type { FateCard } from './schema'
import { assessFateRisk, type FateRiskSettings } from './fate-risk'

export type PlanningFilters = { risks?: FateRiskSettings; avoidModifiers?: string[]; excludedCardIds?: string[] }

export function mergeOutputTier(inputTier: number | null): 2 | 3 | null {
  if (inputTier === 1) return 2
  if (inputTier === 2) return 3
  return null
}

export function assessPlanningCard(card: FateCard, filters: PlanningFilters) {
  const risk = assessFateRisk(card, filters.risks ?? {})
  const reasons = [...risk.reasons]
  if (filters.excludedCardIds?.includes(card.id)) reasons.push('Excluded from planning.')
  for (const phrase of filters.avoidModifiers ?? []) {
    if (card.modifiers.some(line => line.normalize().toLowerCase().includes(phrase.normalize().toLowerCase()))) reasons.push(`Modifier matches “${phrase}”.`)
  }
  const warnings = [...risk.warnings]
  if (filters.avoidModifiers?.length && !card.modifiers.some(line => line.trim())) warnings.push('A Fate has no recorded modifiers. Its modifier safety is unverified.')
  return { excluded: reasons.length > 0, reasons, warnings }
}

export function planningExclusions(cards: FateCard[], filters: PlanningFilters) {
  const excluded = new Map<string, string[]>()
  for (const card of cards) {
    const { reasons } = assessPlanningCard(card, filters)
    if (reasons.length) excluded.set(card.id, reasons)
  }
  return excluded
}

export function assessPlanningMerge(card: FateCard, filters: PlanningFilters) {
  const outputTier = mergeOutputTier(card.tier)
  return { ...assessFateRisk(card, filters.risks ?? {}, outputTier ?? card.tier), outputTier }
}
