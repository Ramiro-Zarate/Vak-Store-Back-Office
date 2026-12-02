-- ============================================================
-- Vak Store Back Office · Integridad de variantes
-- SOLO AGREGA UN ÍNDICE ÚNICO. No modifica columnas existentes.
-- Evita cargar dos veces la misma combinación de producto +
-- versión + talle + club + liga.
-- ============================================================

-- ------------------------------------------------------------
-- 1) Ver duplicados actuales. Si esta consulta devuelve filas,
--    hay que corregirlas antes de crear el índice.
-- ------------------------------------------------------------
select
  product_id,
  lower(trim(version)) as version,
  lower(trim(size)) as size,
  lower(trim(coalesce(club, ''))) as club,
  lower(trim(coalesce(league, ''))) as league,
  count(*) as total
from public.product_variants
group by 1, 2, 3, 4, 5
having count(*) > 1;

-- ------------------------------------------------------------
-- 2) Cortar con un mensaje claro si todavía hay duplicados.
-- ------------------------------------------------------------
do $$
declare
  v_duplicates integer;
begin
  select count(*)
  into v_duplicates
  from (
    select 1
    from public.product_variants
    group by
      product_id,
      lower(trim(version)),
      lower(trim(size)),
      lower(trim(coalesce(club, ''))),
      lower(trim(coalesce(league, '')))
    having count(*) > 1
  ) duplicates;

  if v_duplicates > 0 then
    raise exception 'Hay % combinaciones de variantes duplicadas. Corregilas antes de crear el índice.', v_duplicates;
  end if;
end $$;

-- ------------------------------------------------------------
-- 3) Índice único. La app también valida antes de guardar,
--    pero esto protege aunque se cargue desde otro lado.
-- ------------------------------------------------------------
create unique index if not exists product_variants_unique_combo
  on public.product_variants (
    product_id,
    lower(trim(version)),
    lower(trim(size)),
    lower(trim(coalesce(club, ''))),
    lower(trim(coalesce(league, '')))
  );
