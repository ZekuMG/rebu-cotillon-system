begin;

-- A new revision is independent of the clock on the till and of timestamp
-- precision. It also changes on writes by older clients and point transactions.
alter table public.clients add column if not exists edit_revision uuid not null default gen_random_uuid();
alter table public.expenses add column if not exists edit_revision uuid not null default gen_random_uuid();

create or replace function private.rotate_edit_revision()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  new.edit_revision := gen_random_uuid();
  return new;
end;
$$;
revoke all on function private.rotate_edit_revision() from public, anon, authenticated;

drop trigger if exists rebu_rotate_edit_revision on public.clients;
create trigger rebu_rotate_edit_revision before insert or update on public.clients
  for each row execute function private.rotate_edit_revision();
drop trigger if exists rebu_rotate_edit_revision on public.expenses;
create trigger rebu_rotate_edit_revision before insert or update on public.expenses
  for each row execute function private.rotate_edit_revision();

-- Expenses use a single UPDATE filtered by id and edit_revision, under the
-- existing RLS policies. A member edit may also require an entry in the points
-- ledger, so revision check, profile change and adjustment share a transaction.
create or replace function private.update_client_if_current(
  p_client_id bigint, p_revision uuid, p_patch jsonb, p_points bigint
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor jsonb := private.current_rebu_transaction_actor();
  current_client public.clients%rowtype;
  changes public.clients%rowtype;
  adjustment jsonb;
  deactivate boolean := p_patch ? 'is_active';
begin
  perform private.require_rebu_permission(actor, case when deactivate then 'clients.delete' else 'clients.edit' end);
  if not private.rebu_current_has_any(array['clients.view','pos.view','orders.view']) then
    raise exception 'No tenés permiso para consultar este socio.' using errcode = '42501';
  end if;
  if p_client_id is null or p_revision is null or jsonb_typeof(p_patch) is distinct from 'object'
    or p_patch - array['name','member_number','dni','phone','email','birth_date','extraInfo','social_connections','is_active'] <> '{}'::jsonb
    or (deactivate and (p_patch <> '{"is_active":false}'::jsonb or p_points is not null))
    or (p_patch = '{}'::jsonb and p_points is null)
    or p_points < 0
  then
    raise exception 'Datos de edición de socio inválidos.' using errcode = '22023';
  end if;

  select * into current_client from public.clients
    where id = p_client_id and edit_revision = p_revision and is_active is distinct from false
    for update;
  if not found then
    raise exception 'La ficha cambió o ya no está disponible.' using errcode = 'PT409';
  end if;

  -- jsonb_populate_record preserves every field omitted by a partial editor.
  -- Only the fields below can be written. Points always go through the ledger.
  if deactivate then
    update public.clients set is_active = false where id = p_client_id returning * into current_client;
  elsif p_patch <> '{}'::jsonb then
    changes := jsonb_populate_record(current_client, p_patch);
    update public.clients set
      name = changes.name, member_number = changes.member_number, dni = changes.dni,
      phone = changes.phone, email = changes.email, birth_date = changes.birth_date,
      "extraInfo" = changes."extraInfo", social_connections = changes.social_connections
    where id = p_client_id returning * into current_client;
  end if;

  if p_points is not null and p_points <> coalesce(current_client.points, 0) then
    adjustment := public.adjust_member_points_once(
      'member:guarded:' || p_client_id || ':' || p_revision,
      p_client_id, p_points - coalesce(current_client.points, 0)::bigint,
      'Ajuste manual: ' || coalesce(current_client.points, 0) || ' a ' || p_points,
      'manual_adjustment', now()
    );
    select * into strict current_client from public.clients where id = p_client_id;
    if adjustment->>'_duplicate' = 'true' or current_client.points is distinct from p_points then
      raise exception 'No se pudo validar el saldo actualizado.' using errcode = 'PT409';
    end if;
  end if;

  return jsonb_build_object(
    'id', current_client.id, 'edit_revision', current_client.edit_revision,
    'name', current_client.name, 'member_number', current_client.member_number,
    'birth_date', current_client.birth_date, 'dni', current_client.dni,
    'phone', current_client.phone, 'email', current_client.email,
    'extraInfo', current_client."extraInfo", 'social_connections', current_client.social_connections,
    'points', current_client.points, 'is_active', current_client.is_active, 'created_at', current_client.created_at
  );
end;
$$;

create or replace function public.update_client_if_current(
  p_client_id bigint, p_revision uuid, p_patch jsonb, p_points bigint default null
)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.update_client_if_current(p_client_id, p_revision, p_patch, p_points);
$$;

revoke all on function private.update_client_if_current(bigint,uuid,jsonb,bigint),
  public.update_client_if_current(bigint,uuid,jsonb,bigint) from public, anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function private.update_client_if_current(bigint,uuid,jsonb,bigint),
  public.update_client_if_current(bigint,uuid,jsonb,bigint) to authenticated;

notify pgrst, 'reload schema';
commit;
