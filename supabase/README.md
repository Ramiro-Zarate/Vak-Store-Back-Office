# Scripts de Supabase

Correr en el **SQL Editor** de Supabase, en este orden.

| # | Script | Qué hace |
|---|---|---|
| 1 | `migration.sql` | Crea `product_costs` y `public.is_back_office_admin()`. |
| 2 | `rls_back_office.sql` | Políticas RLS de escritura para los admins. |
| 3 | `expenses.sql` | Crea `expenses` (gastos/retiros) y sus políticas. |
| 4 | `stock_functions.sql` | RPCs atómicas de stock y ventas manuales. **Volver a correrlo si venís de una versión anterior**: agrega el contexto de auditoría (`app.stock_reason` / `app.stock_order_id`). |
| 5 | `normalize_catalog.sql` | Normaliza categorías, clubes, ligas, nombres, descripciones, `await_payment` y variantes huérfanas. Es idempotente. |
| 6 | `stock_audit.sql` | Crea `stock_movements` y el trigger que registra todos los cambios de stock, incluidos los de la tienda. |
| 7 | `variant_integrity.sql` | Crea el índice único de variantes. **Antes de correrlo, revisá el `SELECT` de duplicados**; si devuelve filas, corregilas primero. |

## Orden recomendado al actualizar una instalación existente

1. `stock_functions.sql` (versión nueva).
2. `stock_audit.sql`.
3. `variant_integrity.sql` (revisar duplicados).
4. `normalize_catalog.sql` (si todavía no se corrió).

## Qué registra la auditoría

La tabla `stock_movements` guarda:

- `previous_stock` / `new_stock` / `delta`.
- `reason`: `manual`, `sale`, `cancel`, `create` o `web`.
- `order_id` cuando la cambio una venta manual o su cancelación.
- `created_by_email`: email del admin, o `null` si lo hizo la tienda.
- `created_at`.

El trigger es `product_variants_stock_audit`, sobre `product_variants`, y se dispara en `INSERT` o en `UPDATE OF stock_quantity`. No registra cambios que no afecten el stock.

## Verificación rápida

```sql
select reason, count(*) from public.stock_movements group by reason order by reason;

select count(*) from public.product_variants v
where not exists (select 1 from public.products p where p.id = v.product_id);

select category, count(*) from public.products group by category order by category;

select proname from pg_proc where proname like 'back_office_%';
```

## Notas

- `stock_movements` es de **solo lectura** para los admins: no se puede editar ni borrar desde el cliente.
- El índice único compara `product_id` + `lower(trim(version))` + `lower(trim(size))` + `lower(trim(club))` + `lower(trim(league))`.
- Si `variant_integrity.sql` falla, es porque hay duplicados: corré el `SELECT` del inicio del archivo y corregilos.
- Si `stock_audit.sql` no está corrido, la pantalla Stock muestra un error claro al abrir **Historial**.
