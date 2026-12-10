import { supabase } from '../supabaseClient'
import { normalizeCategory, normalizeLeague, normalizeText } from './catalog'
import { normalizeOrderStatus } from './orders'

const ORDERS_SELECT = `
  *,
  order_items (*)
`

const PAGE_SIZE = 1000
const MAX_PAGES = 100

async function fetchAll(buildQuery) {
  const rows = []

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const from = page * PAGE_SIZE
    const { data, error } = await buildQuery().range(from, from + PAGE_SIZE - 1)
    if (error) throw error

    const pageRows = data ?? []
    rows.push(...pageRows)

    if (pageRows.length < PAGE_SIZE) return rows
  }

  throw new Error('Hay demasiados registros para cargar de una vez. Avisá al administrador.')
}

function withRpcHint(error) {
  const message = error?.message ?? ''
  if (
    error?.code === 'PGRST202' ||
    /could not find the function|function .* does not exist/i.test(message)
  ) {
    return new Error(
      'Faltan las funciones de stock en Supabase. Corré supabase/stock_functions.sql y volvé a intentar.',
    )
  }
  return error
}

function withVariantHint(error) {
  if (error?.code === '23505') {
    return new Error('Ya existe una variante con esa versión, talle, club y liga.')
  }
  return error
}

export async function fetchOrders() {
  const data = await fetchAll(() =>
    supabase
      .from('orders')
      .select(ORDERS_SELECT)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false }),
  )

  return data.map((order) => ({
    ...order,
    status: normalizeOrderStatus(order.status),
  }))
}

export async function updateOrder(id, fields) {
  const { data, error } = await supabase
    .from('orders')
    .update({ ...fields, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single()

  if (error) throw error
  return data
}

export async function fetchProducts() {
  return fetchAll(() =>
    supabase
      .from('products')
      .select('*, product_variants (*)')
      .order('name', { ascending: true })
      .order('id', { ascending: true }),
  )
}

export async function fetchVariants() {
  return fetchAll(() =>
    supabase
      .from('product_variants')
      .select('*, products (name, category, images, is_active)')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false }),
  )
}

export async function setVariantStock(variantId, stockQuantity, expectedStock) {
  const { data, error } = await supabase.rpc('back_office_set_variant_stock', {
    p_variant_id: variantId,
    p_stock: Math.max(0, Math.round(Number(stockQuantity) || 0)),
    p_expected_stock:
      expectedStock === null || expectedStock === undefined
        ? null
        : Math.round(Number(expectedStock) || 0),
  })

  if (error) throw withRpcHint(error)
  return data?.[0] ?? null
}

export async function updateProductActive(productId, isActive) {
  const { data, error } = await supabase
    .from('products')
    .update({ is_active: isActive, updated_at: new Date().toISOString() })
    .eq('id', productId)
    .select()
    .single()

  if (error) throw error
  return data
}

export async function createProduct({ name, category, description, is_active, is_featured }) {
  const { data, error } = await supabase
    .from('products')
    .insert({
      name: normalizeText(name),
      category: normalizeCategory(category),
      description: normalizeText(description),
      is_active: Boolean(is_active),
      is_featured: Boolean(is_featured),
    })
    .select()
    .single()

  if (error) throw error
  return data
}

export async function updateProduct(productId, fields) {
  const payload = { updated_at: new Date().toISOString() }

  if (fields.name !== undefined) payload.name = normalizeText(fields.name)
  if (fields.category !== undefined) payload.category = normalizeCategory(fields.category)
  if (fields.description !== undefined) payload.description = normalizeText(fields.description)
  if (fields.is_featured !== undefined) payload.is_featured = Boolean(fields.is_featured)

  const { data, error } = await supabase
    .from('products')
    .update(payload)
    .eq('id', productId)
    .select()
    .single()

  if (error) throw error
  return data
}

export async function createVariant({
  product_id,
  version,
  size,
  club,
  league,
  price,
  stock_quantity,
}) {
  const { data, error } = await supabase
    .from('product_variants')
    .insert({
      product_id,
      version: normalizeText(version),
      size: normalizeText(size),
      club: normalizeText(club),
      league: normalizeLeague(league),
      price: Number(price) || 0,
      stock_quantity: Math.max(0, Math.round(Number(stock_quantity) || 0)),
    })
    .select()
    .single()

  if (error) throw withVariantHint(error)
  return data
}

export async function updateVariant(variantId, fields) {
  const payload = { updated_at: new Date().toISOString() }

  if (fields.version !== undefined) payload.version = normalizeText(fields.version)
  if (fields.size !== undefined) payload.size = normalizeText(fields.size)
  if (fields.club !== undefined) payload.club = normalizeText(fields.club)
  if (fields.league !== undefined) payload.league = normalizeLeague(fields.league)
  if (fields.price !== undefined) payload.price = Number(fields.price) || 0

  const { data, error } = await supabase
    .from('product_variants')
    .update(payload)
    .eq('id', variantId)
    .select()
    .single()

  if (error) throw withVariantHint(error)
  return data
}

export async function moveVariant(variantId, productId) {
  const { data, error } = await supabase
    .from('product_variants')
    .update({ product_id: productId, updated_at: new Date().toISOString() })
    .eq('id', variantId)
    .select()
    .single()

  if (error) throw withVariantHint(error)
  return data
}

export async function fetchStockMovements({ variantId, limit = 100 } = {}) {
  let query = supabase
    .from('stock_movements')
    .select('*, product_variants (version, size, club, league, products (name))')
    .order('created_at', { ascending: false })
    .limit(limit)

  if (variantId) query = query.eq('variant_id', variantId)

  const { data, error } = await query

  if (error) {
    if (error.code === 'PGRST205') {
      throw new Error('Falta correr supabase/stock_audit.sql en Supabase.')
    }
    throw error
  }

  return data ?? []
}

export async function fetchPriceMovements({ variantId, limit = 100 } = {}) {
  let query = supabase
    .from('price_movements')
    .select('*, product_variants (version, size, club, league, products (name))')
    .order('created_at', { ascending: false })
    .limit(limit)

  if (variantId) query = query.eq('variant_id', variantId)

  const { data, error } = await query

  if (error) {
    if (error.code === 'PGRST205') {
      throw new Error('Falta correr supabase/price_audit.sql en Supabase.')
    }
    throw error
  }

  return data ?? []
}

export async function fetchCosts() {
  return fetchAll(() => supabase.from('product_costs').select('*'))
}

export async function upsertCost(productId, cost) {
  const { data, error } = await supabase
    .from('product_costs')
    .upsert({ product_id: productId, cost, updated_at: new Date().toISOString() })
    .select()
    .single()

  if (error) throw error
  return data
}

export async function fetchExpenses() {
  return fetchAll(() =>
    supabase
      .from('expenses')
      .select('*')
      .order('spent_at', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false }),
  )
}

export async function createExpense(fields) {
  const { data, error } = await supabase
    .from('expenses')
    .insert({ ...fields, updated_at: new Date().toISOString() })
    .select()
    .single()

  if (error) throw error
  return data
}

export async function updateExpense(id, fields) {
  const { data, error } = await supabase
    .from('expenses')
    .update({ ...fields, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single()

  if (error) throw error
  return data
}

export async function deleteExpense(id) {
  const { error } = await supabase.from('expenses').delete().eq('id', id)
  if (error) throw error
}

export async function fetchShippingMethods() {
  const { data, error } = await supabase
    .from('shipping_methods')
    .select('*')
    .eq('is_active', true)
    .order('name', { ascending: true })

  if (error) throw error
  return data ?? []
}

export async function cancelManualOrder(orderId) {
  const { error } = await supabase.rpc('back_office_cancel_manual_sale', {
    p_order_id: orderId,
  })

  if (error) throw withRpcHint(error)
}

export async function createManualOrder({ order, items }) {
  const payload = items.map((item) => ({
    product_variant_id: item.product_variant_id,
    quantity: Math.max(1, Math.round(Number(item.quantity) || 0)),
    unit_price: Number(item.unit_price) || 0,
  }))

  const { data, error } = await supabase.rpc('back_office_create_manual_sale', {
    p_order: order,
    p_items: payload,
  })

  if (error) throw withRpcHint(error)
  return data
}
