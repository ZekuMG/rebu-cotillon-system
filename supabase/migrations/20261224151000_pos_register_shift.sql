-- La fecha de creación de la venta sigue siendo del servidor. La hora
-- declarada por el dispositivo queda separada para auditar cobros diferidos.
begin;

alter table private.rebu_operations
  add column if not exists pos_register_opened_at timestamptz,
  add column if not exists pos_captured_at timestamptz;

create or replace function private.register_pos_sale_for_shift(
  p_operation_key text, p_expected_opened_at timestamptz, p_captured_at timestamptz,
  p_sale jsonb, p_items jsonb, p_stock_deltas jsonb, p_client_points jsonb
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  operation_id text := nullif(trim(p_operation_key), '');
  register_open boolean;
  register_start timestamptz;
  previous_action text;
  receipt jsonb;
begin
  perform private.require_rebu_permission(private.current_rebu_transaction_actor(), 'pos.view');
  if operation_id is null or length(operation_id) > 180 then
    raise exception 'Clave de cobro inválida.' using errcode = '22023';
  end if;

  -- El cierre usa FOR UPDATE sobre esta misma fila. La venta ve una apertura
  -- estable hasta terminar, aunque otra PC solicite el cierre en paralelo.
  select r.is_open, r.opened_at into register_open, register_start
    from public.register_state r where r.id = 1 for share;
  perform pg_advisory_xact_lock(hashtext(operation_id));
  select op.action, op.result into previous_action, receipt
    from private.rebu_operations op where op.operation_key = operation_id;
  if found then
    if previous_action <> 'pos_sale' then
      raise exception 'Esta clave corresponde a otra operación.' using errcode = '22023';
    end if;
    -- Solo recuperar el comprobante. No descontar stock ni puntos otra vez,
    -- incluso si la venta original se hizo antes de actualizar la aplicación.
    return receipt || jsonb_build_object('_duplicate', true);
  end if;

  if p_expected_opened_at is null or not isfinite(p_expected_opened_at)
      or p_captured_at is null or not isfinite(p_captured_at) then
    raise exception 'Faltan los datos del turno original. No se registró la venta. Revisá el cobro antes de volver a cargarlo.'
      using errcode = 'PT409', detail = 'REBU_POS_SHIFT_NOT_RECORDED';
  end if;
  -- La apertura, no el día de calendario, identifica el turno. Un turno
  -- abierto durante la noche puede confirmar sus operaciones tras medianoche.
  if register_open is not true or register_start is distinct from p_expected_opened_at then
    raise exception 'La caja se cerró o cambió de turno. No se registró la venta. Revisá el cobro antes de volver a cargarlo.'
      using errcode = 'PT409', detail = 'REBU_POS_SHIFT_NOT_RECORDED';
  end if;

  -- Conserva la validación de usuario, la imputación del vendedor, los puntos
  -- y la misma clave idempotente del registro transaccional ya instalado.
  receipt := public.register_sale_transaction(
    p_sale, p_items, p_stock_deltas, p_client_points, operation_id
  );
  update private.rebu_operations
     set pos_register_opened_at = register_start, pos_captured_at = p_captured_at
   where operation_key = operation_id and action = 'pos_sale';
  if not found then
    raise exception 'No se pudo verificar el registro del cobro.' using errcode = 'P0001';
  end if;
  return receipt;
end;
$$;

create or replace function public.register_pos_sale_for_shift(
  p_operation_key text, p_expected_opened_at timestamptz, p_captured_at timestamptz,
  p_sale jsonb, p_items jsonb, p_stock_deltas jsonb, p_client_points jsonb
) returns jsonb language sql security invoker set search_path = ''
as $$
  select private.register_pos_sale_for_shift(
    p_operation_key, p_expected_opened_at, p_captured_at, p_sale, p_items, p_stock_deltas, p_client_points
  );
$$;

revoke all on function
  private.register_pos_sale_for_shift(text,timestamptz,timestamptz,jsonb,jsonb,jsonb,jsonb),
  public.register_pos_sale_for_shift(text,timestamptz,timestamptz,jsonb,jsonb,jsonb,jsonb)
  from public, anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function
  private.register_pos_sale_for_shift(text,timestamptz,timestamptz,jsonb,jsonb,jsonb,jsonb),
  public.register_pos_sale_for_shift(text,timestamptz,timestamptz,jsonb,jsonb,jsonb,jsonb)
  to authenticated;

notify pgrst, 'reload schema';
commit;
