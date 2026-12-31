-- Instalar entre dos turnos. Se conserva la historia anterior, sin imputarla
-- al primer turno nuevo. El efectivo se reconoce al cobrar cada pago.
begin;
lock table public.orders, public.sales, public.expenses, public.register_state in share row exclusive mode;
do $$
begin
  if exists(select 1 from public.register_state where id = 1 and is_open) then
    raise exception 'Cerrá la caja antes de habilitar el registro de señas por turno.';
  end if;
end $$;

create table private.register_order_movements (
  id bigint generated always as identity primary key,
  opened_at timestamptz not null,
  occurred_at timestamptz not null default clock_timestamp(),
  order_id uuid not null,
  method text not null,
  amount numeric(18,2) not null check (amount <> 0)
);
create index register_order_movements_cycle on private.register_order_movements(opened_at);
alter table private.register_order_movements enable row level security;
revoke all on private.register_order_movements from public, anon, authenticated;

-- Los pagos de pedidos tienen una lista de entradas con lines. Los de una
-- venta o gasto son planos. El recargo solo se infiere en ventas a crédito.
create function private.register_amounts(
  breakdown jsonb, fallback_method text, total numeric, source text
) returns table(method text, amount numeric)
language sql immutable set search_path = '' as $$
  with entries as (
    select entry from jsonb_array_elements(
      case when jsonb_typeof(breakdown) = 'array' and breakdown <> '[]'::jsonb then breakdown
        else jsonb_build_array(jsonb_build_object('amount', total, 'chargedAmount', total)) end
    ) entry
  ), lines as (
    select line from entries cross join lateral jsonb_array_elements(
      case when jsonb_typeof(entry->'lines') = 'array' then entry->'lines'
        else jsonb_build_array(entry) end
    ) line
  ), amounts as (
    select coalesce(nullif(line->>'method',''),nullif(line->>'payment_method',''),
                    nullif(fallback_method,''),'Efectivo') m,
           coalesce(line->>'amount', line->>'baseAmount', line->>'base_amount', line->>'subtotal',
                    line->>'allocated_amount', line->>'chargedAmount', line->>'charged_amount','0')::numeric base,
           coalesce(line->>'chargedAmount',line->>'charged_amount',line->>'total',line->>'lineTotal')::numeric charged,
           coalesce(line->>'surcharge',line->>'creditSurcharge',line->>'credit_surcharge')::numeric extra
    from lines
  )
  select case m when 'Credito' then 'Crédito' when 'Debito' then 'Débito'
                when 'MercadoPago' then 'Mercado Pago' else m end,
         round(case when source = 'sale' then coalesce(charged,base + coalesce(extra,
           case when m = 'Credito' then round(base * 0.1,2) else 0 end)) else base end,2)
  from amounts
$$;

create function private.capture_register_order_payment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  before_row jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  after_row jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  start_at timestamptz;
  expected text := nullif(current_setting('rebu.expected_order_shift', true),'');
  change record;
begin
  -- Un pedido sin cambios monetarios (por ejemplo, el retiro) no mueve la caja.
  -- Una cancelación conserva únicamente lo retenido y revierte el resto.
  if tg_op = 'UPDATE' and old.paid_total is not distinct from new.paid_total
      and old.payment_breakdown is not distinct from new.payment_breakdown
      and old.payment_method is not distinct from new.payment_method
      and old.is_active is not distinct from new.is_active then return null; end if;

  if tg_op <> 'DELETE' and new.is_active is distinct from false and new.paid_total > 0 then
    if (select coalesce(sum(a.amount),0) from private.register_amounts(
            new.payment_breakdown::jsonb,new.payment_method::text,new.paid_total::numeric,'order') a)
       is distinct from round(new.paid_total::numeric,2) then
      raise exception 'La suma de los pagos del pedido no coincide con el total abonado.'
        using errcode='22023';
    end if;
  end if;

  for change in
    with states as (
      select * from (values (before_row,-1),(after_row,1)) v(doc,sign)
      where coalesce((doc->>'is_active')::boolean,true) and (doc->>'paid_total')::numeric > 0
        and coalesce(doc->>'customer_name','') !~* 'test'
        and not exists (
          select 1 from jsonb_array_elements(case when jsonb_typeof(doc->'items_snapshot')='array'
            then doc->'items_snapshot' else '[]'::jsonb end) item
          where coalesce(item->>'title',item->>'product_title','') ~* 'test'
        )
    )
    select a.method, sum(a.amount * s.sign) amount
    from states s cross join lateral private.register_amounts(
      s.doc->'payment_breakdown',s.doc->>'payment_method',(s.doc->>'paid_total')::numeric,'order') a
    group by a.method having sum(a.amount * s.sign) <> 0
  loop
    if start_at is null then
      select r.opened_at into start_at from public.register_state r
        where r.id = 1 and r.is_open for share;
      if expected is not null and (expected='closed' or start_at is distinct from nullif(expected,'closed')::timestamptz) then
        raise exception 'No se pudo verificar el turno original. Revisá la apertura de caja antes de cobrar o devolver dinero.'
          using errcode = 'PT409', detail = 'REBU_ORDER_SHIFT_CHANGED';
      end if;
      if start_at is null then
        raise exception 'Abrí la caja antes de cobrar o devolver un pago de pedido.' using errcode = 'P0001';
      end if;
    end if;
    insert into private.register_order_movements(opened_at, order_id, method, amount)
      values(start_at, coalesce(new.id,old.id), change.method, change.amount);
  end loop;
  return null;
end
$$;

create trigger rebu_register_order_payment
after insert or update or delete on public.orders
for each row execute function private.capture_register_order_payment();

-- La apertura viaja con el pedido, incluso al confirmar un pendiente. Se
-- comprueba al mover dinero y no al consultar un reintento ya registrado.
create function public.save_order_for_shift(
  p_expected_opened_at timestamptz, p_product_deposit boolean, p_operation_key text,
  p_action text, p_order_id uuid, p_order jsonb, p_expected_version bigint, p_stock_deltas jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  prior text := current_setting('rebu.expected_order_shift',true);
  result jsonb;
begin
  perform set_config('rebu.expected_order_shift',coalesce(p_expected_opened_at::text,'closed'),true);
  if p_product_deposit then
    result := public.save_product_deposit_once(p_operation_key,p_action,p_order_id,p_order,p_expected_version,p_stock_deltas);
  else
    result := public.save_order_with_points_once(p_operation_key,p_action,p_order_id,p_order,p_expected_version,p_stock_deltas);
  end if;
  perform set_config('rebu.expected_order_shift',coalesce(prior,''),true);
  return result;
end $$;
revoke all on function public.save_order_for_shift(timestamptz,boolean,text,text,uuid,jsonb,bigint,jsonb) from public,anon;
grant execute on function public.save_order_for_shift(timestamptz,boolean,text,text,uuid,jsonb,bigint,jsonb) to authenticated;

-- Serializar también escrituras normales de ventas y gastos con el cierre.
-- Si el turno cambió mientras la sentencia esperaba, no registrar en otro ciclo.
create function private.protect_register_write()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  observed public.register_state%rowtype;
  locked public.register_state%rowtype;
begin
  select * into observed from public.register_state where id = 1;
  select * into locked from public.register_state where id = 1 for share;
  if observed.opened_at is distinct from locked.opened_at or observed.is_open is distinct from locked.is_open then
    raise exception 'Cambió el turno de caja. Actualizá antes de guardar.' using errcode = '40001';
  end if;
  return null;
end
$$;
create trigger rebu_protect_sale_write before insert or update or delete on public.sales
for each statement execute function private.protect_register_write();
create trigger rebu_protect_expense_write before insert or update or delete on public.expenses
for each statement execute function private.protect_register_write();
create trigger rebu_protect_order_write before insert or update or delete on public.orders
for each statement execute function private.protect_register_write();

create function private.register_order_payments(p_expected_opened_at timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor jsonb := private.current_rebu_transaction_actor();
begin
  if not (coalesce(private.rebu_actor_can(actor,'register.manage'),false)
       or coalesce(private.rebu_actor_can(actor,'pos.view'),false)) then
    raise exception 'No tenés permiso para consultar la caja.' using errcode = '42501';
  end if;
  if not exists(select 1 from public.register_state r where r.id = 1 and r.is_open
                and r.opened_at = p_expected_opened_at) then
    raise exception 'La caja cambió de turno. Actualizá antes de cerrar.' using errcode = 'PT409';
  end if;
  return (select coalesce(jsonb_object_agg(method,amount),'{}'::jsonb) from (
    select method,sum(amount) amount from private.register_order_movements
    where opened_at = p_expected_opened_at group by method having sum(amount) <> 0
  ) m);
end $$;

create function public.register_order_payments(p_expected_opened_at timestamptz)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.register_order_payments(p_expected_opened_at)
$$;

-- Impedir que cambiar el fondo inicial de un turno lo convierta en otro.
create function private.preserve_register_opening()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.is_open and new.is_open then
    new.opened_at := old.opened_at;
  elsif new.is_open then
    new.opened_at := clock_timestamp();
  end if;
  return new;
end $$;
create trigger rebu_preserve_opening before update on public.register_state
for each row execute function private.preserve_register_opening();

-- Preservar en privado la lógica anterior de autorización, horario, guardado
-- de informe y cierre atómico. Ambas entradas públicas verifican los importes.
alter function public.close_register_once(timestamptz,jsonb,boolean,text) set schema private;
revoke all on function private.close_register_once(timestamptz,jsonb,boolean,text) from public,anon,authenticated;

create function private.close_register_verified(
  p_expected_opened_at timestamptz, p_closure jsonb, p_save_report boolean, p_last_updated_by text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor jsonb := private.current_rebu_transaction_actor();
  state public.register_state%rowtype;
  end_at timestamptz;
  sale_rows jsonb;
  expense_rows jsonb;
  sale_total numeric;
  expense_total numeric;
  cash_out numeric;
  collected jsonb;
  report jsonb;
begin
  if not coalesce(private.rebu_actor_can(actor,'register.manage'),false) and not (
      coalesce(private.rebu_actor_can(actor,'pos.view'),false) and p_save_report is true
      and coalesce(p_closure->>'type','') = 'Automático') then
    raise exception 'No tenés permiso para cerrar la caja' using errcode='42501';
  end if;
  select * into state from public.register_state where id = 1 for update;
  if not found then raise exception 'No existe el estado de caja'; end if;
  if not state.is_open then return jsonb_build_object('status','already_closed'); end if;
  if state.opened_at is null or state.opened_at is distinct from p_expected_opened_at then
    return jsonb_build_object('status','cycle_changed');
  end if;
  if jsonb_typeof(p_closure) is distinct from 'object' or p_save_report is null
    or jsonb_typeof(p_closure->'transactions_snapshot') is distinct from 'array'
    or jsonb_typeof(p_closure->'expenses_snapshot') is distinct from 'array' then
    raise exception 'Actualizá Rebu para verificar los movimientos del turno.' using errcode='22023';
  end if;

  end_at := clock_timestamp();
  -- Un solo snapshot después de adquirir la apertura. Los importes de pedidos
  -- ya están en el registro de movimientos, no volver a sumarlos al facturar.
  with live_sales as materialized (
    select s.id, s.total::numeric as total, s.payment_method::text as payment_method,
      s.payment_breakdown::jsonb as payment_breakdown, s.order_id
    from public.sales s
    where s.created_at between state.opened_at and end_at
      and coalesce(s.status,'completed') not in ('voided','deleted')
      and coalesce(s.user_name,'') !~* 'test'
      and not exists(select 1 from public.sale_items i where i.sale_id=s.id and i.product_title ~* 'test')
      and not exists(select 1 from public.clients c where c.id=s.client_id and c.name ~* 'test')
  ), live_expenses as materialized (
    select e.id, e.amount::numeric as amount, e.payment_method::text as payment_method,
      e.payment_breakdown::jsonb as payment_breakdown
    from public.expenses e
    where e.created_at between state.opened_at and end_at
      and coalesce(e.description,'') !~* 'test' and coalesce(e.category,'') !~* 'test'
  ), payments as (
    select a.method, a.amount from live_sales s
    cross join lateral private.register_amounts(s.payment_breakdown,s.payment_method,s.total,'sale') a
    where s.order_id is null
      and not exists (
        -- Los pedidos antiguos no siempre tienen order_id en la venta.
        select 1 from public.orders o
        where s.payment_breakdown->0->>'entryId' is not null
          and o.payment_breakdown @> jsonb_build_array(jsonb_build_object('id',s.payment_breakdown->0->>'entryId'))
          and o.paid_total=s.total
      )
    union all
    select method,amount from private.register_order_movements where opened_at = state.opened_at
  ), by_method as (
    select method,sum(amount) amount from payments group by method having sum(amount) <> 0
  )
  select
    (select coalesce(jsonb_object_agg(id::text,total),'{}'::jsonb) from live_sales),
    (select coalesce(jsonb_object_agg(id::text,amount),'{}'::jsonb) from live_expenses),
    (select coalesce(sum(total),0) from live_sales),
    (select coalesce(sum(amount),0) from live_expenses),
    (select coalesce(sum(a.amount),0) from live_expenses e
      cross join lateral private.register_amounts(e.payment_breakdown,e.payment_method,e.amount,'expense') a
      where a.method='Efectivo'),
    (select coalesce(jsonb_object_agg(method,amount),'{}'::jsonb) from by_method)
  into sale_rows, expense_rows, sale_total, expense_total, cash_out, collected;

  -- Comparar también los IDs. Dos equipos pueden tener totales iguales y
  -- movimientos distintos. Si hubo un cambio se vuelve a contar antes de cerrar.
  if (p_closure->>'opening_balance')::numeric is distinct from state.opening_balance
    or (p_closure->>'total_sales')::numeric is distinct from sale_total
    or (p_closure->>'total_expenses')::numeric is distinct from expense_total
    or (p_closure->>'sales_count')::int is distinct from (select count(*) from jsonb_object_keys(sale_rows))
    or p_closure->'payment_methods_summary' is distinct from collected
    or round((p_closure->>'final_balance')::numeric,2) is distinct from
      round(state.opening_balance::numeric + coalesce((collected->>'Efectivo')::numeric,0) - cash_out,2)
    or jsonb_array_length(p_closure->'transactions_snapshot') <> (select count(*) from jsonb_object_keys(sale_rows))
    or jsonb_array_length(p_closure->'expenses_snapshot') <> (select count(*) from jsonb_object_keys(expense_rows))
    or sale_rows is distinct from (select coalesce(jsonb_object_agg(x->>'id',(x->>'total')::numeric),'{}'::jsonb)
      from jsonb_array_elements(p_closure->'transactions_snapshot') x)
    or expense_rows is distinct from (select coalesce(jsonb_object_agg(x->>'id',(x->>'amount')::numeric),'{}'::jsonb)
      from jsonb_array_elements(p_closure->'expenses_snapshot') x)
  then
    return jsonb_build_object('status','movements_changed');
  end if;
  report := p_closure || jsonb_build_object(
    'final_balance', state.opening_balance + coalesce((collected->>'Efectivo')::numeric,0) - cash_out,
    'average_ticket', coalesce(sale_total / nullif((p_closure->>'sales_count')::int,0),0),
    'net_profit', sale_total - coalesce((p_closure->>'total_cost')::numeric,0) - expense_total);
  return private.close_register_once(p_expected_opened_at,report,p_save_report,p_last_updated_by);
end $$;

create function public.close_register_verified(
  p_expected_opened_at timestamptz, p_closure jsonb, p_save_report boolean, p_last_updated_by text
) returns jsonb language sql security invoker set search_path = '' as $$
  select private.close_register_verified(p_expected_opened_at,p_closure,p_save_report,p_last_updated_by)
$$;
create function public.close_register_once(
  p_expected_opened_at timestamptz, p_closure jsonb, p_save_report boolean, p_last_updated_by text
) returns jsonb language sql security invoker set search_path = '' as $$
  select private.close_register_verified(p_expected_opened_at,p_closure,p_save_report,p_last_updated_by)
$$;

revoke all on function private.register_amounts(jsonb,text,numeric,text),
  private.capture_register_order_payment(),private.protect_register_write(), private.preserve_register_opening()
  from public,anon,authenticated;
revoke all on function private.register_order_payments(timestamptz), public.register_order_payments(timestamptz),
  private.close_register_verified(timestamptz,jsonb,boolean,text),
  public.close_register_verified(timestamptz,jsonb,boolean,text),
  public.close_register_once(timestamptz,jsonb,boolean,text) from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.register_order_payments(timestamptz), public.register_order_payments(timestamptz),
  private.close_register_verified(timestamptz,jsonb,boolean,text),
  public.close_register_verified(timestamptz,jsonb,boolean,text),
  public.close_register_once(timestamptz,jsonb,boolean,text) to authenticated;
notify pgrst,'reload schema';
commit;
