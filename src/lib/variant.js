import { normalizeText } from './catalog'

export function variantCombo(variant) {
  return [variant.version, variant.size, variant.club, variant.league]
    .map((value) => normalizeText(value).toLowerCase())
    .join('|')
}

export function variantLabel(variant) {
  const parts = [
    variant.products?.name,
    variant.version,
    variant.size,
    variant.club,
    variant.league,
  ].filter(Boolean)
  return parts.join(' ')
}

export function variantShortLabel(variant) {
  const parts = [variant.version, variant.size, variant.club, variant.league].filter(Boolean)
  return parts.join(' · ') || '—'
}
