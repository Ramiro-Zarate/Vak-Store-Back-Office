import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchExpenses } from '../lib/api'

export function useExpenses() {
  const [expenses, setExpenses] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const hasDataRef = useRef(false)
  const loadRef = useRef(null)

  useEffect(() => {
    let cancelled = false

    async function load() {
      try {
        const data = await fetchExpenses()
        if (cancelled) return
        setExpenses(data)
        setError('')
        hasDataRef.current = true
      } catch (err) {
        if (cancelled) return
        if (!hasDataRef.current) {
          setError(err.message ?? 'No se pudieron cargar los gastos.')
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
    expenses,
    loading,
    error,
    refresh,
  }
}
