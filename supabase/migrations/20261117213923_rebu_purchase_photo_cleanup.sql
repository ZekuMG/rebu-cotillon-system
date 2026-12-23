begin;
-- A file can be removed only by its uploader and only while no shared list,
-- pending proposal or archived purchase references it. This also lets QA clean
-- its own disposable uploads through the Storage API, rather than deleting
-- metadata and leaving the underlying object behind.
create function private.rebu_purchase_photo_unused(p_path text)
returns boolean language sql stable security definer set search_path='' as $$
  select (select auth.uid()) is not null and private.rebu_purchase_can('can_view')
    and not exists(select 1 from private.rebu_purchase_boards b
      where strpos(b.items::text,to_jsonb(p_path)::text)>0 or strpos(b.proposals::text,to_jsonb(p_path)::text)>0)
    and not exists(select 1 from private.rebu_purchase_history h
      where strpos(h.items::text,to_jsonb(p_path)::text)>0);
$$;
revoke all on function private.rebu_purchase_photo_unused(text) from public,anon,authenticated;
grant execute on function private.rebu_purchase_photo_unused(text) to authenticated;
create policy rebu_purchase_photo_delete_unused on storage.objects for delete to authenticated
using(bucket_id='rebu-purchase-photos' and (storage.foldername(name))[1]=(select auth.uid())::text
  and (private.rebu_purchase_can('can_plan') or private.rebu_purchase_can('can_buy') or private.rebu_purchase_can('can_manage'))
  and private.rebu_purchase_photo_unused(name));
commit;
