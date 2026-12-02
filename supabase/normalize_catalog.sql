-- ============================================================
-- Vak Store Back Office · Normalización de catálogo
-- SOLO ACTUALIZA DATOS. No modifica el esquema ni las tablas
-- del ecommerce. Es idempotente: se puede correr más de una vez.
-- Requiere haber corrido supabase/migration.sql.
-- ============================================================

-- ------------------------------------------------------------
-- 1) Categorías: la tienda filtra por estos valores exactos.
--    camisetas / shorts / camperas
-- ------------------------------------------------------------
update public.products
set category = 'camisetas', updated_at = now()
where lower(trim(category)) in ('camiseta', 'camisetas')
  and category <> 'camisetas';

update public.products
set category = 'camperas', updated_at = now()
where lower(trim(category)) in ('campera', 'camperas')
  and category <> 'camperas';

update public.products
set category = 'shorts', updated_at = now()
where lower(trim(category)) in ('short', 'shorts')
  and category <> 'shorts';

-- ------------------------------------------------------------
-- 2) Nombres y descripciones sin espacios sobrantes.
-- ------------------------------------------------------------
update public.products
set name = trim(name), updated_at = now()
where name <> trim(name);

update public.products
set description = trim(description), updated_at = now()
where description is not null
  and description <> trim(description);

-- ------------------------------------------------------------
-- 3) Clubes y ligas sin espacios sobrantes.
-- ------------------------------------------------------------
update public.product_variants
set club = trim(club), updated_at = now()
where club <> trim(club);

update public.product_variants
set league = trim(league), updated_at = now()
where league <> trim(league);

update public.product_variants
set league = 'Ligue 1', updated_at = now()
where lower(trim(league)) in ('ligue 1', 'ligue one')
  and league <> 'Ligue 1';

-- ------------------------------------------------------------
-- 4) Desactivar el producto sin variantes (Roma Retro 1998).
-- ------------------------------------------------------------
update public.products
set is_active = false, updated_at = now()
where id = '84982824-3b92-434d-bf2e-05aa4f2888d7';

-- ------------------------------------------------------------
-- 5) Completar las descripciones vacías de los productos nuevos.
-- ------------------------------------------------------------
update public.products
set description = 'Camiseta suplente del FC Barcelona temporada 26/27. Diseño réplica con escudo y detalles del club. Disponible en versión jugador.',
    updated_at = now()
where id = '0a04d73b-c186-45c3-b7d0-792b4bca77a0'
  and (description is null or trim(description) = '');

update public.products
set description = 'Camiseta titular del Bayern Munich temporada 26/27. Diseño réplica con escudo y patrocinadores. Disponible en versión jugador.',
    updated_at = now()
where id = '4f96c5ac-bad4-4aa1-b106-ae20427a3763'
  and (description is null or trim(description) = '');

update public.products
set description = 'Camiseta titular del Paris Saint-Germain temporada 26/27. Diseño réplica con escudo y detalles del club. Disponible en versión jugador.',
    updated_at = now()
where id = '1f3e33b3-d098-46f3-978e-cd0974dcc8a3'
  and (description is null or trim(description) = '');

update public.products
set description = 'Camiseta suplente del Chelsea FC temporada 26/27. Diseño réplica con escudo y detalles del club. Disponible en versión jugador.',
    updated_at = now()
where id = 'cb02dd36-d8fd-41a4-9c7e-5fd32cb32dea'
  and (description is null or trim(description) = '');

-- ------------------------------------------------------------
-- 6) Estado histórico: la tienda escribe awaiting_payment.
-- ------------------------------------------------------------
update public.orders
set status = 'awaiting_payment', updated_at = now()
where status = 'await_payment';

-- ------------------------------------------------------------
-- 7) Variantes huérfanas: se listan y se borran solo si no
--    tienen pedidos asociados.
-- ------------------------------------------------------------
select
  v.id,
  v.version,
  v.size,
  v.club,
  v.league,
  v.stock_quantity,
  exists (
    select 1
    from public.order_items oi
    where oi.product_variant_id = v.id
  ) as tiene_pedidos,
  exists (
    select 1
    from public.cart_items ci
    where ci.product_variant_id = v.id
  ) as tiene_carritos
from public.product_variants v
where not exists (
  select 1
  from public.products p
  where p.id = v.product_id
);

delete from public.product_variants v
where not exists (
    select 1
    from public.products p
    where p.id = v.product_id
  )
  and not exists (
    select 1
    from public.order_items oi
    where oi.product_variant_id = v.id
  )
  and not exists (
    select 1
    from public.cart_items ci
    where ci.product_variant_id = v.id
  );
