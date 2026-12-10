import { useMemo, useState } from 'react'
import { useStoreData } from '../../hooks/useStoreData'
import { useNotice } from '../../hooks/useNotice'
import {
  fetchPriceMovements,
  fetchStockMovements,
  setVariantStock,
  updateProductActive,
  updateVariant,
} from '../../lib/api'
import { formatDate, formatMoney, formatTime, toNumber } from '../../lib/format'
import { variantLabel } from '../../lib/variant'
import Card from '../../components/common/Card/Card'
import Table from '../../components/common/Table/Table'
import Badge from '../../components/common/Badge/Badge'
import Modal from '../../components/common/Modal/Modal'
import Notice from '../../components/common/Notice/Notice'
import PageHeader from '../../components/common/PageHeader/PageHeader'
import Spinner from '../../components/common/Spinner/Spinner'
import styles from './Stock.module.css'

const REASON_LABELS = {
  manual: 'Ajuste manual',
  sale: 'Venta manual',
  cancel: 'Cancelación',
  create: 'Alta de variante',
  web: 'Venta web',
  unknown: 'Sin dato',
}

const PRICE_REASON_LABELS = {
  manual: 'Cambio manual',
  create: 'Precio inicial',
  web: 'Cambio web',
  unknown: 'Sin dato',
}

const FILTERS = [
  { value: 'all', label: 'Todas' },
  { value: 'out', label: 'Sin stock' },
  { value: 'low', label: 'Bajo stock' },
  { value: 'noCost', label: 'Sin costo' },
]

export default function Stock() {
  const { variants, costsByProduct, loading, refreshing, error, lastSyncedAt, refresh } =
    useStoreData()
  const { notice, notifySuccess, notifyError, clear } = useNotice()
  const [search, setSearch] = useState('')
  const [stockFilter, setStockFilter] = useState('all')
  const [edits, setEdits] = useState({})
  const [priceEdits, setPriceEdits] = useState({})
  const [savingId, setSavingId] = useState(null)

  const [bulkOpen, setBulkOpen] = useState(false)
  const [bulkText, setBulkText] = useState('')
  const [bulkResults, setBulkResults] = useState([])

  const [historyTarget, setHistoryTarget] = useState(null)
  const [historyTab, setHistoryTab] = useState('stock')
  const [movements, setMovements] = useState([])
  const [priceMovements, setPriceMovements] = useState([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState('')

  const [toggleTarget, setToggleTarget] = useState(null)
  const [toggling, setToggling] = useState(false)

  const rows = useMemo(
    () =>
      (variants ?? []).map((variant) => ({
        variant,
        label: variantLabel(variant),
        hasCost: toNumber(costsByProduct[variant.product_id]) > 0,
      })),
    [variants, costsByProduct],
  )

  const counts = useMemo(
    () => ({
      all: rows.length,
      out: rows.filter((row) => toNumber(row.variant.stock_quantity) === 0).length,
      low: rows.filter((row) => {
        const stock = toNumber(row.variant.stock_quantity)
        return stock > 0 && stock < 5
      }).length,
      noCost: rows.filter((row) => !row.hasCost).length,
    }),
    [rows],
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter((row) => {
      if (q && !row.label.toLowerCase().includes(q)) return false
      const stock = toNumber(row.variant.stock_quantity)
      if (stockFilter === 'out' && stock !== 0) return false
      if (stockFilter === 'low' && !(stock > 0 && stock < 5)) return false
      if (stockFilter === 'noCost' && row.hasCost) return false
      return true
    })
  }, [rows, search, stockFilter])

  function setEdit(id, value) {
    setEdits((prev) => ({ ...prev, [id]: value }))
  }

  function setPriceEdit(id, value) {
    setPriceEdits((prev) => ({ ...prev, [id]: value }))
  }

  async function handleSave(variant) {
    const currentStock = toNumber(variant.stock_quantity)
    const currentPrice = toNumber(variant.price)
    const stockDraft = edits[variant.id]
    const priceDraft = priceEdits[variant.id]
    const qty = Math.max(0, Math.round(toNumber(stockDraft)))
    const nextPrice = toNumber(priceDraft)
    const stockChanged = stockDraft !== undefined && qty !== Math.round(currentStock)
    const priceChanged = priceDraft !== undefined && nextPrice !== currentPrice

    if (!stockChanged && !priceChanged) return

    clear()

    if (priceChanged && !(nextPrice > 0)) {
      notifyError('El precio debe ser mayor a 0.')
      return
    }

    setSavingId(variant.id)
    try {
      if (stockChanged) {
        const result = await setVariantStock(variant.id, qty, Math.round(currentStock))
        setEdits((prev) => ({ ...prev, [variant.id]: undefined }))
        if (result?.conflict) {
          await refresh()
          notifyError(
            `La web actualizó el stock a ${result.current_stock}. Revisá la cantidad y volvé a guardar.${
              priceChanged ? ' No se guardó el precio.' : ''
            }`,
          )
          return
        }
      }

      if (priceChanged) {
        await updateVariant(variant.id, { price: nextPrice })
        setPriceEdits((prev) => ({ ...prev, [variant.id]: undefined }))
      }

      await refresh()

      const changes = []
      if (stockChanged) changes.push(`stock a ${qty}`)
      if (priceChanged) changes.push(`precio a ${formatMoney(nextPrice)}`)
      const cost = toNumber(costsByProduct[variant.product_id])
      const belowCost = priceChanged && cost > 0 && nextPrice < cost
      notifySuccess(
        `"${variantLabel(variant)}": ${changes.join(' y ')}.${belowCost ? ` Ojo: quedó por debajo del costo (${formatMoney(cost)}).` : ''}`,
      )
    } catch (err) {
      notifyError(err.message ?? 'Error al guardar.')
    } finally {
      setSavingId(null)
    }
  }

  async function handleBulkLoad() {
    clear()
    const lines = bulkText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)

    const results = []
    let updated = 0

    for (const line of lines) {
      const [labelRaw, qtyRaw] = line.split(/[;,]/, 2).map((s) => s.trim())
      if (!labelRaw || !qtyRaw) {
        results.push({ ok: false, line, msg: 'formato inválido (falta cantidad)' })
        continue
      }
      const qty = Math.max(0, Math.round(toNumber(qtyRaw)))
      const tokens = labelRaw.toLowerCase().split(/\s+/).filter(Boolean)

      const matches = (variants ?? []).filter((variant) => {
        const label = variantLabel(variant).toLowerCase()
        return tokens.every((token) => label.includes(token))
      })

      if (matches.length === 0) {
        results.push({ ok: false, line, msg: 'sin coincidencias' })
      } else if (matches.length > 1) {
        results.push({ ok: false, line, msg: `${matches.length} coincidencias ambiguas` })
      } else {
        try {
          const variant = matches[0]
          const result = await setVariantStock(
            variant.id,
            qty,
            Math.round(toNumber(variant.stock_quantity)),
          )
          if (result?.conflict) {
            results.push({
              ok: false,
              line,
              msg: `la web cambió el stock a ${result.current_stock}`,
            })
          } else {
            updated += 1
            results.push({ ok: true, line, msg: `ok → ${qty}` })
          }
        } catch (err) {
          results.push({ ok: false, line, msg: err.message ?? 'error al guardar' })
        }
      }
    }

    await refresh()
    setBulkResults(results)
    const failed = results.filter((result) => !result.ok).length
    const summary = `${updated} actualizados de ${lines.length}. ${failed} con error.`
    if (failed === 0) notifySuccess(summary)
    else notifyError(summary)
  }

  async function loadHistory(tab, target) {
    const variantId = target && target !== 'all' ? target.id : undefined
    setHistoryLoading(true)
    setHistoryError('')
    try {
      if (tab === 'price') {
        setMovements([])
        setPriceMovements(await fetchPriceMovements({ variantId }))
      } else {
        setPriceMovements([])
        setMovements(await fetchStockMovements({ variantId }))
      }
    } catch (err) {
      setHistoryError(err.message ?? 'No se pudo cargar el historial.')
    } finally {
      setHistoryLoading(false)
    }
  }

  async function openHistory(variant) {
    const target = variant ?? 'all'
    setHistoryTarget(target)
    setHistoryTab('stock')
    setMovements([])
    setPriceMovements([])
    await loadHistory('stock', target)
  }

  async function changeHistoryTab(tab) {
    if (tab === historyTab) return
    setHistoryTab(tab)
    await loadHistory(tab, historyTarget)
  }

  async function handleToggleProduct() {
    if (!toggleTarget) return
    const nextActive = toggleTarget.products?.is_active === false
    setToggling(true)
    clear()
    try {
      await updateProductActive(toggleTarget.product_id, nextActive)
      setToggleTarget(null)
      await refresh()
      notifySuccess(nextActive ? 'Producto activado.' : 'Producto desactivado.')
    } catch (err) {
      notifyError(err.message ?? 'Error al actualizar el producto.')
    } finally {
      setToggling(false)
    }
  }

  const toggleProduct = toggleTarget?.products ?? null
  const toggleProductVariantCount = toggleTarget
    ? (variants ?? []).filter((variant) => variant.product_id === toggleTarget.product_id).length
    : 0

  const historyVariantLabel =
    historyTarget && historyTarget !== 'all' ? variantLabel(historyTarget) : ''
  const historyTitle =
    historyTab === 'price'
      ? historyVariantLabel
        ? `Precios · ${historyVariantLabel}`
        : 'Historial de precios'
      : historyVariantLabel
        ? `Historial · ${historyVariantLabel}`
        : 'Historial de stock'

  if (loading) return <Spinner />

  if (error) {
    return <div className="alert alert-error">{error}</div>
  }

  return (
    <div className={styles.page}>
      <PageHeader
        title="Stock"
        subtitle={lastSyncedAt ? `Sincronizado ${formatTime(lastSyncedAt)}` : 'Sincronizando…'}
        actions={
          <button type="button" className="btn btn-ghost" onClick={refresh} disabled={refreshing}>
            {refreshing ? 'Actualizando…' : 'Actualizar'}
          </button>
        }
      />

      <Card>
        <div className={styles.toolbar}>
          <input
            className="input"
            placeholder="Buscar producto, talle, club, liga…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button type="button" className="btn btn-ghost" onClick={() => openHistory(null)}>
            Historial
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setBulkOpen(!bulkOpen)}>
            {bulkOpen ? 'Cerrar carga masiva' : 'Carga masiva'}
          </button>
        </div>
        <div className={styles.filters}>
          {FILTERS.map((filter) => (
            <button
              key={filter.value}
              type="button"
              className={`${styles.filter} ${stockFilter === filter.value ? styles.filterActive : ''}`}
              onClick={() => setStockFilter(filter.value)}
            >
              {filter.label} <span className={styles.filterCount}>{counts[filter.value]}</span>
            </button>
          ))}
        </div>
        <p className={styles.count}>{filtered.length} variantes</p>
      </Card>

      {bulkOpen && (
        <Card title="Carga masiva de stock">
          <p className={styles.bulkHint}>
            Una línea por variante, formato <strong>descripción;cantidad</strong>. La descripción se
            busca en nombre + talle + club + liga (ej: <em>barcelona messi;25</em>). Las líneas que no
            matcheen se ignoran.
          </p>
          <textarea
            className="textarea"
            rows={6}
            placeholder={'barcelona messi;25\nriver plate;10\nnueva camiseta talle M;5'}
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
          />
          <div className={styles.toolbar}>
            <button type="button" className="btn btn-primary" onClick={handleBulkLoad} disabled={!bulkText.trim()}>
              Aplicar carga
            </button>
          </div>
          {bulkResults.length > 0 && (
            <ul className={styles.bulkResults}>
              {bulkResults.map((result, index) => (
                <li
                  key={`${result.line}-${index}`}
                  className={result.ok ? styles.bulkOk : styles.bulkError}
                >
                  <strong>{result.ok ? '✓' : '✕'}</strong> {result.line} — {result.msg}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <Notice notice={notice} />

      <Table columns={['Producto', 'Variante', 'Precio (ARS)', 'Stock actual', 'Nuevo stock', 'Costo cargado', '']}>
        {filtered.map(({ variant, hasCost }) => {
          const current = toNumber(variant.stock_quantity)
          const draft = edits[variant.id]
          const next = draft === undefined ? null : Math.max(0, Math.round(toNumber(draft)))
          const currentPrice = toNumber(variant.price)
          const priceDraft = priceEdits[variant.id]
          const nextPrice = priceDraft === undefined ? null : toNumber(priceDraft)
          const priceChanged = nextPrice !== null && nextPrice !== currentPrice
          const changed = (next !== null && next !== current) || priceChanged

          return (
            <tr key={variant.id}>
              <td>
                <div>{variant.products?.name ?? '—'}</div>
                {variant.products?.is_active === false && (
                  <div className={styles.productState}>
                    <Badge tone="amber">Inactivo</Badge>
                  </div>
                )}
              </td>
              <td className={styles.mono}>{variantLabel(variant)}</td>
              <td className={styles.priceCell}>
                <input
                  className="input"
                  type="number"
                  min="0"
                  step="any"
                  value={priceDraft === undefined ? '' : priceDraft}
                  placeholder={formatMoney(currentPrice)}
                  onChange={(e) => setPriceEdit(variant.id, e.target.value)}
                />
              </td>
              <td>
                <Badge tone={current === 0 ? 'red' : current < 5 ? 'amber' : 'green'}>
                  {current}
                </Badge>
              </td>
              <td className={styles.stockCell}>
                <input
                  className="input"
                  type="number"
                  min="0"
                  value={draft === undefined ? '' : draft}
                  placeholder={String(current)}
                  onChange={(e) => setEdit(variant.id, e.target.value)}
                />
              </td>
              <td>{hasCost ? formatMoney(costsByProduct[variant.product_id]) : <Badge tone="red">Sin costo</Badge>}</td>
              <td className={styles.actionCell}>
                <div className={styles.rowActions}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => openHistory(variant)}
                  >
                    Historial
                  </button>
                  {variant.products && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setToggleTarget(variant)}
                      title={
                        variant.products.is_active === false
                          ? 'Activar el producto completo'
                          : 'Desactivar el producto completo'
                      }
                    >
                      {variant.products.is_active === false ? 'Activar' : 'Desactivar'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!changed || savingId === variant.id}
                    onClick={() => handleSave(variant)}
                  >
                    {savingId === variant.id ? '…' : 'Guardar'}
                  </button>
                </div>
              </td>
            </tr>
          )
        })}
      </Table>

      <Modal
        title={historyTitle}
        open={historyTarget !== null}
        onClose={() => setHistoryTarget(null)}
        footer={
          <button type="button" className="btn btn-ghost" onClick={() => setHistoryTarget(null)}>
            Cerrar
          </button>
        }
      >
        <div className={styles.historyTabs}>
          <button
            type="button"
            className={`${styles.historyTab} ${historyTab === 'stock' ? styles.historyTabActive : ''}`}
            onClick={() => changeHistoryTab('stock')}
          >
            Stock
          </button>
          <button
            type="button"
            className={`${styles.historyTab} ${historyTab === 'price' ? styles.historyTabActive : ''}`}
            onClick={() => changeHistoryTab('price')}
          >
            Precios
          </button>
        </div>

        {historyLoading && <p className={styles.empty}>Cargando…</p>}
        {historyError && <div className="alert alert-error">{historyError}</div>}
        {!historyLoading && !historyError && historyTab === 'stock' && movements.length === 0 && (
          <p className={styles.empty}>Sin movimientos registrados.</p>
        )}
        {!historyLoading && !historyError && historyTab === 'stock' && movements.length > 0 && (
          <div className={styles.historyList}>
            {movements.map((movement) => {
              const variant = movement.product_variants
              return (
                <div key={movement.id} className={styles.historyRow}>
                  <div className={styles.historyMain}>
                    <strong>{REASON_LABELS[movement.reason] ?? movement.reason}</strong>
                    <div className={styles.sub}>
                      {historyTarget === 'all' && variant ? `${variantLabel(variant)} · ` : ''}
                      {movement.previous_stock ?? '—'} → {movement.new_stock}
                      {movement.order_id ? ` · Pedido ${movement.order_id.slice(0, 8)}` : ''}
                    </div>
                  </div>
                  <div className={styles.historyMeta}>
                    <span className={movement.delta >= 0 ? styles.deltaUp : styles.deltaDown}>
                      {movement.delta > 0 ? '+' : ''}
                      {movement.delta}
                    </span>
                    <div className={styles.sub}>
                      {movement.created_by_email ?? 'Tienda'} · {formatDate(movement.created_at)}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
        {!historyLoading && !historyError && historyTab === 'price' && priceMovements.length === 0 && (
          <p className={styles.empty}>Sin cambios de precio registrados.</p>
        )}
        {!historyLoading && !historyError && historyTab === 'price' && priceMovements.length > 0 && (
          <div className={styles.historyList}>
            {priceMovements.map((movement) => {
              const variant = movement.product_variants
              return (
                <div key={movement.id} className={styles.historyRow}>
                  <div className={styles.historyMain}>
                    <strong>{PRICE_REASON_LABELS[movement.reason] ?? movement.reason}</strong>
                    <div className={styles.sub}>
                      {historyTarget === 'all' && variant ? `${variantLabel(variant)} · ` : ''}
                      {movement.previous_price === null || movement.previous_price === undefined
                        ? '—'
                        : formatMoney(movement.previous_price)}{' '}
                      → {formatMoney(movement.new_price)}
                    </div>
                  </div>
                  <div className={styles.historyMeta}>
                    <span className={movement.delta >= 0 ? styles.deltaUp : styles.deltaDown}>
                      {movement.delta > 0 ? '+' : ''}
                      {formatMoney(movement.delta)}
                    </span>
                    <div className={styles.sub}>
                      {movement.created_by_email ?? 'Tienda'} · {formatDate(movement.created_at)}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </Modal>

      <Modal
        title={toggleProduct?.is_active === false ? 'Activar producto' : 'Desactivar producto'}
        open={Boolean(toggleTarget)}
        onClose={() => {
          if (!toggling) setToggleTarget(null)
        }}
        footer={
          <>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setToggleTarget(null)}
              disabled={toggling}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleToggleProduct}
              disabled={toggling}
            >
              {toggling
                ? 'Guardando…'
                : toggleProduct?.is_active === false
                  ? 'Activar producto'
                  : 'Desactivar producto'}
            </button>
          </>
        }
      >
        {toggleProduct && (
          <div className={styles.confirm}>
            <p>
              Vas a {toggleProduct.is_active === false ? 'activar' : 'desactivar'}{' '}
              <strong>{toggleProduct.name}</strong>.
            </p>
            <p className={styles.sub}>
              {toggleProductVariantCount} variante(s) del producto.{' '}
              {toggleProduct.is_active === false
                ? 'Vuelve a mostrarse en la web y en Ventas.'
                : 'Dejan de mostrarse en la web y en Ventas. El stock se conserva.'}
            </p>
          </div>
        )}
      </Modal>
    </div>
  )
}
