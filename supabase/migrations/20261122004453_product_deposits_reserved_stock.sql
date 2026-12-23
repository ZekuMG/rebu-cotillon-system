-- Product deposits share order payments/points, but reserve inventory at once.
-- The wrapper keeps the reservation and the existing order RPC in one transaction.
create or replace function public.save_product_deposit_once(
  p_operation_key text,
  p_action text,
  p_order_id uuid default null,
  p_order jsonb default '{}'::jsonb,
  p_expected_version bigint default null,
  p_stock_deltas jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor jsonb;
  old_order public.orders%rowtype;
  saved_result jsonb;
  items jsonb;
  old_items jsonb := '[]'::jsonb;
  next_items jsonb := '[]'::jsonb;
  stock_deltas jsonb := '{}'::jsonb;
  stock_levels jsonb := '{}'::jsonb;
  stock_changes jsonb := '[]'::jsonb;
  had_sale boolean := false;
  action_name text := lower(trim(coalesce(p_action, '')));
  entry record;
  new_stock numeric;
  snapshot_total numeric;
begin
  actor := private.current_rebu_transaction_actor();
  perform private.require_rebu_permission(actor, case action_name
    when 'create' then 'orders.createOrder' when 'edit' then 'orders.editOrder'
    when 'deposit' then 'orders.registerPayment' when 'payment' then 'orders.registerPayment'
    when 'retire' then 'orders.markRetired' when 'delete' then 'orders.deleteOrder'
    when 'cancel_keep_deposit' then 'orders.cancelOrder' when 'cancel_refund' then 'orders.cancelOrder'
    else 'orders.createOrder' end);
  if coalesce(trim(p_operation_key), '') = '' or length(p_operation_key) > 180 then
    raise exception 'Clave de operación inválida';
  end if;
  perform pg_advisory_xact_lock(hashtext(trim(p_operation_key)));
  select operation.result into saved_result from private.rebu_operations operation
    where operation.operation_key = trim(p_operation_key);
  if saved_result is not null then return saved_result || jsonb_build_object('_duplicate', true); end if;

  if action_name = 'create' then
    if p_order_id is not null or nullif(p_order ->> 'budget_id', '') is not null then
      raise exception 'La seña se registra directamente, sin presupuesto';
    end if;
    if coalesce((p_order ->> 'deposit_amount')::numeric, 0) <= 0 then
      raise exception 'La seña debe ser mayor a cero';
    end if;
  else
    select * into old_order from public.orders where id = p_order_id for update;
    if old_order.id is null then raise exception 'Seña inexistente'; end if;
    if not exists (select 1 from jsonb_array_elements(old_order.items_snapshot) item
      where item ->> '_rebu_record_kind' = 'product_deposit') then
      raise exception 'El registro no es un producto señado';
    end if;
    if old_order.is_active is false or (old_order.status = 'Cancelado' and action_name <> 'delete')
      or (old_order.status = 'Retirado' and action_name <> 'delete') then
      raise exception 'La seña ya está cerrada';
    end if;
    if old_order.status = 'Pagado' and action_name in ('edit', 'payment', 'deposit') then
      raise exception 'La seña ya está pagada';
    end if;
    old_items := case when old_order.status = 'Cancelado' then '[]'::jsonb else old_order.items_snapshot end;
    select exists(select 1 from public.sales where order_id = p_order_id
      and coalesce(status, 'completed') = 'completed') into had_sale;
    if action_name = 'retire' and (old_order.paid_total < old_order.total_amount or not had_sale) then
      raise exception 'Completá el pago y registrá la venta antes de retirar los productos';
    end if;
  end if;

  items := coalesce(p_order -> 'items_snapshot', old_order.items_snapshot, '[]'::jsonb);
  if jsonb_typeof(items) <> 'array' or jsonb_array_length(items) = 0 then
    raise exception 'Agregá al menos un producto';
  end if;
  if exists(select 1 from jsonb_array_elements(items) item where
    item ->> '_rebu_record_kind' is distinct from 'product_deposit'
    or item ->> '_rebu_order_stock_policy' is distinct from 'reserved_on_deposit'
    or nullif(item ->> 'product_id', '') is null
    or coalesce((item ->> 'quantity')::numeric, 0) <= 0
    or coalesce((item ->> 'unit_price')::numeric, -1) < 0
    or coalesce((item ->> 'is_custom')::boolean, false)
    or coalesce((item ->> 'is_combo')::boolean, false)
    or coalesce((item ->> 'is_discount')::boolean, false)
    or (coalesce(item ->> 'product_type', 'quantity') <> 'weight'
      and (item ->> 'quantity')::numeric <> trunc((item ->> 'quantity')::numeric))) then
    raise exception 'Los productos o las cantidades de la seña son inválidos';
  end if;
  select round(sum((item ->> 'unit_price')::numeric * (item ->> 'quantity')::numeric /
    case when item ->> 'product_type' = 'weight' then 1000 else 1 end), 2)
    into snapshot_total from jsonb_array_elements(items) item;
  if snapshot_total <= 0 or snapshot_total <> coalesce((p_order ->> 'total_amount')::numeric, old_order.total_amount) then
    raise exception 'El total no coincide con los productos señados';
  end if;
  if (case when p_order ? 'member_id' then (p_order ->> 'member_id')::bigint else old_order.member_id end) is null then
    raise exception 'Seleccioná el socio que deja la seña';
  end if;
  if action_name = 'deposit' and coalesce((p_order ->> 'deposit_amount')::numeric, 0) <= 0 then
    raise exception 'La seña debe ser mayor a cero; para devolverla cancelá el apartado';
  end if;
  if p_order ->> 'status' = 'Cancelado' and action_name not in ('cancel_keep_deposit', 'cancel_refund')
    or p_order ->> 'is_active' = 'false' and action_name <> 'delete' then
    raise exception 'Usá cancelar o eliminar para liberar los productos';
  end if;
  if action_name = 'create' then old_items := '[]'::jsonb; end if;
  next_items := case when action_name in ('cancel_keep_deposit', 'cancel_refund', 'delete')
    then '[]'::jsonb else items end;
  select coalesce(jsonb_object_agg(product_id, delta), '{}'::jsonb) into stock_deltas from (
    select product_id, sum(quantity) as delta from (
      select item ->> 'product_id' as product_id, (item ->> 'quantity')::numeric as quantity
        from jsonb_array_elements(old_items) item
      union all
      select item ->> 'product_id', -(item ->> 'quantity')::numeric
        from jsonb_array_elements(next_items) item
    ) quantities group by product_id having sum(quantity) <> 0
  ) changes;

  -- The established RPC owns authorization, version checks, payment history,
  -- incremental member points and voiding any completed sale on cancellation.
  saved_result := public.save_order_with_points_once(p_operation_key, action_name, p_order_id,
    p_order, p_expected_version, case when had_sale then stock_deltas else '{}'::jsonb end);
  if coalesce((saved_result ->> '_duplicate')::boolean, false) then return saved_result; end if;
  for entry in select key as product_id, value::numeric as delta
    from jsonb_each_text(stock_deltas) order by key
  loop
    if not had_sale then
      new_stock := public.apply_product_stock_delta(entry.product_id, entry.delta);
    else
      select stock into new_stock from public.products where id::text = entry.product_id;
    end if;
    stock_levels := stock_levels || jsonb_build_object(entry.product_id, new_stock);
    stock_changes := stock_changes || jsonb_build_array(jsonb_build_object(
      'productId', entry.product_id, 'stockBefore', new_stock - entry.delta, 'stockAfter', new_stock,
      'quantityChanged', abs(entry.delta), 'quantityReserved', greatest(-entry.delta, 0),
      'quantityRestored', greatest(entry.delta, 0)));
  end loop;
  saved_result := saved_result || jsonb_build_object('_stock_levels', stock_levels, '_stock_deltas', stock_deltas, '_stock_changes', stock_changes);
  update private.rebu_operations operation set result = saved_result
    where operation.operation_key = trim(p_operation_key);
  return saved_result;
end;
$$;

revoke all on function public.save_product_deposit_once(text, text, uuid, jsonb, bigint, jsonb) from public;
-- Match Rebu's explicit application-permission policy (20260827000000).
grant execute on function public.save_product_deposit_once(text, text, uuid, jsonb, bigint, jsonb) to authenticated, anon;
notify pgrst, 'reload schema';
