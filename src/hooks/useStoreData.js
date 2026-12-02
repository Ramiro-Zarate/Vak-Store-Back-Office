import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchOrders, fetchVariants, fetchCosts } from '../lib/api'
import { toNumber } from '../lib/format'

const SYNC_INTERVAL_MS = 30000

export function useStoreData() {
  const [orders, setOrders] = useState([])
  const [variants, setVariants] = useState([])
  const [costs, setCosts] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [lastSyncedAt, setLastSyncedAt] = useState(null)
  const [reloadKey, setReloadKey] = useState(0)

  const hasDataRef = useRef(false)
  const loadRef = useRef(null)

  useEffect(() => {
    let cancelled = false

    async function load() {
      try {
        const [ordersData, variantsData, costsData] = await Promise.all([
          fetchOrders(),
          fetchVariants(),
          fetchCosts(),
        ])
        if (cancelled) return
        setOrders(ordersData)
        setVariants(variantsData)
        setCosts(costsData)
        setError('')
        setLastSyncedAt(new Date())
        hasDataRef.current = true
      } catch (err) {
        if (cancelled) return
        if (!hasDataRef.current) {
          setError(err.message ?? 'No se pudieron cargar los datos.')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    loadRef.current = load
    load()

    return () => {
      cancelled = true
      loadRef.current = null
    }
  }, [reloadKey])

  useEffect(() => {
    const bump = () => setReloadKey((key) => key + 1)
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') bump()
    }
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') bump()
    }, SYNC_INTERVAL_MS)

    window.addEventListener('focus', bump)
    document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      window.clearInterval(interval)
      window.removeEventListener('focus', bump)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [])

  const refresh = useCallback(async () => {
    setRefreshing(true)
    try {
      await loadRef.current?.()
    } finally {
      setRefreshing(false)
    }
  }, [])

  const variantsById = useMemo(() => {
    const map = {}
    for (const variant of variants) {
      map[variant.id] = variant
    }
    return map
  }, [variants])

  const costsByProduct = useMemo(() => {
    const map = {}
    for (const cost of costs) {
      map[cost.product_id] = toNumber(cost.cost)
    }
    return map
  }, [costs])

  return {
    orders,
    variants,
    costs,
    variantsById,
    costsByProduct,
    loading,
    refreshing,
    error,
    lastSyncedAt,
    refresh,
  }
}
