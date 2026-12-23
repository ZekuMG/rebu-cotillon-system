// Used only as a subprocess by the browser tests. The prepare response contains
// disposable test passwords and is consumed in memory, never printed by QA.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { randomUUID, randomBytes } from 'node:crypto';
import { parse } from 'dotenv';
import { Client } from 'pg';
import { createClient } from '@supabase/supabase-js';
const env = parse(readFileSync('.env'));
const db = new Client({ host: env.SUPABASE_DB_HOST, port: Number(env.SUPABASE_DB_PORT || 5432), database: env.SUPABASE_DB_NAME || 'postgres', user: env.SUPABASE_DB_USER, password: env.SUPABASE_DB_PASSWORD, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
const mode = process.argv[2];
const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
try {
  await db.connect();
  await db.query('begin');
  if (mode === 'prepare') {
    const nonce = randomUUID();
    const fixture = { nonce, board_id: randomUUID(), source_key: `qa:purchase-browser-test:${nonce}`, url: env.VITE_SUPABASE_URL, key: env.VITE_SUPABASE_ANON_KEY, users: {} };
    for (const role of ['buyer', 'planner', 'viewer']) {
      const user = { id: randomUUID(), auth_id: randomUUID(), name: `QA Compra ${role[0].toUpperCase()} ${nonce.slice(0, 6)}`, email: `qa-compras-${role}-${nonce}@example.invalid`, password: randomBytes(24).toString('base64url') };
      await db.query(`insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,
        raw_app_meta_data,raw_user_meta_data,is_sso_user,is_anonymous,created_at,updated_at,
        confirmation_token,recovery_token,email_change,email_change_token_new,email_change_token_current,reauthentication_token)
        values('00000000-0000-0000-0000-000000000000',$1,'authenticated','authenticated',$2,extensions.crypt($3,extensions.gen_salt('bf')),now(),
        '{"provider":"email","providers":["email"]}','{}',false,false,now(),now(),'','','','','','')`, [user.auth_id, user.email, user.password]);
      await db.query(`insert into auth.identities(id,provider_id,user_id,identity_data,provider,last_sign_in_at,created_at,updated_at)
        values(gen_random_uuid(),$1,$2,jsonb_build_object('sub',$1::text,'email',$3::text,'email_verified',true),'email',now(),now(),now())`, [user.auth_id, user.auth_id, user.email]);
      await db.query("insert into public.app_users(id,display_name,role,password_hash,auth_user_id,auth_email,is_active) values($1,$2,'seller',extensions.crypt($3,extensions.gen_salt('bf')),$4,$5,true)", [user.id, user.name, user.password, user.auth_id, user.email]);
      await db.query('insert into private.rebu_purchase_access(user_id,can_view,can_plan,can_buy,can_manage,can_import) values($1,true,$2,$3,$3,$4)', [user.id, role === 'planner', role === 'buyer', role !== 'viewer']);
      fixture.users[role] = user;
    }
    await db.query("insert into private.rebu_purchase_boards(id,source_key,title) values($1,$2,'Casa Alberto · prueba')", [fixture.board_id, fixture.source_key]);
    await db.query("select set_config('request.jwt.claim.sub',$1,true)", [fixture.users.planner.auth_id]);
    await db.query('set local role authenticated');
    const items = [
      { id: 'ca:qa1', title: 'Globo estrella dorada x12', code: 'QA001', quantity: 2, price: 150000, pack_size: 12, presentation: 'Paquete x12', image_url: '' },
      { id: 'ca:qa2', title: 'Velita cumpleaños azul x6', code: 'QA002', quantity: 3, price: 80000, pack_size: 6, presentation: 'Paquete x6', image_url: '' },
    ];
    await db.query('select public.rebu_purchase_act($1,$2,$3,$4)', [randomUUID(), fixture.board_id, 'source_snapshot', { actor_auth_id: fixture.users.planner.auth_id, verified_cart: true, captured_at: new Date().toISOString(), items }]);
    const recovery = { ...fixture, users: Object.fromEntries(Object.entries(fixture.users).map(([role, u]) => [role, { id: u.id, auth_id: u.auth_id, name: u.name }])) };
    delete recovery.key; delete recovery.url;
    mkdirSync('.codex-tmp', { recursive: true });
    fixture.recovery_path = `.codex-tmp/purchases-ui-fixture-${nonce}.json`;
    writeFileSync(fixture.recovery_path, JSON.stringify(recovery, null, 2));
    await db.query('commit');
    console.log(JSON.stringify(fixture));
  } else if (['cleanup-data', 'cleanup-files', 'cleanup-users'].includes(mode)) {
    if (!input.source_key?.startsWith('qa:purchase-browser-test:') || !Array.isArray(Object.values(input.users || {}))) throw new Error('Invalid QA fixture');
    const users = Object.values(input.users);
    if (users.length !== 3) throw new Error('Invalid QA identities');
    const ids = users.map((u) => u.id);
    const existing = (await db.query("select id from public.app_users where id=any($1::uuid[]) and display_name::text like 'QA Compra %' and auth_email::text like 'qa-compras-%@example.invalid'", [ids])).rowCount;
    if (existing !== 0 && existing !== 3) throw new Error('QA identity verification failed');
    const target = (await db.query('select source_key from private.rebu_purchase_boards where id=$1', [input.board_id])).rows[0];
    if (target && target.source_key !== input.source_key) throw new Error('QA board verification failed');
    if (mode === 'cleanup-data') {
      const board = (await db.query('select * from private.rebu_purchase_boards where id=$1 and source_key=$2', [input.board_id, input.source_key])).rows[0];
      const history = (await db.query('select items from private.rebu_purchase_history where board_id=$1', [input.board_id])).rows;
      const paths = new Set();
      const visit = (value) => {
        if (!value || typeof value !== 'object') return;
        for (const [key, child] of Object.entries(value)) {
          if (key === 'photo_path' && typeof child === 'string' && users.some((u) => child.startsWith(`${u.auth_id}/`))) paths.add(child);
          else visit(child);
        }
      };
      visit(board); visit(history);
      const objects = (await db.query("select name from storage.objects where bucket_id='rebu-purchase-photos' and split_part(name,'/',1)=any($1::text[])", [users.map((u) => u.auth_id)])).rows;
      objects.forEach((o) => paths.add(o.name));
      await db.query('delete from private.rebu_purchase_history where board_id=$1', [input.board_id]);
      await db.query('delete from private.rebu_purchase_operations where board_id=$1', [input.board_id]);
      if (board) await db.query('delete from private.rebu_purchase_boards where id=$1 and source_key=$2', [input.board_id, input.source_key]);
      await db.query('commit'); console.log(JSON.stringify({ photos: [...paths] }));
    } else if (mode === 'cleanup-files') {
      await db.query('commit');
      let removed = 0;
      for (const user of users) {
        const paths = (input.photos || []).filter((p) => p.startsWith(`${user.auth_id}/`));
        if (!paths.length) continue;
        const client = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
        const { error: loginError } = await client.auth.signInWithPassword({ email: user.email, password: user.password });
        if (loginError) throw new Error('QA cleanup login failed');
        const { data, error } = await client.storage.from('rebu-purchase-photos').remove(paths);
        if (error || data.length !== paths.length) throw new Error('QA photo cleanup failed');
        removed += data.length;
        await client.auth.signOut();
      }
      console.log(JSON.stringify({ removed_photos: removed }));
    } else {
      const remaining = (await db.query("select count(*)::integer as count from storage.objects where bucket_id='rebu-purchase-photos' and split_part(name,'/',1)=any($1::text[])", [users.map((u) => u.auth_id)])).rows[0].count;
      if (remaining) throw new Error('QA uploads must be removed through Storage first');
      await db.query('delete from private.rebu_purchase_access where user_id=any($1::uuid[])', [ids]);
      await db.query('delete from private.admin_login_attempts where app_user_id=any($1::uuid[])', [ids]);
      await db.query("delete from public.app_users where id=any($1::uuid[]) and display_name::text like 'QA Compra %'", [ids]);
      await db.query("delete from auth.users where id=any($1::uuid[]) and email like 'qa-compras-%@example.invalid'", [users.map((u) => u.auth_id)]);
      await db.query('commit'); console.log(JSON.stringify({ removed_users: existing }));
    }
  } else throw new Error('Unknown QA mode');
} catch (error) { console.error(`QA fixture ${mode} failed: ${error.code || error.message}`); process.exitCode = 1; }
finally { await db.query('rollback').catch(() => {}); await db.end(); }
