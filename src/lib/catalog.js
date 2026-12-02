export const PRODUCT_CATEGORIES = ['camisetas', 'shorts', 'camperas']

export const PRODUCT_CATEGORY_LABELS = {
  camisetas: 'Camisetas',
  shorts: 'Shorts',
  camperas: 'Camperas',
}

export const VARIANT_VERSIONS = ['fan', 'jugador', 'retro']

export const VARIANT_VERSION_LABELS = {
  fan: 'Fan',
  jugador: 'Jugador',
  retro: 'Retro',
}

export const VARIANT_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL']

export const LEAGUES = [
  'Brasileirao',
  'Bundesliga',
  'La Liga',
  'Liga Argentina',
  'Liga profesional',
  'Ligue 1',
  'Premier League',
  'Selecciones',
  'Serie A',
]

const CATEGORY_ALIASES = {
  camiseta: 'camisetas',
  camisetas: 'camisetas',
  short: 'shorts',
  shorts: 'shorts',
  campera: 'camperas',
  camperas: 'camperas',
}

export function normalizeText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

export function normalizeCategory(value) {
  const key = normalizeText(value).toLowerCase()
  return CATEGORY_ALIASES[key] ?? key
}

export function normalizeLeague(value) {
  const text = normalizeText(value)
  const key = text.toLowerCase()
  if (key === 'ligue one' || key === 'ligue 1') return 'Ligue 1'
  return text
}

export function categoryOptions(current) {
  const categories = [...PRODUCT_CATEGORIES]
  const value = normalizeCategory(current)
  if (value && !categories.includes(value)) categories.unshift(value)
  return categories
}

export function sizeOptions(current) {
  const sizes = [...VARIANT_SIZES]
  const value = normalizeText(current)
  if (value && !sizes.includes(value)) sizes.unshift(value)
  return sizes
}
