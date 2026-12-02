-- ============================================================
-- Vak Store Back Office · Stock atómico
-- SOLO AGREGA FUNCIONES. No modifica el esquema existente.
-- Requiere haber corrido:
--   1) supabase/migration.sql
--   2) supabase/rls_back_office.sql
-- ============================================================

-- ------------------------------------------------------------
-- 1) Ajuste manual de stock con control de concurrencia.
--    expected_stock es el stock que el usuario vio en pantalla.
--    Si la tienda vendió mientras tanto, devuelve conflict = true
--    y no pisa el valor real.
-- ------------------------------------------------------------
create or replace function public.back_office_set_variant_stock(
  p_variant_id uuid,
  p_stock integer,
  p_expected_stock integer
)
returns table (
  previous_stock integer,
  new_stock integer,
  current_stock integer,
  conflict boolean
)
language plpgsql
set search_path = public
as $$
declare
  v_current public.product_variants%rowtype;
begin
  if not public.is_back_office_admin() then
    raise exception 'No autorizado';
  end if;

  perform set_config('app.stock_reason', 'manual', true);
  perform set_config('app.stock_order_id', '', true);

  if p_stock is null or p_stock < 0 then
    raise exception 'El stock no puede ser negativo';
  end if;

  select *
  into v_current
  from public.product_variants
  where id = p_variant_id
  for update;

  if not found then
    raise exception 'Variante no encontrada';
  end if;

  if p_expected_stock is not null
     and coalesce(v_current.stock_quantity, 0) is distinct from p_expected_stock then
    return query
      select
        coalesce(v_current.stock_quantity, 0),
        coalesce(v_current.stock_quantity, 0),
        coalesce(v_current.stock_quantity, 0),
        true;
    return;
  end if;

  update public.product_variants
  set stock_quantity = p_stock,
      updated_at = now()
  where id = p_variant_id;

  return query
    select
      coalesce(v_current.stock_quantity, 0),
      p_stock,
      p_stock,
      false;
end;
$$;

revoke all on function public.back_office_set_variant_stock(uuid, integer, integer) from public;
revoke all on function public.back_office_set_variant_stock(uuid, integer, integer) from anon;
grant execute on function public.back_office_set_variant_stock(uuid, integer, integer) to authenticated;

-- ------------------------------------------------------------
-- 2) Venta manual atómica: valida y descuenta stock, crea la
--    orden y sus items en una sola transacción. Si algo falla,
--    no queda nada a medias.
-- ------------------------------------------------------------
create or replace function public.back_office_create_manual_sale(
  p_order jsonb,
  p_items jsonb
)
returns uuid
language plpgsql
set search_path = public
as $$
declare
  v_order_id uuid;
  v_item jsonb;
  v_variant_id uuid;
  v_quantity integer;
  v_updated integer;
  v_label text;
begin
  if not public.is_back_office_admin() then
    raise exception 'No autorizado';
  end if;

  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'La venta no tiene items';
  end if;

  insert into public.orders (
    status,
    payment_method,
    total_amount,
    customer_name,
    email,
    phone,
    shipping_address,
    shipping_city,
    shipping_postal_code,
    province,
    shipping_method,
    shipping_cost,
    created_at,
    updated_at
  )
  values (
    coalesce(nullif(p_order->>'status', ''), 'paid'),
    coalesce(nullif(p_order->>'payment_method', ''), 'transfer'),
    coalesce(nullif(p_order->>'total_amount', '')::numeric, 0),
    nullif(p_order->>'customer_name', ''),
    nullif(p_order->>'email', ''),
    nullif(p_order->>'phone', ''),
    nullif(p_order->>'shipping_address', ''),
    nullif(p_order->>'shipping_city', ''),
    nullif(p_order->>'shipping_postal_code', ''),
    nullif(p_order->>'province', ''),
    nullif(p_order->>'shipping_method', ''),
    coalesce(nullif(p_order->>'shipping_cost', '')::numeric, 0),
    now(),
    now()
  )
  returning id into v_order_id;

  perform set_config('app.stock_reason', 'sale', true);
  perform set_config('app.stock_order_id', v_order_id::text, true);

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_variant_id := nullif(v_item->>'product_variant_id', '')::uuid;
    v_quantity := coalesce(nullif(v_item->>'quantity', '')::integer, 0);

    if v_variant_id is null then
      raise exception 'Variante inválida';
    end if;

    if v_quantity <= 0 then
      raise exception 'Cantidad inválida';
    end if;

    update public.product_variants
    set stock_quantity = stock_quantity - v_quantity,
        updated_at = now()
    where id = v_variant_id
      and stock_quantity >= v_quantity;

    get diagnostics v_updated = row_count;

    if v_updated = 0 then
      select
        coalesce(p.name, 'Producto') || ' · ' || coalesce(v.version, '') || ' · ' || coalesce(v.size, '')
      into v_label
      from public.product_variants v
      left join public.products p on p.id = v.product_id
      where v.id = v_variant_id;

      raise exception 'Stock insuficiente para "%"', coalesce(v_label, v_variant_id::text);
    end if;
  end loop;

  insert into public.order_items (order_id, product_variant_id, quantity, unit_price)
  select
    v_order_id,
    (i->>'product_variant_id')::uuid,
    (i->>'quantity')::integer,
    coalesce(nullif(i->>'unit_price', '')::numeric, 0)
  from jsonb_array_elements(p_items) i;

  return v_order_id;
end;
$$;

revoke all on function public.back_office_create_manual_sale(jsonb, jsonb) from public;
revoke all on function public.back_office_create_manual_sale(jsonb, jsonb) from anon;
grant execute on function public.back_office_create_manual_sale(jsonb, jsonb) to authenticated;

-- ------------------------------------------------------------
-- 3) Cancelación atómica de una venta manual: marca la orden
--    y devuelve el stock en una sola transacción.
-- ------------------------------------------------------------
create or replace function public.back_office_cancel_manual_sale(
  p_order_id uuid
)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
begin
  if not public.is_back_office_admin() then
    raise exception 'No autorizado';
  end if;

  select *
  into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Pedido no encontrado';
  end if;

  if v_order.status = 'cancelled' then
    return;
  end if;

  if v_order.payment_intent_id is not null
     or v_order.bank_info_snapshot is not null
     or v_order.payment_status is not null then
    raise exception 'La orden no es una venta manual';
  end if;

  update public.orders
  set status = 'cancelled',
      updated_at = now()
  where id = p_order_id;

  perform set_config('app.stock_reason', 'cancel', true);
  perform set_config('app.stock_order_id', p_order_id::text, true);

  update public.product_variants v
  set stock_quantity = coalesce(v.stock_quantity, 0) + r.quantity,
      updated_at = now()
  from (
    select
      product_variant_id,
      sum(quantity)::integer as quantity
    from public.order_items
    where order_id = p_order_id
    group by product_variant_id
  ) r
  where v.id = r.product_variant_id;
end;
$$;

revoke all on function public.back_office_cancel_manual_sale(uuid) from public;
revoke all on function public.back_office_cancel_manual_sale(uuid) from anon;
grant execute on function public.back_office_cancel_manual_sale(uuid) to authenticated;
