import { Fragment, useMemo, useState } from 'react'
import { useStoreData } from '../../hooks/useStoreData'
import { useProducts } from '../../hooks/useProducts'
import { useNotice } from '../../hooks/useNotice'
import {
  upsertCost,
  updateProductActive,
  createProduct,
  updateProduct,
  createVariant,
} from '../../lib/api'
import { formatMoney, toNumber } from '../../lib/format'
import {
  LEAGUES,
  PRODUCT_CATEGORIES,
  PRODUCT_CATEGORY_LABELS,
  VARIANT_SIZES,
  VARIANT_VERSIONS,
  VARIANT_VERSION_LABELS,
  categoryOptions,
  normalizeCategory,
  normalizeLeague,
  normalizeText,
} from '../../lib/catalog'
import { variantShortLabel } from '../../lib/variant'
import Card from '../../components/common/Card/Card'
import Table from '../../components/common/Table/Table'
import Badge from '../../components/common/Badge/Badge'
import Modal from '../../components/common/Modal/Modal'
import Notice from '../../components/common/Notice/Notice'
import PageHeader from '../../components/common/PageHeader/PageHeader'
import Spinner from '../../components/common/Spinner/Spinner'
import styles from './Products.module.css'

const emptyProduct = {
  name: '',
  category: PRODUCT_CATEGORIES[0],
  description: '',
  is_active: true,
  is_featured: false,
}

const emptyVariant = {
  version: VARIANT_VERSIONS[1],
  size: '',
  club: '',
  league: '',
  price: '',
  stock_quantity: 0,
}

export default function Products() {
  const { costsByProduct, refresh: refreshStore } = useStoreData()
  const { products, loading, error, refresh: refreshProducts } = useProducts()
  const { notice, notifySuccess, notifyError, clear } = useNotice()

  const [search, setSearch] = useState('')
  const [costDrafts, setCostDrafts] = useState({})
  const [savingId, setSavingId] = useState(null)

  const [productOpen, setProductOpen] = useState(false)
  const [newProduct, setNewProduct] = useState(emptyProduct)
  const [productSaving, setProductSaving] = useState(false)
  const [productError, setProductError] = useState('')

  const [editProduct, setEditProduct] = useState(null)
  const [editSaving, setEditSaving] = useState(false)
  const [editError, setEditError] = useState('')

  const [variantProduct, setVariantProduct] = useState(null)
  const [newVariant, setNewVariant] = useState(emptyVariant)
  const [variantSaving, setVariantSaving] = useState(false)
  const [variantError, setVariantError] = useState('')

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (products ?? []).filter((p) => (p.name ?? '').toLowerCase().includes(q))
  }, [products, search])

  async function handleSaveCost(product) {
    const raw = costDrafts[product.id]
    const cost = Math.max(0, toNumber(raw))
    setSavingId(product.id)
    clear()
    try {
      await upsertCost(product.id, cost)
      setCostDrafts((prev) => ({ ...prev, [product.id]: undefined }))
      await Promise.all([refreshStore(), refreshProducts()])
      notifySuccess(`Costo de "${product.name}" guardado (${formatMoney(cost)}).`)
    } catch (err) {
      notifyError(err.message ?? 'Error al guardar el costo.')
    } finally {
      setSavingId(null)
    }
  }

  async function handleToggle(product) {
    clear()
    try {
      await updateProductActive(product.id, !product.is_active)
      await Promise.all([refreshStore(), refreshProducts()])
    } catch (err) {
      notifyError(err.message ?? 'Error al actualizar.')
    }
  }

  function openNewProduct() {
    setNewProduct(emptyProduct)
    setProductError('')
    setProductOpen(true)
  }

  async function handleCreateProduct(e) {
    e.preventDefault()
    const name = normalizeText(newProduct.name)
    const category = normalizeCategory(newProduct.category)
    if (!name) {
      setProductError('El nombre es obligatorio.')
      return
    }
    if (!PRODUCT_CATEGORIES.includes(category)) {
      setProductError('Elegí una categoría válida.')
      return
    }
    setProductSaving(true)
    setProductError('')
    try {
      await createProduct({
        name,
        category,
        description: normalizeText(newProduct.description),
        is_active: newProduct.is_active,
        is_featured: newProduct.is_featured,
      })
      await Promise.all([refreshStore(), refreshProducts()])
      setProductOpen(false)
      notifySuccess(`Producto "${name}" creado.`)
    } catch (err) {
      setProductError(err.message ?? 'Error al crear el producto.')
    } finally {
      setProductSaving(false)
    }
  }

  function openEditProduct(product) {
    setEditProduct({
      id: product.id,
      name: product.name ?? '',
      category: product.category ?? PRODUCT_CATEGORIES[0],
      description: product.description ?? '',
      is_featured: Boolean(product.is_featured),
      images: product.images ?? [],
    })
    setEditError('')
  }

  async function handleUpdateProduct(e) {
    e.preventDefault()
    if (!editProduct) return
    const name = normalizeText(editProduct.name)
    const category = normalizeCategory(editProduct.category)
    if (!name) {
      setEditError('El nombre es obligatorio.')
      return
    }
    if (!category) {
      setEditError('La categoría es obligatoria.')
      return
    }
    setEditSaving(true)
    setEditError('')
    try {
      await updateProduct(editProduct.id, {
        name,
        category,
        description: normalizeText(editProduct.description),
        is_featured: editProduct.is_featured,
      })
      setEditProduct(null)
      await Promise.all([refreshStore(), refreshProducts()])
      notifySuccess(`Producto "${name}" actualizado.`)
    } catch (err) {
      setEditError(err.message ?? 'Error al actualizar el producto.')
    } finally {
      setEditSaving(false)
    }
  }

  function openNewVariant(product) {
    setNewVariant(emptyVariant)
    setVariantError('')
    setVariantProduct(product)
  }

  async function handleCreateVariant(e) {
    e.preventDefault()
    const version = normalizeText(newVariant.version)
    const size = normalizeText(newVariant.size)
    const club = normalizeText(newVariant.club)
    const league = normalizeLeague(newVariant.league)
    const price = toNumber(newVariant.price)
    if (!VARIANT_VERSIONS.includes(version)) {
      setVariantError('Elegí una versión válida.')
      return
    }
    if (!size) {
      setVariantError('El talle es obligatorio.')
      return
    }
    if (!(price > 0)) {
      setVariantError('El precio debe ser mayor a 0.')
      return
    }
    setVariantSaving(true)
    setVariantError('')
    try {
      await createVariant({
        product_id: variantProduct.id,
        version,
        size,
        club,
        league,
        price,
        stock_quantity: Math.max(0, Math.round(toNumber(newVariant.stock_quantity))),
      })
      await Promise.all([refreshStore(), refreshProducts()])
      setVariantProduct(null)
      notifySuccess(`Variante "${version} · ${size}" creada en "${variantProduct.name}".`)
    } catch (err) {
      setVariantError(err.message ?? 'Error al crear la variante.')
    } finally {
      setVariantSaving(false)
    }
  }

  if (loading) return <Spinner />

  if (error) {
    return <div className="alert alert-error">{error}</div>
  }

  return (
    <div className={styles.page}>
      <PageHeader title="Productos" />

      <Card>
        <div className={styles.toolbar}>
          <input
            className="input"
            placeholder="Buscar producto…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button type="button" className="btn btn-primary" onClick={openNewProduct}>
            ＋ Nuevo producto
          </button>
        </div>
      </Card>

      <Notice notice={notice} />

      <Table columns={['Producto', 'Categoría', 'Variantes', 'Stock total', 'Estado', 'Costo (ARS)', '']}>
        {filtered.map((product) => {
          const variants = product.product_variants ?? []
          const totalStock = variants.reduce((acc, v) => acc + toNumber(v.stock_quantity), 0)
          const hasVariants = variants.length > 0
          const currentCost = toNumber(costsByProduct[product.id])
          const draft = costDrafts[product.id]
          const next = draft === undefined ? null : Math.max(0, toNumber(draft))
          const changed = next !== null && next !== currentCost

          return (
            <Fragment key={product.id}>
              <tr>
                <td>
                  <strong>{product.name}</strong>
                  <div className={styles.sub}>
                    {product.is_active ? 'Activo' : 'Inactivo'} · {variants.length} variantes
                    {product.is_featured && (
                      <Badge tone="purple"> Destacado</Badge>
                    )}
                  </div>
                </td>
                <td>
                  <Badge tone="neutral">
                    {PRODUCT_CATEGORY_LABELS[product.category] ?? product.category ?? '—'}
                  </Badge>
                </td>
                <td className={styles.mono}>
                  {hasVariants ? variants.slice(0, 3).map((v) => variantShortLabel(v)).join(', ') : '—'}
                </td>
                <td>
                  <Badge tone={totalStock === 0 ? 'red' : totalStock < 10 ? 'amber' : 'green'}>
                    {totalStock}
                  </Badge>
                </td>
                <td>
                  <button
                    type="button"
                    className={`btn btn-sm ${product.is_active ? 'btn-ghost' : 'btn-primary'}`}
                    onClick={() => handleToggle(product)}
                  >
                    {product.is_active ? 'Desactivar' : 'Activar'}
                  </button>
                </td>
                <td className={styles.costCell}>
                  <input
                    className="input"
                    type="number"
                    min="0"
                    placeholder={currentCost > 0 ? String(currentCost) : 'Sin costo'}
                    value={draft === undefined ? '' : draft}
                    onChange={(e) => setCostDrafts((prev) => ({ ...prev, [product.id]: e.target.value }))}
                  />
                </td>
                <td className={styles.actionCell}>
                  <div className={styles.buttonActions}>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => openNewVariant(product)}>
                      ＋ Variante
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => openEditProduct(product)}>
                      Editar
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={!changed || savingId === product.id}
                      onClick={() => handleSaveCost(product)}
                    >
                      {savingId === product.id ? '…' : 'Guardar costo'}
                    </button>
                  </div>
                </td>
              </tr>
            </Fragment>
          )
        })}
      </Table>

      <Modal
        title="Nuevo producto"
        open={productOpen}
        onClose={() => setProductOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setProductOpen(false)}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={productSaving}
              onClick={handleCreateProduct}
            >
              {productSaving ? 'Creando…' : 'Crear producto'}
            </button>
          </>
        }
      >
        <form className={styles.form} onSubmit={handleCreateProduct}>
          <div className="field">
            <label className="field-label" htmlFor="newProductName">Nombre *</label>
            <input
              id="newProductName"
              className="input"
              value={newProduct.name}
              onChange={(e) => setNewProduct({ ...newProduct, name: e.target.value })}
              placeholder="Ej. Camiseta River 2025"
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="newProductCategory">Categoría *</label>
            <select
              id="newProductCategory"
              className="select"
              value={newProduct.category}
              onChange={(e) => setNewProduct({ ...newProduct, category: e.target.value })}
            >
              {PRODUCT_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {PRODUCT_CATEGORY_LABELS[category]}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="field-label" htmlFor="newProductDescription">Descripción</label>
            <textarea
              id="newProductDescription"
              className="textarea"
              rows={3}
              value={newProduct.description}
              onChange={(e) => setNewProduct({ ...newProduct, description: e.target.value })}
            />
          </div>
          <div className={styles.grid2}>
            <div className="field">
              <label className="field-label" htmlFor="newProductActive">Activo</label>
              <select
                id="newProductActive"
                className="select"
                value={newProduct.is_active ? 'true' : 'false'}
                onChange={(e) => setNewProduct({ ...newProduct, is_active: e.target.value === 'true' })}
              >
                <option value="true">Sí</option>
                <option value="false">No</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="newProductFeatured">Destacado</label>
              <select
                id="newProductFeatured"
                className="select"
                value={newProduct.is_featured ? 'true' : 'false'}
                onChange={(e) => setNewProduct({ ...newProduct, is_featured: e.target.value === 'true' })}
              >
                <option value="false">No</option>
                <option value="true">Sí</option>
              </select>
            </div>
          </div>
          <p className={styles.hint}>
            Las imágenes se cargan desde Supabase (bucket <code>product-images</code>).
          </p>
          {productError && <p className={styles.formError}>{productError}</p>}
        </form>
      </Modal>

      {editProduct && (
        <Modal
          title="Editar producto"
          open
          onClose={() => {
            if (!editSaving) setEditProduct(null)
          }}
          footer={
            <>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setEditProduct(null)}
                disabled={editSaving}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={editSaving}
                onClick={handleUpdateProduct}
              >
                {editSaving ? 'Guardando…' : 'Guardar cambios'}
              </button>
            </>
          }
        >
          <form className={styles.form} onSubmit={handleUpdateProduct}>
            <div className="field">
              <label className="field-label" htmlFor="editProductName">Nombre *</label>
              <input
                id="editProductName"
                className="input"
                value={editProduct.name}
                onChange={(e) => setEditProduct({ ...editProduct, name: e.target.value })}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="editProductCategory">Categoría *</label>
              <select
                id="editProductCategory"
                className="select"
                value={normalizeCategory(editProduct.category)}
                onChange={(e) => setEditProduct({ ...editProduct, category: e.target.value })}
              >
                {categoryOptions(editProduct.category).map((category) => (
                  <option key={category} value={category}>
                    {PRODUCT_CATEGORY_LABELS[category] ?? category}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="editProductDescription">Descripción</label>
              <textarea
                id="editProductDescription"
                className="textarea"
                rows={4}
                value={editProduct.description}
                onChange={(e) => setEditProduct({ ...editProduct, description: e.target.value })}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="editProductFeatured">Destacado</label>
              <select
                id="editProductFeatured"
                className="select"
                value={editProduct.is_featured ? 'true' : 'false'}
                onChange={(e) => setEditProduct({ ...editProduct, is_featured: e.target.value === 'true' })}
              >
                <option value="false">No</option>
                <option value="true">Sí</option>
              </select>
            </div>
            <p className={styles.hint}>
              {editProduct.images.length} imagen(es) cargada(s). Se gestionan desde Supabase
              (bucket <code>product-images</code>).
            </p>
            {editError && <p className={styles.formError}>{editError}</p>}
          </form>
        </Modal>
      )}

      <Modal
        title={variantProduct ? `Nueva variante · ${variantProduct.name}` : 'Nueva variante'}
        open={variantProduct !== null}
        onClose={() => setVariantProduct(null)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setVariantProduct(null)}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={variantSaving}
              onClick={handleCreateVariant}
            >
              {variantSaving ? 'Creando…' : 'Crear variante'}
            </button>
          </>
        }
      >
        <form className={styles.form} onSubmit={handleCreateVariant}>
          <div className={styles.grid2}>
            <div className="field">
              <label className="field-label" htmlFor="newVariantVersion">Versión *</label>
              <select
                id="newVariantVersion"
                className="select"
                value={newVariant.version}
                onChange={(e) => setNewVariant({ ...newVariant, version: e.target.value })}
              >
                {VARIANT_VERSIONS.map((version) => (
                  <option key={version} value={version}>
                    {VARIANT_VERSION_LABELS[version]}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="newVariantSize">Talle *</label>
              <input
                id="newVariantSize"
                className="input"
                list="variantSizes"
                value={newVariant.size}
                onChange={(e) => setNewVariant({ ...newVariant, size: e.target.value })}
                placeholder="M"
              />
              <datalist id="variantSizes">
                {VARIANT_SIZES.map((size) => (
                  <option key={size} value={size} />
                ))}
              </datalist>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="newVariantClub">Club</label>
              <input
                id="newVariantClub"
                className="input"
                value={newVariant.club}
                onChange={(e) => setNewVariant({ ...newVariant, club: e.target.value })}
                placeholder="River"
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="newVariantLeague">Liga</label>
              <input
                id="newVariantLeague"
                className="input"
                list="variantLeagues"
                value={newVariant.league}
                onChange={(e) => setNewVariant({ ...newVariant, league: e.target.value })}
                placeholder="Liga Profesional"
              />
              <datalist id="variantLeagues">
                {LEAGUES.map((league) => (
                  <option key={league} value={league} />
                ))}
              </datalist>
            </div>
          </div>
          <div className={styles.grid2}>
            <div className="field">
              <label className="field-label" htmlFor="newVariantPrice">Precio (ARS) *</label>
              <input
                id="newVariantPrice"
                className="input"
                type="number"
                min="0"
                value={newVariant.price}
                onChange={(e) => setNewVariant({ ...newVariant, price: e.target.value })}
                placeholder="45000"
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="newVariantStock">Stock inicial</label>
              <input
                id="newVariantStock"
                className="input"
                type="number"
                min="0"
                value={newVariant.stock_quantity}
                onChange={(e) => setNewVariant({ ...newVariant, stock_quantity: e.target.value })}
              />
            </div>
          </div>
          {variantError && <p className={styles.formError}>{variantError}</p>}
        </form>
      </Modal>
    </div>
  )
}
