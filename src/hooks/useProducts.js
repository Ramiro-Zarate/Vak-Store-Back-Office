import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchProducts } from '../lib/api'

export function useProducts() {
  const [products, setProducts] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const hasDataRef = useRef(false)
  const loadRef = useRef(null)

  useEffect(() => {
    let cancelled = false

    async function load() {
      try {
        const data = await fetchProducts()
        if (cancelled) return
        setProducts(data)
        setError('')
        hasDataRef.current = true
      } catch (err) {
        if (cancelled) return
        if (!hasDataRef.current) {
          setError(err.message ?? 'No se pudieron cargar los productos.')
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
  }, [])

  const refresh = useCallback(async () => {
    await loadRef.current?.()
  }, [])

  return {
    products,
    loading,
    error,
    refresh,
  }
}
