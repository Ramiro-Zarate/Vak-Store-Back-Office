import { useMemo, useState } from 'react'
import { createVariant, moveVariant, updateVariant } from '../../lib/api'
import { formatMoney, toNumber } from '../../lib/format'
import {
  LEAGUES,
  VARIANT_SIZES,
  VARIANT_VERSIONS,
  VARIANT_VERSION_LABELS,
  normalizeLeague,
  normalizeText,
} from '../../lib/catalog'
import { variantCombo, variantShortLabel } from '../../lib/variant'
import Badge from '../../components/common/Badge/Badge'
import styles from './VariantsPanel.module.css'

const emptyVariant = {
  version: VARIANT_VERSIONS[1],
  size: '',
  club: '',
  league: '',
  price: '',
  stock_quantity: 0,
}

export default function VariantsPanel({ product, products, onChanged, onClose }) {
  const [mode, setMode] = useState('list')
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(emptyVariant)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')

  const [movingId, setMovingId] = useState(null)
  const [moveTargetId, setMoveTargetId] = useState('')
  const [moveError, setMoveError] = useState('')
  const [moving, setMoving] = useState(false)

  const variants = product?.product_variants ?? []

  const moveTargets = useMemo(
    () => (products ?? []).filter((item) => item.id !== product?.id),
    [products, product?.id],
  )

  const selectedTarget = useMemo(
    () => moveTargets.find((item) => item.id === moveTargetId) ?? null,
    [moveTargets, moveTargetId],
  )

  function startCreate() {
    setMode('create')
    setEditing(null)
    setForm(emptyVariant)
    setError('')
    setFeedback('')
  }

  function startEdit(variant) {
    setMode('edit')
    setEditing(variant)
    setForm({
      version: variant.version ?? '',
      size: variant.size ?? '',
      club: variant.club ?? '',
      league: variant.league ?? '',
      price: variant.price ?? '',
      stock_quantity: variant.stock_quantity ?? 0,
    })
    setError('')
    setFeedback('')
    setMovingId(null)
    setMoveError('')
  }

  function backToList() {
    setMode('list')
    setEditing(null)
    setError('')
  }

  function startMove(variant) {
    setMovingId(variant.id)
    setMoveTargetId('')
    setMoveError('')
    setFeedback('')
  }

  function cancelMove() {
    setMovingId(null)
    setMoveTargetId('')
    setMoveError('')
  }

  async function handleSave(e) {
    e.preventDefault()
    const version = normalizeText(form.version)
    const size = normalizeText(form.size)
    const club = normalizeText(form.club)
    const league = normalizeLeague(form.league)
    const price = toNumber(form.price)

    if (!VARIANT_VERSIONS.includes(version)) {
      setError('Elegí una versión válida.')
      return
    }
    if (!size) {
      setError('El talle es obligatorio.')
      return
    }
    if (!(price > 0)) {
      setError('El precio debe ser mayor a 0.')
      return
    }

    const combo = variantCombo({ version, size, club, league })
    const duplicate = variants.some(
      (variant) =>
        (!editing || variant.id !== editing.id) && variantCombo(variant) === combo,
    )
    if (duplicate) {
      setError('Ya existe una variante con esa versión, talle, club y liga.')
      return
    }

    setSaving(true)
    setError('')
    try {
      if (editing) {
        await updateVariant(editing.id, { version, size, club, league, price })
      } else {
        await createVariant({
          product_id: product.id,
          version,
          size,
          club,
          league,
          price,
          stock_quantity: Math.max(0, Math.round(toNumber(form.stock_quantity))),
        })
      }
      const message = editing
        ? `Variante "${version} · ${size}" actualizada.`
        : `Variante "${version} · ${size}" creada.`
      setMode('list')
      setEditing(null)
      setFeedback(message)
      await onChanged(message)
    } catch (err) {
      setError(err.message ?? 'Error al guardar la variante.')
    } finally {
      setSaving(false)
    }
  }

  async function handleMove(variant) {
    const target = selectedTarget
    if (!target) {
      setMoveError('Elegí el producto destino.')
      return
    }
    const duplicate = (target.product_variants ?? []).some(
      (item) => variantCombo(item) === variantCombo(variant),
    )
    if (duplicate) {
      setMoveError(`"${target.name}" ya tiene esa versión, talle, club y liga.`)
      return
    }

    setMoving(true)
    setMoveError('')
    try {
      await moveVariant(variant.id, target.id)
      cancelMove()
      const message = `Variante "${variantShortLabel(variant)}" movida a "${target.name}".`
      setFeedback(message)
      await onChanged(message)
    } catch (err) {
      setMoveError(err.message ?? 'No se pudo mover la variante.')
    } finally {
      setMoving(false)
    }
  }

  return (
    <div className={styles.panel}>
      <div className={styles.header}>
        <div className={styles.headerInfo}>
          <strong className={styles.title}>{product?.name ?? 'Producto'}</strong>
          <span className={styles.sub}>
            {variants.length} {variants.length === 1 ? 'variante' : 'variantes'} · asignadas a este
            producto
          </span>
        </div>
        <div className={styles.headerActions}>
          {mode === 'list' && (
            <button type="button" className="btn btn-primary btn-sm" onClick={startCreate}>
              ＋ Nueva variante
            </button>
          )}
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </div>

      {feedback && <p className={styles.success}>{feedback}</p>}

      {mode === 'list' ? (
        <div className={styles.variantList}>
          {variants.length === 0 && (
            <p className={styles.empty}>Todavía no hay variantes. Creá la primera.</p>
          )}
          {variants.map((variant) => {
            const stock = toNumber(variant.stock_quantity)
            const isMoving = movingId === variant.id
            return (
              <div key={variant.id} className={styles.variantItem}>
                <div className={styles.variantRow}>
                  <div className={styles.variantMain}>
                    <strong>
                      {VARIANT_VERSION_LABELS[variant.version] ?? variant.version} · {variant.size}
                    </strong>
                    <div className={styles.sub}>
                      {[variant.club, variant.league].filter(Boolean).join(' · ') || 'Sin club/liga'}
                    </div>
                  </div>
                  <div className={styles.variantMeta}>
                    <span>{formatMoney(variant.price)}</span>
                    <Badge tone={stock === 0 ? 'red' : stock < 5 ? 'amber' : 'green'}>{stock}</Badge>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => startEdit(variant)}
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => (isMoving ? cancelMove() : startMove(variant))}
                    >
                      {isMoving ? 'Cancelar' : 'Mover'}
                    </button>
                  </div>
                </div>

                {isMoving && (
                  <div className={styles.moveBox}>
                    <div className={styles.moveField}>
                      <label className="field-label" htmlFor={`moveTarget-${variant.id}`}>
                        Producto destino
                      </label>
                      <select
                        id={`moveTarget-${variant.id}`}
                        className="select"
                        value={moveTargetId}
                        onChange={(e) => {
                          setMoveTargetId(e.target.value)
                          setMoveError('')
                        }}
                      >
                        <option value="">Elegí un producto…</option>
                        {moveTargets.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                            {item.is_active ? '' : ' (inactivo)'}
                          </option>
                        ))}
                      </select>
                    </div>
                    {selectedTarget && !selectedTarget.is_active && (
                      <p className={styles.hint}>
                        "{selectedTarget.name}" está inactivo: la variante no se verá en la tienda
                        hasta activarlo.
                      </p>
                    )}
                    <div className={styles.moveActions}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={cancelMove}
                        disabled={moving}
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => handleMove(variant)}
                        disabled={moving || !selectedTarget}
                      >
                        {moving ? 'Moviendo…' : 'Mover variante'}
                      </button>
                    </div>
                    {moveError && <p className={styles.formError}>{moveError}</p>}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      ) : (
        <form className={styles.form} onSubmit={handleSave}>
          <div className={styles.grid}>
            <div className="field">
              <label className="field-label" htmlFor="panelVariantVersion">Versión *</label>
              <select
                id="panelVariantVersion"
                className="select"
                value={form.version}
                onChange={(e) => setForm({ ...form, version: e.target.value })}
              >
                {VARIANT_VERSIONS.map((version) => (
                  <option key={version} value={version}>
                    {VARIANT_VERSION_LABELS[version]}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="panelVariantSize">Talle *</label>
              <input
                id="panelVariantSize"
                className="input"
                list="panelVariantSizes"
                value={form.size}
                onChange={(e) => setForm({ ...form, size: e.target.value })}
                placeholder="M"
              />
              <datalist id="panelVariantSizes">
                {VARIANT_SIZES.map((size) => (
                  <option key={size} value={size} />
                ))}
              </datalist>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="panelVariantClub">Club</label>
              <input
                id="panelVariantClub"
                className="input"
                value={form.club}
                onChange={(e) => setForm({ ...form, club: e.target.value })}
                placeholder="River"
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="panelVariantLeague">Liga</label>
              <input
                id="panelVariantLeague"
                className="input"
                list="panelVariantLeagues"
                value={form.league}
                onChange={(e) => setForm({ ...form, league: e.target.value })}
                placeholder="Liga Profesional"
              />
              <datalist id="panelVariantLeagues">
                {LEAGUES.map((league) => (
                  <option key={league} value={league} />
                ))}
              </datalist>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="panelVariantPrice">Precio (ARS) *</label>
              <input
                id="panelVariantPrice"
                className="input"
                type="number"
                min="0"
                value={form.price}
                onChange={(e) => setForm({ ...form, price: e.target.value })}
                placeholder="45000"
              />
            </div>
            {mode === 'create' && (
              <div className="field">
                <label className="field-label" htmlFor="panelVariantStock">Stock inicial</label>
                <input
                  id="panelVariantStock"
                  className="input"
                  type="number"
                  min="0"
                  value={form.stock_quantity}
                  onChange={(e) => setForm({ ...form, stock_quantity: e.target.value })}
                />
              </div>
            )}
          </div>

          {mode === 'edit' && (
            <p className={styles.hint}>
              Stock actual: {toNumber(editing?.stock_quantity)}. Se ajusta desde Stock para no pisar
              ventas de la web.
            </p>
          )}
          {error && <p className={styles.formError}>{error}</p>}

          <div className={styles.formActions}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={backToList}
              disabled={saving}
            >
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
              {saving ? 'Guardando…' : mode === 'edit' ? 'Guardar cambios' : 'Crear variante'}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
