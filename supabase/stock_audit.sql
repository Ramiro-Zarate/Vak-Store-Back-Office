-- ============================================================
-- Vak Store Back Office · Auditoría de stock
-- SOLO AGREGA UNA TABLA Y UN TRIGGER. No modifica el esquema
-- de las tablas existentes del ecommerce.
-- Requiere haber corrido:
--   1) supabase/migration.sql
--   2) supabase/rls_back_office.sql
--   3) supabase/stock_functions.sql (versión con set_config)
-- ============================================================

-- ------------------------------------------------------------
-- 1) Tabla de movimientos de stock.
--    Registra todos los cambios de stock_quantity, incluidos
--    los que hace la tienda. La escribe un trigger, no el front.
-- ------------------------------------------------------------
create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  variant_id uuid not null references public.product_variants (id) on delete cascade,
  previous_stock integer,
  new_stock integer,
  delta integer not null default 0,
  reason text not null default 'unknown',
  order_id uuid references public.orders (id) on delete set null,
  created_by_email text,
  created_at timestamptz not null default now()
);

create index if not exists stock_movements_variant_idx
  on public.stock_movements (variant_id, created_at desc);

create index if not exists stock_movements_created_idx
  on public.stock_movements (created_at desc);

-- ------------------------------------------------------------
-- 2) RLS: los admins solo pueden leer. No se puede editar ni
--    borrar desde el cliente. El trigger escribe como definer.
-- ------------------------------------------------------------
alter table public.stock_movements enable row level security;

drop policy if exists "stock_movements_select_admin" on public.stock_movements;
create policy "stock_movements_select_admin"
  on public.stock_movements
  for select
  to authenticated
  using (public.is_back_office_admin());

revoke insert, update, delete on public.stock_movements from public;
revoke insert, update, delete on public.stock_movements from anon;
revoke insert, update, delete on public.stock_movements from authenticated;
grant select on public.stock_movements to authenticated;

-- ------------------------------------------------------------
-- 3) Trigger de auditoría.
--    Motivo (reason):
--      manual  -> ajuste desde la pantalla Stock
--      sale    -> venta manual del back office
--      cancel  -> cancelación de venta manual
--      create  -> alta de variante
--      web     -> venta o cambio hecho por la tienda
--    Las funciones RPC setean app.stock_reason y app.stock_order_id
--    con set_config(..., true) para que el trigger los lea.
-- ------------------------------------------------------------
create or replace function public.log_stock_movement()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text;
  v_order_id uuid;
  v_email text;
begin
  if tg_op = 'UPDATE' and new.stock_quantity is not distinct from old.stock_quantity then
    return new;
  end if;

  v_reason := coalesce(
    nullif(current_setting('app.stock_reason', true), ''),
    case when tg_op = 'INSERT' then 'create' else 'web' end
  );

  begin
    v_order_id := nullif(current_setting('app.stock_order_id', true), '')::uuid;
  exception when others then
    v_order_id := null;
  end;

  v_email := nullif(auth.jwt() ->> 'email', '');

  insert into public.stock_movements (
    variant_id,
    previous_stock,
    new_stock,
    delta,
    reason,
    order_id,
    created_by_email
  )
  values (
    new.id,
    case when tg_op = 'UPDATE' then old.stock_quantity else null end,
    new.stock_quantity,
    coalesce(new.stock_quantity, 0)
      - coalesce(case when tg_op = 'UPDATE' then old.stock_quantity else 0 end, 0),
    v_reason,
    v_order_id,
    v_email
  );

  return new;
end;
$$;

drop trigger if exists product_variants_stock_audit on public.product_variants;
create trigger product_variants_stock_audit
after insert or update of stock_quantity on public.product_variants
for each row execute function public.log_stock_movement();

revoke all on function public.log_stock_movement() from public;
revoke all on function public.log_stock_movement() from anon;
revoke all on function public.log_stock_movement() from authenticated;
