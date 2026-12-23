begin;

-- The shopping app is an independent client of Rebu Auth. These tables are
-- deliberately outside the Data API; all writes derive their actor server-side.
create table private.rebu_purchase_access (
  user_id uuid primary key references public.app_users(id),
  can_view boolean not null default true,
  can_plan boolean not null default false,
  can_buy boolean not null default false,
  can_manage boolean not null default false,
  can_import boolean not null default false
);
create table private.rebu_purchase_boards (
  id uuid primary key default gen_random_uuid(),
  source_key text not null unique,
  title text not null default 'Casa Alberto',
  revision bigint not null default 0,
  status text not null default 'draft' check (status in ('draft','active')),
  trip_id uuid,
  buyer_id uuid references public.app_users(id),
  items jsonb not null default '{}',
  proposals jsonb not null default '{}',
  source_items jsonb not null default '{}',
  source_hash text,
  source_captured_at timestamptz,
  source_seen_at timestamptz,
  refresh_requested_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((status='active') = (trip_id is not null and buyer_id is not null))
);
create table private.rebu_purchase_operations (
  id uuid primary key,
  actor_id uuid not null references public.app_users(id),
  board_id uuid not null references private.rebu_purchase_boards(id),
  request jsonb not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);
create table private.rebu_purchase_history (
  id uuid primary key,
  board_id uuid not null references private.rebu_purchase_boards(id),
  buyer_id uuid not null references public.app_users(id),
  buyer_name text not null,
  title text not null,
  items jsonb not null,
  paid_total bigint not null check (paid_total >= 0),
  adjustments jsonb not null default '[]',
  note text not null default '',
  carried_ids jsonb not null default '[]',
  finished_at timestamptz not null default now()
);
create index rebu_purchase_history_finished on private.rebu_purchase_history(finished_at desc,id);
create index rebu_purchase_operations_actor on private.rebu_purchase_operations(actor_id,created_at desc);
alter table private.rebu_purchase_access enable row level security;
alter table private.rebu_purchase_boards enable row level security;
alter table private.rebu_purchase_operations enable row level security;
alter table private.rebu_purchase_history enable row level security;
revoke all on private.rebu_purchase_access, private.rebu_purchase_boards,
  private.rebu_purchase_operations, private.rebu_purchase_history from public,anon,authenticated;

-- Initial assignments use the existing identities, not name-based authorization.
-- Owners administer this module; Ramiro buys; Sol plans. The management screen
-- can change these capabilities without changing code or desktop permissions.
insert into private.rebu_purchase_access(user_id,can_view,can_plan,can_buy,can_manage,can_import)
select id,true,
  id='5484fba1-a9fd-42f9-b718-d7abfe812c18'::uuid,
  id='7ad5634d-7680-4688-bbb1-2676ba1699a6'::uuid,
  role in ('owner','system'),
  role in ('owner','system') or id='5484fba1-a9fd-42f9-b718-d7abfe812c18'::uuid
from public.app_users where is_active is true and auth_user_id is not null;
insert into private.rebu_purchase_boards(source_key) values('casa_alberto');

create function private.rebu_purchase_actor()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor jsonb; rights private.rebu_purchase_access;
begin
  if (select auth.uid()) is null then raise exception 'Ingresá con tu usuario de Rebu.' using errcode='42501'; end if;
  actor := private.current_rebu_transaction_actor();
  select * into rights from private.rebu_purchase_access where user_id=(actor->>'id')::uuid;
  if not found or not rights.can_view then raise exception 'Tu usuario no tiene acceso a Compras.' using errcode='42501'; end if;
  return actor || jsonb_build_object('can_view',rights.can_view,'can_plan',rights.can_plan,
    'can_buy',rights.can_buy,'can_manage',rights.can_manage,'can_import',rights.can_import);
end; $$;

create function private.rebu_purchase_can(p_capability text)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin return coalesce((private.rebu_purchase_actor()->>p_capability)::boolean,false);
exception when insufficient_privilege then return false;
end; $$;

create function private.rebu_purchase_profile()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor jsonb; members jsonb;
begin
  actor:=private.rebu_purchase_actor();
  if (actor->>'can_manage')::boolean then
    select coalesce(jsonb_agg(jsonb_build_object('id',u.id,'display_name',u.display_name,
      'can_view',coalesce(a.can_view,false),'can_plan',coalesce(a.can_plan,false),
      'can_buy',coalesce(a.can_buy,false),'can_manage',coalesce(a.can_manage,false),
      'can_import',coalesce(a.can_import,false)) order by u.display_name),'[]') into members
    from public.app_users u left join private.rebu_purchase_access a on a.user_id=u.id
    where u.is_active is true and u.auth_user_id is not null;
  end if;
  return (actor-'permissions_override') || jsonb_build_object('members',coalesce(members,'[]'));
end; $$;

create function private.rebu_purchase_state(p_board_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor jsonb; board jsonb;
begin
  actor:=private.rebu_purchase_actor();
  select to_jsonb(b) || jsonb_build_object('buyer_name',u.display_name) into board
  from private.rebu_purchase_boards b left join public.app_users u on u.id=b.buyer_id
  where (p_board_id is null and b.source_key='casa_alberto') or b.id=p_board_id;
  if board is null then raise exception 'La lista no existe.' using errcode='P0002'; end if;
  return jsonb_build_object('profile',actor-'permissions_override','board',board);
end; $$;

create function private.rebu_purchase_history(p_id uuid,p_before timestamptz,p_board_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  perform private.rebu_purchase_actor();
  if p_id is not null then
    select to_jsonb(h) into result from private.rebu_purchase_history h where id=p_id and (p_board_id is null or board_id=p_board_id);
    if result is null then raise exception 'La compra no existe.' using errcode='P0002'; end if;
    return result;
  end if;
  select coalesce(jsonb_agg(to_jsonb(h) order by h.finished_at desc),'[]') into result from (
    select id,title,buyer_name,paid_total,finished_at,jsonb_object_length_safe.items_count
    from private.rebu_purchase_history h
    cross join lateral (select count(*) as items_count from jsonb_object_keys(h.items)) jsonb_object_length_safe
    where (p_before is null or h.finished_at<p_before) and (p_board_id is null or h.board_id=p_board_id)
    order by h.finished_at desc,id limit 30
  ) h;
  return result;
end; $$;

-- Canonical planning fields. Prices are integer centavos, quantities are supplier
-- presentations. Neither the browser nor the source may assign progress/version.
create function private.rebu_purchase_item(p jsonb)
returns jsonb language plpgsql immutable set search_path='' as $$
declare result jsonb;
begin
  if jsonb_typeof(p) is distinct from 'object' or coalesce(p->>'id','') !~ '^[A-Za-z0-9:_-]{1,120}$'
    or length(trim(coalesce(p->>'title','')))=0 or length(p->>'title')>500
    or jsonb_typeof(p->'quantity') is distinct from 'number'
    or jsonb_typeof(p->'price') is distinct from 'number'
    or length(coalesce(p->>'presentation',''))>300 or length(coalesce(p->>'code',''))>120
    or length(coalesce(p->>'image_url',''))>2000 or length(coalesce(p->>'photo_path',''))>300 then
    raise exception 'Revisá nombre, presentación, cantidad y precio del producto.' using errcode='22023';
  end if;
  if (p->>'quantity')::numeric<=0 or (p->>'quantity')::numeric>1000000
    or (p->>'price')::numeric<0 or (p->>'price')::numeric>100000000000
    or (p->>'price')::numeric<>trunc((p->>'price')::numeric) then
    raise exception 'La cantidad o el precio están fuera de rango.' using errcode='22023';
  end if;
  if coalesce(p->>'image_url','')<>'' and (p->>'image_url') !~ '^https://[^[:space:]]+$' then
    raise exception 'La imagen debe usar un enlace HTTPS.' using errcode='22023';
  end if;
  if p->>'pack_size' is not null then
    if jsonb_typeof(p->'pack_size') is distinct from 'number' then raise exception 'La presentación no es válida.' using errcode='22023'; end if;
    if (p->>'pack_size')::numeric<=0 or (p->>'pack_size')::numeric>1000000 then raise exception 'La presentación no es válida.' using errcode='22023'; end if;
  end if;
  result:=jsonb_build_object('id',p->>'id','title',trim(p->>'title'),'code',coalesce(p->>'code',''),
    'quantity',(p->>'quantity')::numeric,'price',(p->>'price')::bigint,
    'presentation',coalesce(p->>'presentation',''),'pack_size',p->'pack_size',
    'image_url',coalesce(p->>'image_url',''),'photo_path',coalesce(p->>'photo_path',''),
    'replaces_id',p->>'replaces_id');
  return result;
end; $$;

create function private.rebu_purchase_merge_item(p_old jsonb,p_new jsonb)
returns jsonb language sql immutable set search_path='' as $$
  select p_new || jsonb_build_object('plan_version',coalesce((p_old->>'plan_version')::bigint,0)+1,
    'progress',coalesce(p_old->'progress',jsonb_build_object('version',0,'quantity',0,'price',null,'status','pending','note','')));
$$;

create function private.rebu_purchase_act(p_operation_id uuid,p_board_id uuid,p_action text,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor jsonb; board private.rebu_purchase_boards; previous private.rebu_purchase_operations;
  request jsonb; result jsonb:='{}'; k text; entry jsonb; old jsonb; item jsonb; proposal jsonb;
  source jsonb:='{}'; next_items jsonb:='{}'; next_proposals jsonb; captured timestamptz;
  proposal_id text; permission boolean; expected bigint; actual bigint; selected jsonb;
  rights private.rebu_purchase_access; carry jsonb:='{}'; remaining numeric; paid bigint;
begin
  actor:=private.rebu_purchase_actor();
  if p_operation_id is null or p_board_id is null or p_action is null or p_payload is null
    or jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>2000000 then
    raise exception 'La operación no es válida.' using errcode='22023';
  end if;
  if p_payload->>'actor_auth_id' is distinct from (select auth.uid())::text then
    raise exception 'La operación pertenece a otra sesión. Volvé a ingresar con el usuario que la guardó.' using errcode='42501';
  end if;
  request:=jsonb_build_object('action',p_action,'payload',p_payload);
  perform pg_advisory_xact_lock(hashtextextended(p_operation_id::text,0));
  select * into previous from private.rebu_purchase_operations where id=p_operation_id;
  if found then
    if previous.actor_id<>(actor->>'id')::uuid or previous.board_id<>p_board_id or previous.request<>request then
      raise exception 'Esta operación ya se usó con otros datos.' using errcode='22023';
    end if;
    return private.rebu_purchase_state(p_board_id) || jsonb_build_object('operation',previous.result,'replayed',true);
  end if;
  select * into board from private.rebu_purchase_boards where id=p_board_id for update;
  if not found then raise exception 'La lista no existe.' using errcode='P0002'; end if;
  if p_action in ('progress','decide','finish') then
    if not (actor->>'can_buy')::boolean or board.status<>'active' or board.buyer_id<>(actor->>'id')::uuid then
      raise exception 'Solo la persona a cargo puede registrar esta compra.' using errcode='42501';
    end if;
    if (p_payload->>'trip_id')::uuid is distinct from board.trip_id then
      raise exception 'Esta operación corresponde a otra compra. Conservamos tus datos para revisarlos.' using errcode='40001';
    end if;
  end if;

  if p_action='source_snapshot' then
    if not (actor->>'can_import')::boolean then raise exception 'Tu usuario no puede conectar el carrito de origen.' using errcode='42501'; end if;
    if jsonb_typeof(p_payload->'items') is distinct from 'array' or jsonb_array_length(p_payload->'items')>1000
      or coalesce((p_payload->>'verified_cart')::boolean,false) is not true then
      raise exception 'No se pudo verificar el carrito de Casa Alberto.' using errcode='22023';
    end if;
    captured:=(p_payload->>'captured_at')::timestamptz;
    if captured is null or captured>now()+interval '5 minutes' then raise exception 'La fecha del carrito no es válida.' using errcode='22023'; end if;
    if board.source_captured_at is null or captured>board.source_captured_at then
      for entry in select value from jsonb_array_elements(p_payload->'items') loop
        item:=private.rebu_purchase_item(entry); k:=item->>'id';
        if k !~ '^ca:[A-Za-z0-9_-]+$' or source ? k then raise exception 'El carrito contiene referencias repetidas o inválidas.' using errcode='22023'; end if;
        source:=source || jsonb_build_object(k,item);
      end loop;
      if md5(source::text) is distinct from board.source_hash then
        for k in select key from jsonb_each(board.source_items || source) loop
          if (board.source_items->k) is not distinct from (source->k) then continue; end if;
          item:=source->k; old:=board.items->k;
          if item is null and old is null then continue; end if;
          if board.status='draft' then
            if item is null then board.items:=board.items-k;
            else
              if old->>'carry_quantity' is not null then item:=item || jsonb_build_object('quantity',greatest((old->>'carry_quantity')::numeric,(item->>'quantity')::numeric)); end if;
              board.items:=board.items || jsonb_build_object(k,private.rebu_purchase_merge_item(old,item)
                || case when old->>'carry_quantity' is not null then jsonb_build_object('carry_quantity',old->'carry_quantity') else '{}'::jsonb end);
            end if;
          else
            -- Replace obsolete snapshots from the same origin, preserving app proposals.
            select coalesce(jsonb_object_agg(key,value),'{}') into next_proposals from jsonb_each(board.proposals)
              where not (value->>'item_id'=k and value->>'origin'='casa_alberto');
            if (old-'plan_version'-'progress'-'removed'-'carry_quantity') is not distinct from item then
              board.proposals:=next_proposals; continue;
            end if;
            proposal_id:=gen_random_uuid()::text;
            board.proposals:=next_proposals || jsonb_build_object(proposal_id,jsonb_build_object(
              'id',proposal_id,'item_id',k,'item',item,'origin','casa_alberto','author','Casa Alberto',
              'base_version',coalesce((old->>'plan_version')::bigint,0),'created_at',now()));
          end if;
        end loop;
        board.source_items:=source; board.source_hash:=md5(source::text);
      end if;
      board.source_captured_at:=captured; board.source_seen_at:=now();
    end if;
  elsif p_action='plan' then
    permission:=(actor->>'can_plan')::boolean or (actor->>'can_manage')::boolean
      or ((actor->>'can_buy')::boolean and (board.status='draft' or board.buyer_id=(actor->>'id')::uuid));
    if not permission then raise exception 'Tu usuario no puede editar la planificación.' using errcode='42501'; end if;
    if (p_payload->>'trip_id')::uuid is distinct from board.trip_id then raise exception 'La compra cambió. Revisá la lista antes de proponer cambios.' using errcode='40001'; end if;
    k:=p_payload->>'item_id'; old:=board.items->k;
    expected:=(p_payload->>'expected_plan_version')::bigint;
    if expected is null or expected<>coalesce((old->>'plan_version')::bigint,0) then
      raise exception 'El producto cambió. Revisá la versión actual antes de proponerlo.' using errcode='40001';
    end if;
    if coalesce((p_payload->>'remove')::boolean,false) then
      if old is null then raise exception 'El producto ya no está en la lista.' using errcode='P0002'; end if;
      item:=null;
    else
      item:=private.rebu_purchase_item(p_payload->'item');
      if item->>'id' is distinct from k then raise exception 'La referencia del producto no coincide.' using errcode='22023'; end if;
      if old is null and k !~ '^manual:[0-9a-f-]{36}$' then raise exception 'Los agregados manuales necesitan su propia referencia.' using errcode='22023'; end if;
    end if;
    if board.status='draft' or (board.buyer_id=(actor->>'id')::uuid and (actor->>'can_buy')::boolean and coalesce((p_payload->>'accept_own')::boolean,false)) then
      if item is null and coalesce((old->'progress'->>'quantity')::numeric,0)>0 then
        board.items:=jsonb_set(board.items,array[k],old || jsonb_build_object('quantity',0,'removed',true,'plan_version',(old->>'plan_version')::bigint+1));
      elsif item is null then board.items:=board.items-k;
      else board.items:=board.items || jsonb_build_object(k,private.rebu_purchase_merge_item(old,item)); end if;
    else
      proposal_id:=gen_random_uuid()::text;
      board.proposals:=board.proposals || jsonb_build_object(proposal_id,jsonb_build_object(
        'id',proposal_id,'item_id',k,'item',item,'origin','app','author',actor->>'display_name',
        'base_version',coalesce((old->>'plan_version')::bigint,0),'created_at',now()));
      result:=jsonb_build_object('proposal_id',proposal_id);
    end if;
  elsif p_action='start' then
    if not (actor->>'can_buy')::boolean then raise exception 'Tu usuario no tiene permiso para realizar compras.' using errcode='42501'; end if;
    if board.status<>'draft' then raise exception 'La compra ya tiene una persona a cargo.' using errcode='40001'; end if;
    if (p_payload->>'expected_revision')::bigint is distinct from board.revision then raise exception 'La lista cambió. Revisala antes de comenzar.' using errcode='40001'; end if;
    if board.items='{}'::jsonb then raise exception 'La lista está vacía.' using errcode='22023'; end if;
    select coalesce(jsonb_object_agg(key,value-'carry_quantity'),'{}') into board.items from jsonb_each(board.items);
    board.status:='active'; board.buyer_id:=(actor->>'id')::uuid; board.trip_id:=gen_random_uuid();
  elsif p_action='progress' then
    k:=p_payload->>'item_id'; old:=board.items->k;
    if old is null then raise exception 'El producto no está en la lista.' using errcode='P0002'; end if;
    if (p_payload->>'expected_progress_version')::bigint is distinct from (old->'progress'->>'version')::bigint then
      raise exception 'Este producto se registró desde otro celular. Revisá ambos cambios.' using errcode='40001';
    end if;
    entry:=p_payload->'progress';
    if jsonb_typeof(entry->'quantity') is distinct from 'number'
      or entry->>'status' not in ('pending','bought','partial','missing') or entry->>'status' is null
      or length(coalesce(entry->>'note',''))>1000
      or (entry->>'price' is not null and jsonb_typeof(entry->'price') is distinct from 'number') then
      raise exception 'Revisá la cantidad comprada, el precio y la nota.' using errcode='22023';
    end if;
    if (entry->>'quantity')::numeric<0 or (entry->>'quantity')::numeric>1000000
      or (entry->>'price')::numeric<0 or (entry->>'price')::numeric>100000000000
      or (entry->>'price')::numeric<>trunc((entry->>'price')::numeric) then
      raise exception 'La cantidad o el precio están fuera de rango.' using errcode='22023';
    end if;
    if (entry->>'status' in ('pending','missing') and (entry->>'quantity')::numeric<>0)
      or (entry->>'status' in ('bought','partial') and (entry->>'quantity')::numeric<=0) then
      raise exception 'El estado no coincide con la cantidad comprada.' using errcode='22023';
    end if;
    entry:=jsonb_build_object('version',(old->'progress'->>'version')::bigint+1,
      'quantity',(entry->>'quantity')::numeric,'status',entry->>'status','price',entry->'price','note',coalesce(entry->>'note',''));
    board.items:=jsonb_set(board.items,array[k,'progress'],entry);
  elsif p_action='decide' then
    proposal_id:=p_payload->>'proposal_id'; proposal:=board.proposals->proposal_id;
    if proposal is null then raise exception 'Esta propuesta ya se resolvió o fue actualizada.' using errcode='40001'; end if;
    if (p_payload->>'accept')::boolean is null then raise exception 'Elegí aceptar o descartar el cambio.' using errcode='22023'; end if;
    k:=proposal->>'item_id'; old:=board.items->k;
    if (p_payload->>'accept')::boolean then
      if (p_payload->>'expected_plan_version')::bigint is distinct from coalesce((old->>'plan_version')::bigint,0) then
        raise exception 'La planificación cambió. Revisala antes de aceptar.' using errcode='40001';
      end if;
      item:=nullif(proposal->'item','null'::jsonb);
      if item is null then
        if coalesce((old->'progress'->>'quantity')::numeric,0)>0 then
          board.items:=jsonb_set(board.items,array[k],old || jsonb_build_object('quantity',0,'removed',true,'plan_version',(old->>'plan_version')::bigint+1));
        else board.items:=board.items-k; end if;
      else board.items:=board.items || jsonb_build_object(k,private.rebu_purchase_merge_item(old,item)); end if;
    end if;
    board.proposals:=board.proposals-proposal_id;
  elsif p_action='finish' then
    if (p_payload->>'expected_revision')::bigint is distinct from board.revision then raise exception 'La compra cambió. Actualizá el resumen antes de finalizar.' using errcode='40001'; end if;
    if board.proposals<>'{}'::jsonb then raise exception 'Revisá los cambios pendientes antes de finalizar.' using errcode='40001'; end if;
    if jsonb_typeof(p_payload->'paid_total') is distinct from 'number'
      or jsonb_typeof(p_payload->'carry_ids') is distinct from 'array' or length(coalesce(p_payload->>'note',''))>2000 then
      raise exception 'Completá el total final y revisá los pendientes.' using errcode='22023';
    end if;
    if (p_payload->>'paid_total')::numeric<0 or (p_payload->>'paid_total')::numeric>100000000000
      or (p_payload->>'paid_total')::numeric<>trunc((p_payload->>'paid_total')::numeric) then
      raise exception 'El importe final está fuera de rango.' using errcode='22023';
    end if;
    paid:=(p_payload->>'paid_total')::bigint;
    for selected in select value from jsonb_array_elements(p_payload->'carry_ids') loop
      k:=selected#>>'{}'; item:=board.items->k;
      remaining:=(item->>'quantity')::numeric-coalesce((item->'progress'->>'quantity')::numeric,0);
      if item is null or remaining<=0 or carry ? k then raise exception 'Los pendientes cambiaron. Revisalos antes de finalizar.' using errcode='40001'; end if;
      carry:=carry || jsonb_build_object(k,(item-'progress'-'removed') || jsonb_build_object('quantity',remaining,'carry_quantity',remaining,
        'plan_version',(item->>'plan_version')::bigint+1,'progress',jsonb_build_object('version',0,'quantity',0,'price',null,'status','pending','note','')));
    end loop;
    insert into private.rebu_purchase_history(id,board_id,buyer_id,buyer_name,title,items,paid_total,note,carried_ids)
    values(board.trip_id,board.id,board.buyer_id,actor->>'display_name',board.title,board.items,paid,coalesce(p_payload->>'note',''),p_payload->'carry_ids');
    result:=jsonb_build_object('history_id',board.trip_id);
    board.items:=carry; board.status:='draft'; board.buyer_id:=null; board.trip_id:=null;
  elsif p_action='request_refresh' then
    board.refresh_requested_at:=now();
  elsif p_action='import_current' then
    if not ((actor->>'can_plan')::boolean or (actor->>'can_buy')::boolean or (actor->>'can_manage')::boolean) then raise exception 'Tu usuario no puede preparar la lista.' using errcode='42501'; end if;
    if board.status<>'draft' or (p_payload->>'expected_revision')::bigint is distinct from board.revision then raise exception 'La lista cambió o ya comenzó la compra.' using errcode='40001'; end if;
    -- Explicit import after a trip: merge by identity, never add the same quantities twice.
    for k,item in select key,value from jsonb_each(board.source_items) loop
      old:=board.items->k;
      if old is not null then item:=item || jsonb_build_object('quantity',greatest((old->>'quantity')::numeric,(item->>'quantity')::numeric)); end if;
      board.items:=board.items || jsonb_build_object(k,private.rebu_purchase_merge_item(old,item));
    end loop;
  elsif p_action='set_access' then
    if not (actor->>'can_manage')::boolean then raise exception 'Solo administración puede cambiar los accesos.' using errcode='42501'; end if;
    if not exists(select 1 from public.app_users where id=(p_payload->>'user_id')::uuid and is_active is true and auth_user_id is not null) then raise exception 'El usuario no está activo o vinculado.' using errcode='22023'; end if;
    if (p_payload->>'user_id')::uuid=(actor->>'id')::uuid then raise exception 'Pedile a otra persona administradora que cambie tus permisos.' using errcode='22023'; end if;
    if board.buyer_id=(p_payload->>'user_id')::uuid and (not coalesce((p_payload->>'can_view')::boolean,false) or not coalesce((p_payload->>'can_buy')::boolean,false)) then raise exception 'No se pueden retirar los permisos de la persona a cargo durante una compra.' using errcode='40001'; end if;
    insert into private.rebu_purchase_access(user_id,can_view,can_plan,can_buy,can_manage,can_import)
    values((p_payload->>'user_id')::uuid,coalesce((p_payload->>'can_view')::boolean,false),coalesce((p_payload->>'can_plan')::boolean,false),
      coalesce((p_payload->>'can_buy')::boolean,false),coalesce((p_payload->>'can_manage')::boolean,false),coalesce((p_payload->>'can_import')::boolean,false))
    on conflict(user_id) do update set can_view=excluded.can_view,can_plan=excluded.can_plan,can_buy=excluded.can_buy,can_manage=excluded.can_manage,can_import=excluded.can_import;
  else
    raise exception 'La acción no está disponible.' using errcode='22023';
  end if;
  board.revision:=board.revision+1; board.updated_at:=now();
  update private.rebu_purchase_boards set revision=board.revision,status=board.status,trip_id=board.trip_id,
    buyer_id=board.buyer_id,items=board.items,proposals=board.proposals,source_items=board.source_items,
    source_hash=board.source_hash,source_captured_at=board.source_captured_at,source_seen_at=board.source_seen_at,
    refresh_requested_at=board.refresh_requested_at,updated_at=board.updated_at where id=board.id;
  insert into private.rebu_purchase_operations(id,actor_id,board_id,request,result)
    values(p_operation_id,(actor->>'id')::uuid,board.id,request,result);
  return private.rebu_purchase_state(p_board_id) || jsonb_build_object('operation',result,'replayed',false);
end; $$;

create function public.rebu_purchase_profile() returns jsonb language sql security invoker set search_path='' as $$ select private.rebu_purchase_profile(); $$;
create function public.rebu_purchase_state(p_board_id uuid default null) returns jsonb language sql security invoker set search_path='' as $$ select private.rebu_purchase_state(p_board_id); $$;
create function public.rebu_purchase_history(p_id uuid default null,p_before timestamptz default null,p_board_id uuid default null) returns jsonb language sql security invoker set search_path='' as $$ select private.rebu_purchase_history(p_id,p_before,p_board_id); $$;
create function public.rebu_purchase_act(p_operation_id uuid,p_board_id uuid,p_action text,p_payload jsonb) returns jsonb language sql security invoker set search_path='' as $$ select private.rebu_purchase_act(p_operation_id,p_board_id,p_action,p_payload); $$;

revoke all on function private.rebu_purchase_actor(), private.rebu_purchase_can(text),private.rebu_purchase_profile(),private.rebu_purchase_state(uuid),
  private.rebu_purchase_history(uuid,timestamptz,uuid),private.rebu_purchase_item(jsonb),private.rebu_purchase_merge_item(jsonb,jsonb),
  private.rebu_purchase_act(uuid,uuid,text,jsonb),public.rebu_purchase_profile(),public.rebu_purchase_state(uuid),
  public.rebu_purchase_history(uuid,timestamptz,uuid),public.rebu_purchase_act(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant usage on schema private to authenticated;
grant execute on function private.rebu_purchase_can(text),private.rebu_purchase_profile(),private.rebu_purchase_state(uuid),
  private.rebu_purchase_history(uuid,timestamptz,uuid),private.rebu_purchase_act(uuid,uuid,text,jsonb),public.rebu_purchase_profile(),
  public.rebu_purchase_state(uuid),public.rebu_purchase_history(uuid,timestamptz,uuid),public.rebu_purchase_act(uuid,uuid,text,jsonb) to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('rebu-purchase-photos','rebu-purchase-photos',false,512000,array['image/jpeg','image/png','image/webp']);
create policy rebu_purchase_photo_read on storage.objects for select to authenticated
using(bucket_id='rebu-purchase-photos' and private.rebu_purchase_can('can_view'));
create policy rebu_purchase_photo_insert on storage.objects for insert to authenticated
with check(bucket_id='rebu-purchase-photos' and (storage.foldername(name))[1]=(select auth.uid())::text
  and (private.rebu_purchase_can('can_plan') or private.rebu_purchase_can('can_buy') or private.rebu_purchase_can('can_manage')));

notify pgrst,'reload schema';
commit;
