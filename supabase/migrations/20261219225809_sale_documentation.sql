begin;

-- Los comprobantes pequeños se guardan junto con la nota en una sola
-- transacción. Ninguna consulta de ventas, logs o snapshots lleva los bytes.
create table if not exists private.sale_documentation (
  sale_id bigint primary key references public.sales(id) on delete cascade,
  note text not null check (char_length(note) <= 2000),
  revision integer not null,
  updated_by uuid not null,
  updated_at timestamptz not null default now()
);
create table if not exists private.sale_attachments (
  id uuid primary key default gen_random_uuid(),
  sale_id bigint not null references private.sale_documentation(sale_id) on delete cascade,
  name text not null check (char_length(name) between 1 and 180),
  content bytea not null check (octet_length(content) between 1 and 8388608),
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists sale_attachments_by_sale on private.sale_attachments(sale_id, created_at);
alter table private.sale_documentation enable row level security;
alter table private.sale_attachments enable row level security;
revoke all on private.sale_documentation, private.sale_attachments from public, anon, authenticated;

-- Indicador del clip para una página del historial, sin nombres ni notas.
create or replace function private.sale_documentation_ids(p_sale_ids bigint[])
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_rebu_permission(private.current_rebu_transaction_actor(), 'history.view');
  return (
    select coalesce(jsonb_agg(d.sale_id), '[]'::jsonb)
    from private.sale_documentation d join public.sales s on s.id = d.sale_id
    where d.sale_id = any(p_sale_ids) and s.status is distinct from 'deleted'
      and (d.note <> '' or exists (select 1 from private.sale_attachments a where a.sale_id = d.sale_id))
  );
end;
$$;

create or replace function private.get_sale_documentation(p_sale_id bigint)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor jsonb := private.current_rebu_transaction_actor();
  result jsonb;
begin
  perform private.require_rebu_permission(actor, 'history.view');
  select jsonb_build_object(
    'editable', coalesce(s.status, 'completed') = 'completed' and private.rebu_actor_can(actor, 'history.editSale'),
    'revision', coalesce(d.revision, 0), 'note', coalesce(d.note, ''),
    'files', coalesce((select jsonb_agg(jsonb_build_object(
      'id', a.id, 'name', a.name, 'size', octet_length(a.content)
    ) order by a.created_at, a.id) from private.sale_attachments a where a.sale_id = s.id), '[]'::jsonb)
  ) into result
  from public.sales s left join private.sale_documentation d on d.sale_id = s.id
  where s.id = p_sale_id and s.status is distinct from 'deleted';
  if not found then raise exception 'Venta no disponible' using errcode = 'P0002'; end if;
  return result;
end;
$$;

create or replace function private.download_sale_attachment(p_sale_id bigint, p_file_id uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  result text;
begin
  perform private.require_rebu_permission(private.current_rebu_transaction_actor(), 'history.view');
  select replace(encode(a.content, 'base64'), E'\n', '') into result
  from private.sale_attachments a join public.sales s on s.id = a.sale_id
  where a.id = p_file_id and a.sale_id = p_sale_id and s.status is distinct from 'deleted';
  if not found then raise exception 'Adjunto no disponible' using errcode = 'P0002'; end if;
  return result;
end;
$$;

create or replace function private.save_sale_documentation(
  p_sale_id bigint, p_revision integer, p_note text, p_remove_ids uuid[], p_files jsonb
) returns integer language plpgsql security definer set search_path = '' as $$
declare
  actor jsonb := private.current_rebu_transaction_actor();
  current_revision integer;
  file_count integer;
  total_bytes bigint;
  entry jsonb;
  filename text;
  bytes bytea;
begin
  perform private.require_rebu_permission(actor, 'history.view');
  perform private.require_rebu_permission(actor, 'history.editSale');
  if p_note is null or char_length(p_note) > 2000 or jsonb_typeof(p_files) is distinct from 'array'
    or p_remove_ids is null or cardinality(p_remove_ids) > 5 then
    raise exception 'Datos de documentación inválidos' using errcode = '22023';
  end if;

  -- Serializa también el primer guardado y las anulaciones concurrentes.
  perform 1 from public.sales where id = p_sale_id and coalesce(status, 'completed') = 'completed' for update;
  if not found then raise exception 'Venta no editable' using errcode = 'P0002'; end if;
  select revision into current_revision from private.sale_documentation where sale_id = p_sale_id;
  if coalesce(current_revision, 0) is distinct from p_revision then
    -- Una revisión obsoleta requiere volver a leer la venta. PostgREST puede
    -- reintentar automáticamente un fallo de serialización (40001).
    raise exception 'La documentación cambió en otra caja' using errcode = 'PT409';
  end if;

  -- Incluso al vaciar la documentación se conserva la revisión para evitar
  -- que un borrador viejo vuelva a insertar archivos ya quitados.
  insert into private.sale_documentation(sale_id, note, revision, updated_by)
    values (p_sale_id, p_note, p_revision + 1, (actor->>'id')::uuid)
    on conflict (sale_id) do update set note = excluded.note, revision = excluded.revision,
      updated_by = excluded.updated_by, updated_at = now();
  delete from private.sale_attachments where sale_id = p_sale_id and id = any(p_remove_ids);
  select count(*), coalesce(sum(octet_length(content)), 0) into file_count, total_bytes
    from private.sale_attachments where sale_id = p_sale_id;
  if file_count + jsonb_array_length(p_files) > 5 then
    raise exception 'Máximo 5 archivos por venta' using errcode = '22023';
  end if;

  for entry in select value from jsonb_array_elements(p_files) loop
    filename := entry->>'name';
    if filename is null or char_length(filename) not between 1 and 180
      or filename ~ '[[:cntrl:]/\\:*?"<>|]' or filename ~ U&'[\202A-\202E\2066-\2069]'
      or jsonb_typeof(entry->'content') is distinct from 'string'
      or length(entry->>'content') > 11184812 then
      raise exception 'Adjunto inválido' using errcode = '22023';
    end if;
    bytes := decode(entry->>'content', 'base64');
    total_bytes := total_bytes + octet_length(bytes);
    if total_bytes > 8388608 then
      raise exception 'Máximo 8 MB por venta' using errcode = '22023';
    end if;
    if not (
      (filename ~* '\.pdf$' and substring(bytes from 1 for 5) = decode('255044462d','hex')) or
      (filename ~* '\.jpe?g$' and substring(bytes from 1 for 3) = decode('ffd8ff','hex')) or
      (filename ~* '\.png$' and substring(bytes from 1 for 8) = decode('89504e470d0a1a0a','hex')) or
      (filename ~* '\.webp$' and substring(bytes from 1 for 4) = decode('52494646','hex')
        and substring(bytes from 9 for 4) = decode('57454250','hex'))
    ) then raise exception 'Formato de archivo inválido' using errcode = '22023'; end if;
    insert into private.sale_attachments(sale_id, name, content) values (p_sale_id, filename, bytes);
  end loop;
  return p_revision + 1;
end;
$$;

create or replace function public.sale_documentation_ids(p_sale_ids bigint[]) returns jsonb
  language sql stable security invoker set search_path = '' as $$ select private.sale_documentation_ids(p_sale_ids); $$;
create or replace function public.get_sale_documentation(p_sale_id bigint) returns jsonb
  language sql stable security invoker set search_path = '' as $$ select private.get_sale_documentation(p_sale_id); $$;
create or replace function public.download_sale_attachment(p_sale_id bigint, p_file_id uuid) returns text
  language sql stable security invoker set search_path = '' as $$ select private.download_sale_attachment(p_sale_id, p_file_id); $$;
create or replace function public.save_sale_documentation(
  p_sale_id bigint, p_revision integer, p_note text, p_remove_ids uuid[], p_files jsonb
) returns integer language sql security invoker set search_path = '' as $$
  select private.save_sale_documentation(p_sale_id, p_revision, p_note, p_remove_ids, p_files);
$$;

revoke all on function private.sale_documentation_ids(bigint[]), public.sale_documentation_ids(bigint[]),
  private.get_sale_documentation(bigint), public.get_sale_documentation(bigint),
  private.download_sale_attachment(bigint,uuid), public.download_sale_attachment(bigint,uuid),
  private.save_sale_documentation(bigint,integer,text,uuid[],jsonb), public.save_sale_documentation(bigint,integer,text,uuid[],jsonb)
  from public, anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function private.sale_documentation_ids(bigint[]), public.sale_documentation_ids(bigint[]),
  private.get_sale_documentation(bigint), public.get_sale_documentation(bigint),
  private.download_sale_attachment(bigint,uuid), public.download_sale_attachment(bigint,uuid),
  private.save_sale_documentation(bigint,integer,text,uuid[],jsonb), public.save_sale_documentation(bigint,integer,text,uuid[],jsonb)
  to authenticated;

notify pgrst, 'reload schema';
commit;
