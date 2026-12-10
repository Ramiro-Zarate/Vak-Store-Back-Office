# AGENTS.md

Guía de contexto para agentes/desarrolladores que trabajen en este proyecto.

## Visión general

**Vak Store · Back Office** es un sistema interno de administración para el ecommerce Vak Store. Se conecta a la **misma base de datos Supabase** que usa la tienda en producción: todo lo que se actualiza acá (stock, estados de pedido, ventas manuales, costos) se ve reflejado al instante en la tienda.

La interfaz está en español. No es un proyecto público: solo acceden los 2 administradores (lista blanca de emails).

## Stack

- Vite + React 19 (**JavaScript, no TypeScript**).
- React Router (rutas de la app).
- `@supabase/supabase-js` como cliente directo a la BD (no hay backend propio).
- **CSS Modules** por componente (`*.module.css`). Utilidades globales (`.btn`, `.input`, `.select`, `.field`, `.alert`) en `src/index.css`.
- **Design tokens** (colores, sombras, radios) definidos como variables CSS en `src/index.css` (`:root`). El acento es índigo (`--accent: #6366f1`); cambiar colores solo desde ahí, no hardcodear.
- Logo/brand en `public/logo.png` (favicon en `index.html` + logo del sidebar y login).

## Comandos

```bash
npm run dev      # servidor de desarrollo
npm run lint     # ESLint (debe pasar limpio)
npm run build    # build de producción
npm run preview  # previsualizar build
```

## Configuración / Entorno

Variables en `.env` (NO se committea; copiar desde `.env.example`):

```
VITE_SUPABASE_URL=https://<ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon key>
VITE_ADMIN_EMAILS=admin1@correo.com,admin2@correo.com   # separados por coma, SIN comillas
```

- La URL debe ser completa (`.supabase.co`, no `.supabase.com` ni solo el ref).
- `VITE_ADMIN_EMAILS` es la lista blanca del login: el back office solo funciona si el email del usuario logueado está ahí.
- El login usa Supabase Auth (email + contraseña). Los usuarios se crean en el panel de Supabase (`Authentication → Users`).

## Base de datos (Supabase)

### Tablas existentes del ecommerce (NO modificar esquema)
`products`, `product_variants`, `orders`, `order_items`, `cart_items`, `profiles`, `shipping_methods`, `webhook_events`.

Campos clave:
- `product_variants`: `product_id`, `version`, `size`, `club`, `league`, `stock_quantity`, `price`.
- `orders`: `status`, `payment_method`, `total_amount`, `shipping_*`, `carrier`, `tracking_number`, `shipped_at`, `payment_intent_id`, `bank_info_snapshot`, `customer_name`, `email`, `phone`.
- `order_items`: `order_id`, `product_variant_id`, `quantity`, `unit_price`.

### Agregados por el back office (scripts en `supabase/`)
- `migration.sql`: crea la tabla `product_costs` (`product_id` → `cost`, RLS admin) y la función `public.is_back_office_admin()` (devuelve true si el JWT es de un email admin). **Solo agrega, no toca tablas existentes.**
- `rls_back_office.sql`: políticas RLS **aditivas** (select/insert/update para los emails admin) sobre `orders`, `order_items`, `product_variants`, `products`, `product_costs`. Habilita todas las escrituras del back office: ventas, stock, estados, **alta de productos/variantes** y costos. Correrlo en Supabase; sin esto las escrituras fallan con error de permisos. **Ya aplicado en producción.**
- `expenses.sql`: crea la tabla `expenses` (gastos y retiros con fondo de origen) y sus políticas RLS admin (select/insert/update/delete). **Aditivo**: solo agrega, no toca ninguna tabla del ecommerce. Requiere haber corrido `migration.sql` antes.
- `stock_functions.sql`: crea las funciones atómicas `back_office_set_variant_stock`, `back_office_create_manual_sale` y `back_office_cancel_manual_sale`. Son la única vía de escritura de stock y ventas manuales desde el back office. **Aditivo**: solo agrega funciones. Requiere `migration.sql` + `rls_back_office.sql`.
- `normalize_catalog.sql`: normaliza datos del catálogo (categorías, clubes, ligas, nombres, descripciones, estado histórico `await_payment` y variantes huérfanas). **Solo actualiza datos, no toca el esquema.** Es idempotente.
- `stock_audit.sql`: crea la tabla `stock_movements` y el trigger `product_variants_stock_audit`, que registra **todos** los cambios de stock (incluidos los de la tienda). **Aditivo**: solo agrega tabla, índices, políticas y trigger.
- `price_audit.sql`: crea la tabla `price_movements` y el trigger `product_variants_price_audit`, que registra **todos** los cambios de `product_variants.price` (back office y tienda). **Aditivo**: solo agrega tabla, índices, políticas y trigger.
- `variant_integrity.sql`: crea el índice único `product_variants_unique_combo` para impedir variantes duplicadas (mismo producto + versión + talle + club + liga). **Aditivo**: solo agrega un índice.

## Reglas de negocio

### Modelo de ganancia
Por cada item vendido: `cuenta = venta − costo`. Luego se reparte la cuenta en porcentajes **fijos** (constantes en `src/config/constants.js`):

- `PROFIT_PERCENT = 55` → ganancia
- `MARKETING_PERCENT = 30` → marketing
- `REINVESTMENT_PERCENT = 15` → reinversión extra

La **reinversión total = costo + 15% de la cuenta** (el costo vuelve 100% a reinversión).

- El **costo vive en la tabla `product_costs`** (centralizado, compartido entre los 2 admins), keyed por `product_id`. Se edita en la pantalla Productos.
- `MP_FEE_PERCENT = 0`: comisión de MercadoPago **no se descuenta por ahora** (feature futura).
- **Envío neutro**: lo paga el cliente 100%. Nunca afecta la cuenta venta − costo. Se guarda solo en `orders.shipping_cost` y no entra en los cálculos de ganancia.
- **Venta real = `total_amount − shipping_cost`**: el back office calcula la venta desde el total del pedido, no desde `order_items.unit_price`. La tienda aplica un **15% de descuento por transferencia** (`TRANSFER_DISCOUNT` en el store) que **no se guarda por item**: `order_items.unit_price` queda al precio de lista y solo `orders.total_amount` refleja el neto. `orderRevenueFactor(order, ...)` (`src/lib/profit.js`) reparte la venta real proporcionalmente entre los items (factor = 1 en MP y ventas manuales, 0,85 en transferencias).

### Status de pedido (columna `orders.status`)
`pending` (Pendiente MP), `awaiting_payment` (Esperando pago transferencia), `paid`, `processing` (Procesando), `shipped` (Enviado), `delivered` (Entregado), `cancelled` (Cancelado). Ver `ORDER_STATUSES` / `ORDER_STATUS_LABELS` en constants.

- El valor real que escribe la tienda para transferencia es **`awaiting_payment`** (con `ing`). El back office lo adopta como canónico y `normalizeOrderStatus()` (`src/lib/orders.js`) mapea el alias viejo **`await_payment`** para no romper pedidos históricos/ventas manuales.

- `payment_status` es **redundante** y el back office **no lo gestiona** (se eliminó de toda la UI). No escribirlo ni leerlo.
- Al pasar un pedido a `shipped`, se setea `shipped_at` automáticamente si no tenía (`src/screens/Orders/Orders.jsx`).
- Modificar el estado desde acá es un `UPDATE` directo a la BD compartida: el cliente lo ve en la tienda al instante.

### Solo pedidos cobrados en números
Dashboard (KPIs + gráfica) y Reportes cuentan **únicamente** pedidos con status en `paid/processing/shipped/delivered` (helper `isPaidOrder` en `src/lib/orders.js`). `pending`, `awaiting_payment` y `cancelled` quedan fuera de ventas/ganancia.

### Ventas manuales (pantalla Ventas)
- Se crean con la función atómica `back_office_create_manual_sale` (`supabase/stock_functions.sql`): valida y descuenta stock, e inserta `orders` + `order_items` en una sola transacción. Si algo falla, no queda nada a medias.
- La cancelación usa `back_office_cancel_manual_sale`: marca la orden como `cancelled` y devuelve el stock en una transacción.
- Se identifican por el helper `isManualOrder`: orden sin `payment_intent_id`, sin `bank_info_snapshot` y sin `payment_status` (la tienda siempre setea `payment_status` al crear, incluso en `pending`; el back office nunca lo escribe).
- Métodos de envío: `retira_local` (costo $0), `motomensajeria`, más los registros de `shipping_methods`.
- El buscador de items solo muestra variantes de **productos activos**; los inactivos no se pueden vender desde la UI (sí se ven en Productos y Stock).
- Si no se corrió `stock_functions.sql`, la app muestra un error explicando que falta el script.

### Alta de productos y variantes (pantalla Productos)
- El back office puede **crear y editar productos** y **gestionar variantes**: botón **"＋ Nuevo producto"** en la toolbar, y por producto **"Variantes"** (panel inline debajo de la fila + crear/editar), **"Editar"** (producto) y el costo.
- El panel de variantes (`VariantsPanel.jsx`) se abre **dentro de la tabla**, en una fila expandida debajo del producto; no usa modal y se agrupa por `product_variants.product_id` (no por nombre, club ni liga).
- El back office puede **mover una variante a otro producto** (`moveVariant` en `src/lib/api.js`): cambia `product_id`, valida duplicados contra el destino y avisa si el destino está inactivo. El stock y el historial de ventas no se tocan.
- Los inserts/updates pasan por `createProduct`, `updateProduct`, `createVariant`, `updateVariant` y `moveVariant` (`src/lib/api.js`), que normalizan nombre, categoría, club y liga.
- La categoría es un select con los valores reales de la tienda: **`camisetas`, `shorts`, `camperas`** (`src/lib/catalog.js`). La tienda filtra por strings exactos; una categoría con otro valor (ej. `camiseta` o con un espacio al final) hace que el producto no aparezca en esa sección.
- El alta **no pide imágenes**: se cargan desde Supabase (bucket `product-images` + columna `products.images`). La pantalla muestra cuántas imágenes tiene cada producto y permite editar nombre, categoría, descripción y destacado.
- La variante nueva aparece al instante en Stock (para ajustar stock) y en Ventas (para venderla). El costo se asigna después en Productos (columna "Costo (ARS)").
- **Anti-duplicados**: la app compara versión + talle + club + liga antes de guardar y muestra un error si ya existe. Además, `variant_integrity.sql` crea un índice único en la base como respaldo.
- El stock **no se edita desde el panel de variante**: se ajusta en Stock para mantener la protección de conflicto y la auditoría.

### Stock, sincronización y normalización
- Las escrituras de stock usan RPCs atómicas (`setVariantStock` en `src/lib/api.js`), nunca un `UPDATE` con valor absoluto desde una foto vieja.
- `back_office_set_variant_stock` recibe el stock que el usuario vio (`expected_stock`). Si la tienda vendió mientras tanto, devuelve `conflict` y no pisa el valor real; la UI avisa y refresca.
- La venta manual descuenta stock de forma relativa (`stock = stock - qty`) y valida disponibilidad en la misma transacción.
- `useStoreData` refresca solo cada 30 s y al volver a la pestaña; `refresh()` ya no bloquea la pantalla con un spinner.
- La carga masiva muestra el resultado línea por línea y no se corta ante un error.
- Filtros de Stock: **Todas**, **Sin stock**, **Bajo stock** (<5) y **Sin costo**, con contador. El buscador y el filtro se combinan.
- **Auditoría**: el trigger `product_variants_stock_audit` registra cada cambio en `stock_movements` con `previous_stock`, `new_stock`, `delta`, `reason`, `order_id`, `created_by_email` y `created_at`. También registra las ventas de la web (`reason = web`).
- Motivos: `manual` (ajuste en Stock), `sale` (venta manual), `cancel` (cancelación), `create` (alta de variante), `web` (tienda).
- Las RPC setean `app.stock_reason` y `app.stock_order_id` con `set_config(..., true)` antes de tocar el stock; el trigger los lee. Si no están seteados, usa `create` para INSERT y `web` para UPDATE.
- En Stock, **Historial** (global en la toolbar o por variante) muestra los últimos 100 movimientos, con pestañas **Stock** y **Precios**. La tabla es **solo lectura** para admins: no se puede editar ni borrar desde el cliente.
- En Stock, la columna **Precio (ARS)** es editable inline: el botón **Guardar** de la fila guarda stock y/o precio. Si el stock cambió y hay conflicto con la web, no se guarda el precio. El precio se valida `> 0` y se avisa si queda por debajo del costo.
- **Auditoría de precio**: el trigger `product_variants_price_audit` registra cada cambio en `price_movements` (`previous_price`, `new_price`, `delta`, `reason`, `created_by_email`, `created_at`). Motivos: `manual` (back office), `create` (alta de variante), `web` (fuera del back office). Se puede forzar con `app.price_reason` vía `set_config(..., true)`.
- Desde Stock también se puede **activar/desactivar el producto completo** (con confirmación). Afecta a todas sus variantes: el stock se conserva y el producto se oculta de la web y de Ventas. Los productos inactivos siguen visibles en Stock con el badge **Inactivo**.
- Categorías canónicas: `camisetas`, `shorts`, `camperas`. Versiones: `fan`, `jugador`, `retro`. Talles sugeridos: XS…3XL. Ligas canónicas en `src/lib/catalog.js`.
- `normalize_catalog.sql` deja los datos existentes alineados con esas reglas.

### Gastos y finanzas (pantalla Finanzas)
- Registra **movimientos** (gastos y retiros) en la tabla `expenses`: `concept`, `category` (texto libre), `fund` (`cost` | `marketing` | `profit`), `amount`, `spent_at`, `notes`.
- Cada movimiento se descuenta de un **fondo de origen**, calculado en vivo desde las ventas cobradas (`buildFunds` en `src/lib/profit.js`):
  - **Costo / Reinversión** = `reinversion` (costo + 15% cuenta) − movimientos con `fund = cost`.
  - **Marketing** = `marketing` (30% cuenta) − movimientos con `fund = marketing`.
  - **Ganancia** = `ganancia` (55% cuenta) − movimientos/retiros con `fund = profit`.
- Botón **"Retirar ganancia"**: precarga el form con `fund = profit` y el saldo disponible, dejando el fondo en 0 (o en lo que reste si se edita el monto).
- Los gastos **no** modifican el split 55/30/15 ni la ganancia: solo reducen el saldo disponible del fondo elegido. Se reflejan también en Reportes (saldos por fondo + export CSV).
- Requiere `supabase/expenses.sql` corrido en Supabase.

## Arquitectura

```
src/
  main.jsx / App.jsx           # entry + rutas
  supabaseClient.js            # cliente Supabase (leyendo .env)
  config/constants.js          # porcentajes, status, métodos de pago, fondos de gasto, emails admin
  context/auth.js              # AuthContext + useAuth (hook)
  context/AuthContext.jsx      # AuthProvider (solo el componente)
  hooks/
    useStoreData.js            # orders + variants + costs (compartido)
    useProducts.js
    useShippingMethods.js
    useExpenses.js             # movimientos de gastos/retiros
    useNotice.js               # notice (success/error) reutilizable
  lib/
    api.js                     # queries/escrituras a Supabase (paginadas + RPCs + auditoría)
    catalog.js                 # categorías/versiones/talles/ligas canónicas + normalizadores
    profit.js                  # splitProfit, buildOrdersMetrics, buildProductReport, buildFunds
    format.js                  # formatMoney, formatDate, formatTime, toNumber
    orders.js                  # isPaidOrder, isManualOrder, shipping labels
    variant.js                 # variantLabel / variantShortLabel
  components/
    common/                    # Card, Table, Badge, Modal, Spinner, StatusBadge, Notice, PageHeader,
                               # DateRangeFilter, Kpi (KpiGrid/KpiCard), OrderDetail (items/métricas/envío)
    Layout/                    # sidebar + topbar + íconos inline SVG
    ProtectedRoute/            # gate de auth + lista blanca
    Login/
  screens/                     # Dashboard, Ventas (+NewSaleForm), Orders, Stock, Products, Finanzas (+ExpenseForm), Reports
```

Rutas: `/login` → `/` (Dashboard), `/ventas`, `/pedidos`, `/stock`, `/productos`, `/finanzas`, `/reportes`.

## Convenciones y gotchas

- **Sin comentarios en el código** (preferencia del usuario). Los archivos SQL sí pueden llevar comentarios explicativos.
- **No exportar no-componentes desde archivos de componentes** (regla `react-refresh/only-export-components`). Por eso `useAuth` vive en `context/auth.js` y `AuthProvider` en `AuthContext.jsx`.
- **Regla `react-hooks/set-state-in-effect`**: en los hooks de fetch, declarar `load()` dentro del `useEffect` (con flag `cancelled`) y guardarla en un `loadRef`. El efecto la llama; `refresh()` llama a `loadRef.current()` para refrescar sin bloquear la pantalla. Para el polling, un `reloadKey` incrementa y vuelve a disparar el efecto. No llamar funciones que setean estado sincrónicamente dentro del efecto.
- **Paginación**: `fetchAll` en `src/lib/api.js` pagina de a 1000 para no quedar atado al límite de PostgREST.
- **Stock**: no volver a escribir `stock_quantity` con un valor absoluto leído de la UI. Usar siempre `setVariantStock` (RPC con `expected_stock`) o las funciones de venta/cancelación.
- **Auditoría**: el trigger `product_variants_stock_audit` registra todo cambio de stock y `product_variants_price_audit` todo cambio de precio. Las RPC setean `app.stock_reason` y `app.stock_order_id`; si agregás otra vía de escritura, seteá esas variables para que el historial tenga el motivo correcto.
- **Variantes**: no duplicar producto + versión + talle + club + liga. La app valida y `variant_integrity.sql` lo bloquea en la base.
- **Rutas relativas**: desde `src/screens/X/` los componentes comunes van a `../../components/common/...`.
- **Windows / FS case-insensitive**: `context/auth.js` y `context/AuthContext.jsx` son archivos distintos; no renombrarlos de forma ambigua.
- El `.env`, los `*.csv` de esquema y `dist/` están en `.gitignore`.

## Setup en una máquina nueva

1. `npm install`.
2. Copiar `.env.example` a `.env` y completar URL + anon key + emails admin.
3. En el panel de Supabase: crear los 2 usuarios en `Authentication → Users`, habilitar Email auth (opcional: desactivar "Confirm email" para login directo).
4. Correr `supabase/migration.sql` en el SQL Editor (verificar/actualizar los emails admin de la función `is_back_office_admin`).
5. Para poder escribir (ventas/stock/estados/altas): correr `supabase/rls_back_office.sql`.
6. Para la sección Finanzas (gastos/retiros): correr `supabase/expenses.sql`.
7. Para que stock y ventas manuales sean atómicos: correr `supabase/stock_functions.sql`. **La app nueva no funciona sin esto.**
8. Para alinear los datos existentes (categorías, clubes, ligas, descripciones, huérfanas): correr `supabase/normalize_catalog.sql`.
9. Para auditar stock e historial: correr `supabase/stock_audit.sql`.
10. Para auditar cambios de precio: correr `supabase/price_audit.sql`.
11. Para bloquear variantes duplicadas: correr `supabase/variant_integrity.sql` (primero revisar el SELECT de duplicados).
12. Si venís de una versión anterior: volver a correr `supabase/stock_functions.sql` (agrega el contexto de auditoría).

## Deploy (Vercel, en producción)

- **URL**: https://vak-store-back-office.vercel.app
- Hosting estático en Vercel: detecta Vite solo (build `npm run build`, output `dist`).
- `vercel.json` con SPA fallback: `{ "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }] }`. Es **obligatorio** porque la app usa `BrowserRouter`; sin esto, refrescar o entrar directo a `/ventas`, `/stock`, etc. da 404.
- Variables en Vercel (Settings → Environment Variables, cargadas **antes** del build): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_ADMIN_EMAILS`. Si faltan, el build compila pero la app queda en blanco en runtime.
- Supabase Auth: la **Site URL** queda con el dominio de la tienda online (el back office no la necesita: el login es email+contraseña sin redirecciones). Opcional: agregar el dominio del back office a *Redirect URLs*.
- Cada `git push` a `main` redeployea solo. El login solo deja entrar a los 2 emails admin.
- **Antes de deployar cambios de stock o precio**: correr `supabase/stock_audit.sql`, `supabase/price_audit.sql`, `supabase/variant_integrity.sql` y volver a correr `supabase/stock_functions.sql`. Si falta `stock_audit.sql` o `price_audit.sql`, el botón Historial muestra un error claro; si falta el `stock_functions.sql` actualizado, los motivos de auditoría salen como `web`.
