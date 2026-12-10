-- ============================================================
-- Vak Store Back Office · Auditoría de precios
-- SOLO AGREGA UNA TABLA Y UN TRIGGER. No modifica el esquema
-- de las tablas existentes del ecommerce.
-- Requiere haber corrido:
--   1) supabase/migration.sql
--   2) supabase/rls_back_office.sql
-- ============================================================

-- ------------------------------------------------------------
-- 1) Tabla de movimientos de precio.
--    Registra todos los cambios de product_variants.price,
--    incluidos los que hiciera la tienda. La escribe un trigger.
-- ------------------------------------------------------------
create table if not exists public.price_movements (
  id uuid primary key default gen_random_uuid(),
  variant_id uuid not null references public.product_variants (id) on delete cascade,
  previous_price numeric,
  new_price numeric,
  delta numeric not null default 0,
  reason text not null default 'manual',
  created_by_email text,
  created_at timestamptz not null default now()
);

create index if not exists price_movements_variant_idx
  on public.price_movements (variant_id, created_at desc);

create index if not exists price_movements_created_idx
  on public.price_movements (created_at desc);

-- ------------------------------------------------------------
-- 2) RLS: los admins solo pueden leer. No se puede editar ni
--    borrar desde el cliente. El trigger escribe como definer.
-- ------------------------------------------------------------
alter table public.price_movements enable row level security;

drop policy if exists "price_movements_select_admin" on public.price_movements;
create policy "price_movements_select_admin"
  on public.price_movements
  for select
  to authenticated
  using (public.is_back_office_admin());

revoke insert, update, delete on public.price_movements from public;
revoke insert, update, delete on public.price_movements from anon;
revoke insert, update, delete on public.price_movements from authenticated;
grant select on public.price_movements to authenticated;

-- ------------------------------------------------------------
-- 3) Trigger de auditoría.
--    Motivo (reason):
--      manual  -> cambio desde el back office (Stock o Variantes)
--      create  -> alta de variante (precio inicial)
--      web     -> cambio hecho sin usuario del back office
--    Se puede forzar el motivo seteando app.price_reason con
--    set_config(..., true) antes del UPDATE.
-- ------------------------------------------------------------
create or replace function public.log_price_movement()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text;
  v_email text;
begin
  if tg_op = 'UPDATE' and new.price is not distinct from old.price then
    return new;
  end if;

  v_email := nullif(auth.jwt() ->> 'email', '');

  v_reason := coalesce(
    nullif(current_setting('app.price_reason', true), ''),
    case
      when tg_op = 'INSERT' then 'create'
      when v_email is null then 'web'
      else 'manual'
    end
  );

  insert into public.price_movements (
    variant_id,
    previous_price,
    new_price,
    delta,
    reason,
    created_by_email
  )
  values (
    new.id,
    case when tg_op = 'UPDATE' then old.price else null end,
    new.price,
    coalesce(new.price, 0)
      - coalesce(case when tg_op = 'UPDATE' then old.price else 0 end, 0),
    v_reason,
    v_email
  );

  return new;
end;
$$;

drop trigger if exists product_variants_price_audit on public.product_variants;
create trigger product_variants_price_audit
after insert or update of price on public.product_variants
for each row execute function public.log_price_movement();

revoke all on function public.log_price_movement() from public;
revoke all on function public.log_price_movement() from anon;
revoke all on function public.log_price_movement() from authenticated;
