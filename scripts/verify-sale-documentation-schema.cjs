// Desde la raíz, usar node scripts/verify-sale-documentation-schema.cjs [--pre]
// --pre exige la versión pendiente y sin objetos parciales. Por defecto exige el estado final.
// 0 = controles correctos, 1 = fallo de ejecución, 2 = estado distinto del esperado.
// No invoca funciones de la app ni ejecuta SQL de archivos. Las definiciones locales se
// envían como parámetros para comparar cuerpos, nunca como instrucciones ejecutables.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');
const dotenv = require('dotenv');
const root = path.join(__dirname, '..');
const dir = path.join(root, 'supabase', 'migrations');
const target = '20261219225809';
const base = '20261020020000';
const pre = process.argv.includes('--pre');
const migrationFiles = fs.readdirSync(dir).filter(f => /^\d+_.*\.sql$/.test(f)).sort();
const versions = migrationFiles.map(f => f.split('_')[0]);
const recent = versions.filter(v => v === base || (v >= '20261107174305' && v <= target));
const getSql = version => fs.readFileSync(path.join(dir, migrationFiles.find(f => f.startsWith(version + '_'))), 'utf8');
const helpers = [
  ['current_rebu_transaction_actor', '', '', 'jsonb', 's'],
  ['rebu_actor_can', 'jsonb, text', 'p_actor,p_permission', 'boolean', 's'],
  ['require_rebu_permission', 'jsonb, text', 'p_actor,p_permission', 'void', 'v'],
];
const functions = [
  ['sale_documentation_ids', 'bigint[]', 'p_sale_ids', 'jsonb', 's'],
  ['get_sale_documentation', 'bigint', 'p_sale_id', 'jsonb', 's'],
  ['download_sale_attachment', 'bigint, uuid', 'p_sale_id,p_file_id', 'text', 's'],
  ['save_sale_documentation', 'bigint, integer, text, uuid[], jsonb', 'p_sale_id,p_revision,p_note,p_remove_ids,p_files', 'integer', 'v'],
];
const tables = {
  sale_documentation: ['sale_id:bigint', 'note:text', 'revision:integer', 'updated_by:uuid', 'updated_at:timestamp with time zone'],
  sale_attachments: ['id:uuid', 'sale_id:bigint', 'name:text', 'content:bytea', 'created_at:timestamp with time zone'],
};
const all = object => Object.values(object).every(value => value === true);
const normalized = text => text.replace(/\s+/g, ' ').trim();
const source = (sql, name) => {
  const marker = 'create or replace function ' + name + '(';
  const start = sql.toLowerCase().indexOf(marker);
  const body = sql.slice(start).match(/\bas\s+\$\$([\s\S]*?)\$\$;/i);
  if (start < 0 || !body) throw Error('Definición ausente');
  return normalized(body[1]);
};
let stage = 'configuración';
async function verify() {
  if (process.argv.length !== (pre ? 3 : 2)) throw Error('Argumentos');
  const envFile = path.join(root, '.env');
  const env = { ...(fs.existsSync(envFile) ? dotenv.parse(fs.readFileSync(envFile)) : {}), ...process.env };
  const caPath = env.SUPABASE_DB_CA_PATH;
  const ref = new URL(env.VITE_SUPABASE_URL).hostname.split('.')[0];
  if (!ref || !env.SUPABASE_DB_HOST.endsWith('.pooler.supabase.com') ||
      !env.SUPABASE_DB_USER.endsWith('.' + ref) || !env.SUPABASE_DB_PASSWORD) throw Error('Destino');
  const db = new Client({
    host: env.SUPABASE_DB_HOST, port: Number(env.SUPABASE_DB_PORT || 5432),
    database: env.SUPABASE_DB_NAME || 'postgres', user: env.SUPABASE_DB_USER,
    password: env.SUPABASE_DB_PASSWORD, connectionTimeoutMillis: 12000,
    ssl: { rejectUnauthorized: true, ca: caPath ? fs.readFileSync(caPath, 'utf8') : undefined },
    application_name: 'rebu_readonly_preflight',
  });
  db.on('error', () => { process.exitCode = 1; });
  const rows = async (sql, params = []) => (await db.query(sql, params)).rows;
  const first = async (sql, params) => (await rows(sql, params))[0];
  let open = false;
  try {
    stage = 'conexión TLS';
    await db.connect();
    if (!db.connection.stream.authorized) throw Error('TLS');
    stage = 'transacción de solo lectura';
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    open = true;
    await db.query("SET LOCAL statement_timeout = '5s'");
    await db.query("SET LOCAL search_path = pg_catalog");
    if ((await first('SHOW transaction_read_only')).transaction_read_only !== 'on') throw Error('Solo lectura');
    const report = { checkedUtc: new Date().toISOString(), target, tlsVerified: true, readOnly: true };
    stage = 'roles y esquemas';
    const roleNames = ['authenticated', 'anon', 'authenticator', 'service_role'];
    const roles = await rows(`select rolname, not rolsuper and not rolbypassrls as restricted
      from pg_roles where rolname = any($1::name[])`, [roleNames]);
    report.roles = Object.fromEntries(roleNames.map(name => [name, {
      present: roles.some(r => r.rolname === name),
      ...(['authenticated','anon'].includes(name) ? { restricted: roles.some(r => r.rolname === name && r.restricted) } : {}),
    }]));
    const schemas = await first(`select
      to_regnamespace('private') is not null as private_schema,
      has_schema_privilege(to_regnamespace('private'),'CREATE') as create_private,
      has_schema_privilege(to_regnamespace('public'),'CREATE') as create_public,
      has_schema_privilege(to_regrole('authenticated'),to_regnamespace('public'),'USAGE') as authenticated_public,
      has_schema_privilege(to_regrole('authenticated'),to_regnamespace('private'),'USAGE') as authenticated_private,
      pg_has_role(to_regrole('authenticator'),to_regrole('authenticated'),'MEMBER') as authenticator_member,
      to_regprocedure('auth.uid()') is not null as auth_uid,
      to_regprocedure('pg_catalog.gen_random_uuid()') is not null as random_uuid,
      to_regclass('supabase_migrations.schema_migrations') is not null as migration_table`);
    report.schemas = schemas;
    stage = 'historial de migraciones';
    const registry = schemas.migration_table ? await rows(`select version from supabase_migrations.schema_migrations
      where version = any($1::text[]) order by version`, [recent]) : [];
    const recorded = registry.map(r => r.version);
    report.history = { registered: recorded, missing: recent.filter(v => !recorded.includes(v)) };
    stage = 'dependencias de ventas y usuarios';
    const baseColumns = await rows(`select c.relname, a.attname, format_type(a.atttypid,null) as type
      from pg_class c join pg_attribute a on a.attrelid=c.oid
      where c.relnamespace=to_regnamespace('public') and c.relname in ('sales','app_users')
      and a.attnum>0 and not a.attisdropped`);
    const fields = { sales: ['id','status'], app_users: ['id','auth_user_id','role','display_name','is_active','active_permissions_override','permissions_override'] };
    report.dependencies = await first(`select
      has_table_privilege(to_regclass('public.sales'),'REFERENCES') as can_reference_sales,
      exists(select from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
        where i.indrelid = to_regclass('public.sales') and i.indisunique and i.indisvalid
        and i.indnkeyatts=1 and i.indpred is null and a.attname='id') as unique_sale_id`);
    for (const [table, names] of Object.entries(fields)) {
      for (const name of names) {
        const column = baseColumns.find(c => c.relname === table && c.attname === name);
        const types = { 'sales.id': ['bigint','integer'], 'app_users.id':['uuid'], 'app_users.auth_user_id':['uuid'],
          'app_users.is_active':['boolean'], 'app_users.active_permissions_override':['jsonb'], 'app_users.permissions_override':['jsonb'] };
        const key = table + '.' + name;
        report.dependencies[key] = !!column && (!types[key] || types[key].includes(column.type));
      }
    }
    stage = 'funciones y permisos';
    const specs = [];
    for (const [schema, list, sql] of [['private', helpers, getSql(base)], ['private', functions, getSql(target)], ['public', functions, getSql(target)]]) {
      for (const [fn, args, names, result, volatility] of list) {
        specs.push({ schema, fn, args, names, result, volatility, body: source(sql, schema + '.' + fn) });
      }
    }
    const metadata = await rows(`select s.schema, s.fn, p.oid is not null as present,
      oidvectortypes(p.proargtypes)=s.args and coalesce(array_to_string(p.proargnames,','),'')=s.names
        and p.prorettype=to_regtype(s.result) and not p.proretset and p.prokind='f' as signature,
      p.prosecdef=(s.schema='private') and p.provolatile::text=s.volatility
        and 'search_path=""'=any(p.proconfig) as execution,
      btrim(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g'))=s.body as matches_source,
      has_function_privilege(to_regrole('authenticated'),p.oid,'EXECUTE') as authenticated,
      has_function_privilege(to_regrole('anon'),p.oid,'EXECUTE') as anon,
      has_function_privilege(p.oid,'EXECUTE') as deployer,
      exists(select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        where a.grantee=0 and a.privilege_type='EXECUTE') as everyone
      from jsonb_to_recordset($1::jsonb) as s(schema text, fn text, args text, names text, result text, volatility text, body text)
      left join pg_proc p on p.pronamespace=to_regnamespace(s.schema) and p.proname=s.fn`, [JSON.stringify(specs)]);
    report.helpers = {};
    report.rpc = {};
    for (const { schema, fn } of specs) {
      const candidates = metadata.filter(m => m.schema === schema && m.fn === fn && m.present);
      const helper = helpers.some(h => h[0] === fn);
      const match = candidates.find(m => m.signature);
      const section = helper ? report.helpers : report.rpc;
      section[schema + '.' + fn] = {
        present: candidates.length > 0, unambiguous: candidates.length === 1, signature: !!match,
        execution: match?.execution === true, matchesSource: match?.matches_source === true,
        grants: match?.authenticated === !helper && match?.anon === false && match?.everyone === false &&
          (!helper || match?.deployer === true),
      };
    }
    stage = 'tablas privadas, RLS e integridad';
    const details = await rows(`select c.relname, c.relkind='r' and c.relrowsecurity as rls,
      array(select a.attname || ':' || format_type(a.atttypid,null)
        from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped and a.attnotnull order by a.attnum) as columns,
      not exists(select from pg_roles r where r.rolname in ('authenticated','anon') and
        (has_table_privilege(r.oid,c.oid,'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
        or has_any_column_privilege(r.oid,c.oid,'SELECT, INSERT, UPDATE, REFERENCES'))) as restricted,
      exists(select from pg_constraint k where k.conrelid=c.oid and k.contype='p' and k.convalidated
        and pg_get_constraintdef(k.oid)=case c.relname when 'sale_documentation' then 'PRIMARY KEY (sale_id)' else 'PRIMARY KEY (id)' end) as pk,
      exists(select from pg_constraint k where k.conrelid=c.oid and k.contype='f' and k.confdeltype='c' and k.convalidated
        and k.confrelid=case c.relname when 'sale_documentation' then to_regclass('public.sales') else to_regclass('private.sale_documentation') end
        and k.conkey=array[(select attnum from pg_attribute where attrelid=c.oid and attname='sale_id')]) as cascade,
      (select count(*) from pg_constraint k where k.conrelid=c.oid and k.contype='c' and k.convalidated)
        >= case c.relname when 'sale_documentation' then 1 else 2 end as checks
      from pg_class c where c.relnamespace=to_regnamespace('private') and c.relname=any($1::name[])`, [Object.keys(tables)]);
    report.tables = {};
    for (const [table, expected] of Object.entries(tables)) {
      const data = details.find(d => d.relname === table);
      report.tables[table] = data ? { present: true, columns: expected.join() === data.columns.join(),
        rls: data.rls, restricted: data.restricted, pk: data.pk, cascade: data.cascade, checks: data.checks } : { present: false };
    }
    report.index = await first(`select to_regclass('private.sale_attachments_by_sale') is not null as present,
      exists(select from pg_index where indexrelid=to_regclass('private.sale_attachments_by_sale')
      and indrelid=to_regclass('private.sale_attachments') and indisvalid and indisready and indpred is null
      and pg_get_indexdef(indexrelid,1,true)='sale_id' and pg_get_indexdef(indexrelid,2,true)='created_at') as valid`);
    await db.query('ROLLBACK');
    open = false;
    stage = 'informe local';
    const { authenticated_private, create_private, create_public, ...shared } = schemas;
    const registered = recorded.includes(target);
    const objects = [...Object.values(report.rpc), ...Object.values(report.tables), report.index];
    const prerequisites = all(shared) && all(report.dependencies) && Object.values(report.roles).every(all) &&
      Object.values(report.helpers).every(all) && report.history.missing.every(v => v === target);
    report.preconditions = !!(prerequisites && create_private && create_public && !registered && !objects.some(o => o.present));
    report.postconditions = !!(prerequisites && authenticated_private && registered && objects.every(all));
    report.state = report.postconditions ? 'ready' : report.preconditions ? 'pending' : 'review';
    const filename = registered ? 'supabase-post.json' : 'supabase-pre.json';
    const output = path.join(root, 'output', 'sale-documentation');
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, filename), JSON.stringify(report, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify({ filename, state: report.state, registered, preconditions: report.preconditions, postconditions: report.postconditions }));
    if (!(pre ? report.preconditions : report.postconditions)) process.exitCode = 2;
  } finally {
    if (open) await db.query('ROLLBACK').catch(() => {});
    await db.end().catch(() => {});
  }
}
verify().catch(error => {
  // Nunca volcar mensajes del driver, parámetros o cadenas de conexión.
  const code = /^[A-Z0-9_]{3,32}$/.test(error?.code || '') ? error.code : 'ERROR';
  console.error('Revisión interrumpida en ' + stage + ' (' + code + ')');
  process.exitCode = 1;
});
