begin;
-- SQLSTATE 40001 represents a transient serialization failure. PostgREST can
-- retry it indefinitely, so it must not represent a human version conflict.
-- Preserve all authorization, locking and idempotency code; change only this
-- module's business-conflict response to the documented HTTP 409 SQLSTATE.
do $patch$
declare definition text;
begin
  select pg_get_functiondef('private.rebu_purchase_act(uuid,uuid,text,jsonb)'::regprocedure) into definition;
  if definition is null then raise exception 'Install the purchases endpoints first.'; end if;
  execute regexp_replace(definition, 'errcode[[:space:]]*=[[:space:]]*''40001''', 'errcode=''PT409''', 'g');
end;
$patch$;
notify pgrst,'reload schema';
commit;
