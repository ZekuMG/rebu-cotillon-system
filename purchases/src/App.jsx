import { useCallback, useEffect, useState } from 'react';
import { ShoppingBasket, ListChecks, History, RefreshCw, Plus, Search, WifiOff, LogOut, Check, ArrowRight, Settings, Package, LoaderCircle, AlertCircle } from 'lucide-react';
import * as api from './api.js';
import * as store from './store.js';
import usePurchases from './usePurchases.js';
import { money, number, canPlan, isBuyer, remaining, totals } from './model.js';
import { Modal, ProductPhoto, PackageLabel, ProgressForm, PlanForm, FinishForm } from './components.jsx';

function Login({ onLogin }) {
  const [users, setUsers] = useState([]); const [user, setUser] = useState(''); const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const reload = useCallback(() => {
    if (!api.configured) { setError('Falta configurar la conexión de Rebu Compras.'); return; }
    api.users().then(setUsers).catch((cause) => setError(api.message(cause)));
  }, []);
  useEffect(() => { reload(); window.addEventListener('online', reload); return () => window.removeEventListener('online', reload); }, [reload]);
  return <main className="login-page"><div className="login-brand">rebu<span>COMPRAS</span></div><section className="login-panel">
    <ShoppingBasket className="brand-icon" size={34} /><p className="eyebrow">REBU COTILLÓN SYSTEM</p><h1>La próxima compra,<br />a mano.</h1>
    <p className="login-description">El carrito de Casa Alberto, el avance de la compra y todo lo que falta conseguir.</p>
    <form onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setError('');
      try { await onLogin(await api.login(user, password)); }
      catch (cause) { setError(api.message(cause)); } finally { setBusy(false); }
    }}>
      <fieldset className="user-picker"><legend>Tu usuario de Rebu</legend>{users.map((u) => <button type="button" key={u.id} aria-pressed={user === u.id} className={user === u.id ? 'selected' : ''} onClick={() => setUser(u.id)}>{u.display_name}</button>)}</fieldset>
      <label>Contraseña<input required type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      <p className="help">Este celular recordará tu sesión. Para el primer ingreso necesitás Internet.</p>
      {error ? <p className="notice danger" role="alert">{error}<button type="button" className="text-button" onClick={reload}>Reintentar</button></p> : null}
      <button className="button primary full" disabled={busy || !user || !password || !api.configured}>{busy ? <LoaderCircle className="spin" size={18} /> : <ArrowRight size={18} />}{busy ? 'Ingresando…' : 'Ingresar a Rebu Compras'}</button>
    </form>
  </section><p className="login-foot">Una lista compartida. Cada compra, en orden.</p></main>;
}

function HistoryView({ uid, onError }) {
  const [rows, setRows] = useState([]); const [detail, setDetail] = useState(null); const [loading, setLoading] = useState(true); const [hasMore, setHasMore] = useState(false);
  useEffect(() => {
    let alive = true;
    store.readCache(uid, 'history').then((cached) => { if (alive && cached) setRows(cached); });
    api.history().then(async (data) => { await store.writeCache(uid, 'history', data); if (alive) { setRows(data); setHasMore(data.length === 30); } }).catch((cause) => { if (alive && navigator.onLine) onError(api.message(cause)); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [uid, onError]);
  const open = async (id) => {
    try {
      const cached = await store.readCache(uid, `history:${id}`);
      if (cached) { setDetail(cached); return; }
      const data = await api.history(id); await store.writeCache(uid, `history:${id}`, data); setDetail(data);
    } catch (cause) { onError(api.message(cause)); }
  };
  return <section className="page-section"><div className="section-heading"><p className="eyebrow">COMPRAS FINALIZADAS</p><h2>Historial</h2></div>
    {loading && !rows.length ? <p className="empty"><LoaderCircle className="spin" />Cargando compras…</p> : null}
    {!loading && !rows.length ? <div className="empty"><History size={32} /><h3>La primera compra empieza acá.</h3><p>Al finalizar, vas a encontrar sus cantidades, faltantes y total pagado.</p></div> : null}
    {rows.map((row) => <button className="history-row" key={row.id} onClick={() => open(row.id)}><span><strong>{row.title}</strong><small>{new Date(row.finished_at).toLocaleDateString('es-AR')} · {row.buyer_name}</small></span><strong>{money(row.paid_total)}</strong><ArrowRight size={16} /></button>)}
    {hasMore ? <button className="button secondary full" onClick={async () => {
      try { const more = await api.history(null, rows.at(-1).finished_at); setRows((old) => [...old, ...more]); setHasMore(more.length === 30); }
      catch (cause) { onError(api.message(cause)); }
    }}>Ver compras anteriores</button> : null}
    {detail ? <Modal title="Detalle de compra" onClose={() => setDetail(null)}><div className="form-body"><p>{new Date(detail.finished_at).toLocaleString('es-AR')} · {detail.buyer_name}</p><p className="paid-total">{money(detail.paid_total)}<small>Total pagado</small></p>{detail.note ? <p className="notice">{detail.note}</p> : null}{Object.values(detail.items).map((item) => <article className="history-item" key={item.id}><strong>{item.title}</strong><span>Pedido: {number(item.quantity)} paq. · Comprado: {number(item.progress?.quantity)} paq.</span><span>{item.progress?.price === null ? 'Precio por paquete sin registrar' : `${money(item.progress?.price)} por paquete`}</span>{item.replaces_id ? <small>Reemplazo de {detail.items[item.replaces_id]?.title || 'otro producto'}</small> : null}{item.progress?.note ? <p>{item.progress.note}</p> : null}</article>)}</div></Modal> : null}
  </section>;
}

function AccessView({ model, onError }) {
  const [members, setMembers] = useState([]); const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.loadProfile().then((p) => setMembers(p.members || [])).catch((cause) => onError(api.message(cause))), [onError]);
  useEffect(() => { if (model.profile.can_manage) load(); }, [model.profile.can_manage, load]);
  return <section className="page-section"><div className="section-heading"><p className="eyebrow">TU SESIÓN</p><h2>{model.profile.display_name}</h2></div>
    <p className="notice">{model.profile.can_buy ? 'Podés realizar compras. ' : 'Acceso de consulta. '}{model.profile.can_plan ? 'Podés editar la planificación.' : ''}</p>
    <details className="install-help"><summary>Agregar Rebu al inicio del celular</summary><p>En Android: abrí el menú del navegador y elegí «Instalar aplicación» o «Agregar a pantalla de inicio».</p><p>En iPhone: abrí este enlace en Safari, tocá Compartir y elegí «Agregar a pantalla de inicio».</p><p>Abrí la lista con Internet antes de salir al mayorista para guardarla en el celular.</p></details>
    {model.profile.can_manage ? <><h3 className="subheading">Accesos del equipo</h3><p className="help">Estos permisos pertenecen a Rebu Compras. Cualquiera con acceso al carrito en la web de Casa Alberto puede modificarlo desde allí.</p>{members.map((member) => <fieldset className="member" key={member.id} disabled={!model.online || busy || member.id === model.profile.id}><legend>{member.display_name}</legend>{[['can_view', 'Consultar'], ['can_plan', 'Editar lista'], ['can_buy', 'Realizar compras'], ['can_import', 'Conectar carrito desde PC'], ['can_manage', 'Administrar accesos']].map(([key, label]) => <label className="check" key={key}><input type="checkbox" checked={member[key]} onChange={(e) => setMembers((old) => old.map((m) => m.id === member.id ? { ...m, [key]: e.target.checked } : m))} />{label}</label>)}<button className="button secondary full" onClick={async () => { setBusy(true); try { await model.direct('set_access', { ...member, user_id: member.id }); await load(); } catch (cause) { onError(api.message(cause)); } finally { setBusy(false); } }}>Guardar permisos</button></fieldset>)}</> : null}
  </section>;
}

function ConflictPanel({ model, onForm }) {
  const op = model.outbox.find((entry) => entry.conflict);
  if (!op) return null;
  const board = model.board;
  const current = board?.items[op.payload.item_id];
  const sameTrip = board?.trip_id === op.payload.trip_id;
  const buyer = isBuyer(model.profile, board);
  const showPlan = () => {
    let item = op.payload.item || current;
    if (!item) return;
    item = { ...item, plan_version: current?.plan_version || 0 };
    if (!current && !item.id.startsWith('manual:')) item = { ...item, id: `manual:${crypto.randomUUID()}`, replaces_id: item.id };
    onForm({ type: 'plan', op, item });
  };
  return <section className="conflict"><h3><AlertCircle size={18} />Un cambio necesita revisión</h3><p>{op.conflict}</p>
    <p className="help">Tu registro sigue guardado en este celular.</p>
    <button className="text-button" onClick={() => onForm({ type: 'saved', op })}>Ver mis datos guardados</button>
    <div className="button-row">
      {op.action === 'progress' && sameTrip && current && buyer ? <button className="button secondary" onClick={() => onForm({ type: 'recover', op, item: { ...current, progress: { ...op.payload.progress, version: current.progress.version } } })}>Revisar mi registro</button> : null}
      {op.action === 'plan' && sameTrip && canPlan(model.profile, board) && (op.payload.item || current) ? <button className="button secondary" onClick={showPlan}>Revisar cambio de lista</button> : null}
      {op.action === 'finish' && sameTrip && buyer ? <button className="button secondary" disabled={Object.keys(board.proposals).length > 0} onClick={() => onForm({ type: 'finish', op })}>Revisar cierre guardado</button> : null}
      <button className="button danger-outline" onClick={() => { if (window.confirm('¿Descartar este cambio guardado en el celular?')) model.discard(op.id); }}>Descartar este cambio</button>
    </div>
  </section>;
}

function Workspace({ identity, onLogout }) {
  const model = usePurchases(identity);
  const { board, profile, online, outbox, busy } = model;
  const [page, setPage] = useState('list'); const [filter, setFilter] = useState('pending'); const [query, setQuery] = useState('');
  const [form, setForm] = useState(null); const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [acting, setActing] = useState(false);
  const report = useCallback((value) => setError(value), []);
  const summary = totals(board); const buyer = isBuyer(profile, board); const planner = canPlan(profile, board);
  const proposals = Object.values(board?.proposals || {});
  const rows = Object.values(board?.items || {}).filter((item) => (filter === 'all' || (filter === 'done' ? item.progress?.quantity > 0 : remaining(item) > 0 || item.progress?.status === 'pending')) && `${item.title} ${item.code}`.toLowerCase().includes(query.toLowerCase()));
  const execute = async (fn, success) => {
    setActing(true); setError('');
    try { await fn(); if (success) setNotice(success); } catch (cause) { setError(api.message(cause)); }
    finally { setActing(false); }
  };
  const queue = async (...args) => { await model.queue(...args); setNotice(online ? 'Guardado en este celular. Sincronizando…' : 'Guardado en este celular para sincronizar después.'); };
  return <div className="app-shell"><header className="app-header"><div className="wordmark">rebu<small>COMPRAS</small></div><span className={`connection ${online ? '' : 'offline'}`}>{online ? busy ? 'Sincronizando' : 'Con conexión' : <><WifiOff size={14} />Sin conexión</>}</span></header>
    {!online ? <p className="connection-bar">Estás usando la lista guardada. Los cambios nuevos llegarán cuando recuperes Internet.</p> : null}
    {outbox.length ? <div className="sync-banner" role="status"><span>{outbox.length} {outbox.length === 1 ? 'cambio guardado' : 'cambios guardados'} en este celular</span><button className="text-button" onClick={() => model.synchronize(true)} disabled={busy}>Sincronizar</button></div> : null}
    {(error || model.error) ? <div className="notice danger global-notice" role="alert">{error || model.error}<button className="text-button" onClick={() => { setError(''); model.synchronize(); }}>Reintentar</button></div> : null}
    {notice ? <div className="toast" role="status"><Check size={15} /><span>{notice}</span><button className="text-button" onClick={() => setNotice('')}>Cerrar</button></div> : null}
    <ConflictPanel model={model} onForm={setForm} />
    <main className="app-main">
      {page === 'history' ? <HistoryView uid={identity.uid} onError={report} /> : page === 'settings' ? <AccessView model={model} onError={report} /> : !board ? <div className="empty"><LoaderCircle className="spin" /><h2>Preparando tu lista…</h2><p>Para descargarla por primera vez necesitás Internet.</p><button className="button secondary" onClick={model.synchronize}>Reintentar conexión</button></div> : <>
        <div className="page-heading"><div><p className="eyebrow">{board.status === 'active' ? `COMPRA EN CURSO · ${board.buyer_name || 'RESPONSABLE'}` : 'PRÓXIMA COMPRA'}</p><h1>Casa Alberto</h1><p className="source-time">{board.source_seen_at ? `Carrito recibido: ${new Date(board.source_seen_at).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : 'El carrito todavía no está conectado'}</p></div><button className="icon-button" aria-label="Actualizar carrito" title="Pedir actualización del carrito a Rebu" disabled={!online || acting || Boolean(outbox.length)} onClick={() => execute(() => model.direct('request_refresh', {}), 'Actualización solicitada. Rebu enviará el carrito cuando esté conectado a Casa Alberto.')}><RefreshCw size={20} className={busy ? 'spin' : ''} /></button></div>
        {board.status === 'active' ? <div className="purchase-progress"><div><span>{summary.handled} de {summary.count} productos revisados</span><strong>{money(summary.purchased)}</strong></div><progress value={summary.handled} max={summary.count || 1} /><small>{summary.provisional ? 'Importe provisional: hay precios pagados sin completar.' : 'Subtotal registrado, antes de los ajustes finales.'}</small></div> : null}
        {page === 'changes' ? <section className="changes"><h2>Cambios para revisar <span>{proposals.length}</span></h2>{!proposals.length ? <div className="empty"><ListChecks size={32} /><h3>La lista está al día.</h3><p>Los cambios nuevos aparecerán acá antes de modificar la compra en curso.</p></div> : proposals.map((proposal) => {
          const current = board.items[proposal.item_id];
          return <article className="proposal" key={proposal.id}><p className="eyebrow">{proposal.origin === 'casa_alberto' ? 'DESDE CASA ALBERTO' : `PROPUESTA DE ${proposal.author.toUpperCase()}`}</p><h3>{proposal.item?.title || current?.title || 'Quitar producto'}</h3><div className="proposal-comparison"><div><small>Lista actual</small>{current ? <><strong>{number(current.quantity)} paquetes</strong><span>{money(current.price)} por paquete</span></> : <span>Producto nuevo</span>}</div><ArrowRight size={16} /><div><small>Cambio propuesto</small>{proposal.item ? <><strong>{number(proposal.item.quantity)} paquetes</strong><span>{money(proposal.item.price)} por paquete</span><span>{proposal.item.presentation}</span></> : <strong>Quitar de la lista</strong>}</div></div>{current?.progress?.quantity > 0 ? <p className="notice warning">Ya registraste {number(current.progress.quantity)} paquetes comprados. Ese registro se conserva al aceptar.</p> : null}{buyer ? <div className="button-row"><button className="button primary" disabled={acting} onClick={() => execute(() => queue('decide', { trip_id: board.trip_id, proposal_id: proposal.id, accept: true, expected_plan_version: current?.plan_version || 0 }), 'Decisión guardada para sincronizar.')}><Check size={18} />Aceptar</button><button className="button secondary" disabled={acting} onClick={() => execute(() => queue('decide', { trip_id: board.trip_id, proposal_id: proposal.id, accept: false }), 'Decisión guardada para sincronizar.')}>Descartar propuesta</button></div> : <p className="help">La persona a cargo revisará este cambio.</p>}</article>;
        })}</section> : <>
          {board.status === 'draft' ? <div className="draft-actions">{profile.can_buy ? <button className="button primary" disabled={!online || acting || outbox.length > 0 || !summary.count} onClick={() => execute(() => model.direct('start', { expected_revision: board.revision }), 'Compra iniciada. Ya podés guardar el avance sin señal.')}><ShoppingBasket size={18} />Iniciar compra</button> : <p className="help">La persona autorizada puede iniciar la compra.</p>}{planner && Object.keys(board.source_items).length ? <button className="text-button" disabled={!online || acting || outbox.length > 0} onClick={() => { if (window.confirm('¿Incorporar el carrito recibido a esta lista? Los pendientes se combinan por producto, sin sumar dos veces las mismas cantidades.')) execute(() => model.direct('import_current', { expected_revision: board.revision }), 'Carrito incorporado a la lista.'); }}>Usar carrito recibido</button> : null}</div> : null}
          <div className="search-row"><div className="search-box"><Search size={18} /><input aria-label="Buscar producto" placeholder="Buscar por nombre o código" value={query} onChange={(e) => setQuery(e.target.value)} /></div>{planner ? <button className="icon-button add-button" aria-label="Agregar producto" onClick={() => setForm({ type: 'plan' })}><Plus /></button> : null}</div>
          <div className="filters">{[['pending', 'Pendientes'], ['done', 'Comprados'], ['all', 'Todos']].map(([id, title]) => <button key={id} aria-pressed={filter === id} className={filter === id ? 'selected' : ''} onClick={() => setFilter(id)}>{title}</button>)}</div>
          {!rows.length ? <div className="empty"><Package size={36} /><h3>{query ? 'No encontramos ese producto.' : !summary.count ? 'Esperando el carrito.' : 'No hay productos en este filtro.'}</h3><p>{!summary.count ? 'Abrí Rebu en la computadora y conectá Casa Alberto para recibir la lista. También podés agregar productos manualmente.' : 'Probá otra búsqueda o cambiá el filtro.'}</p></div> : <div className="product-list">{rows.map((item) => <article className={`product-row ${item.progress?.quantity > 0 ? 'bought' : ''}`} key={item.id}><ProductPhoto item={item} uid={identity.uid} /><div className="product-content"><p className="product-code">{item.code ? `CÓD. ${item.code}` : 'AGREGADO MANUAL'}{item.replaces_id ? ' · REEMPLAZO' : ''}</p><h3>{item.title}</h3><PackageLabel item={item} /><div className="price-line"><span>{money(item.price)} / paq.</span><strong>{money(Math.round(item.price * item.quantity))}</strong></div>{item.progress?.status !== 'pending' ? <p className={`item-state ${item.progress?.status === 'missing' ? 'missing' : ''}`}>{item.progress?.status === 'missing' ? 'No había' : `${number(item.progress?.quantity)} paquetes comprados${remaining(item) > 0 ? ` · faltan ${number(remaining(item))}` : ''}`}</p> : null}{item.progress?.note ? <p className="item-note">{item.progress.note}</p> : null}<div className="row-actions">{buyer ? <button className="button record-button" onClick={() => setForm({ type: 'progress', item })}>{item.progress?.status === 'pending' ? 'Registrar compra' : 'Editar registro'}</button> : null}{planner ? <button className="text-button" onClick={() => setForm({ type: 'plan', item })}>{board.status === 'active' ? 'Proponer cambio' : 'Editar'}</button> : null}{buyer ? <button className="text-button" onClick={() => setForm({ type: 'plan', replacement: item })}>Reemplazar</button> : null}</div></div></article>)}</div>}
          <div className="list-total"><span>Estimado de la lista</span><strong>{money(summary.estimated)}</strong></div>
          {buyer ? <button className="button primary full finish-button" disabled={!online || Boolean(outbox.length) || proposals.length > 0} onClick={() => setForm({ type: 'finish' })}>Revisar y finalizar compra<ArrowRight size={18} /></button> : null}
          {buyer && proposals.length > 0 ? <button className="button warning-button full" onClick={() => setPage('changes')}>Revisar {proposals.length} cambios pendientes</button> : null}
        </>}
      </>}
    </main>
    {form?.type === 'progress' || form?.type === 'recover' ? <ProgressForm key={`${form.item.id}:${form.type}`} item={form.item} board={board} onClose={() => setForm(null)} onSave={(action, payload) => queue(action, payload, null, form.op?.id)} /> : null}
    {form?.type === 'plan' ? <PlanForm key={form.item?.id || form.replacement?.id || 'new'} item={form.item} replacement={form.replacement} uid={identity.uid} board={board} onSave={(action, payload, photo) => queue(action, payload, payload.item ? photo || form.op?.photo : null, form.op?.id)} onClose={() => setForm(null)} buyer={buyer} initialPhoto={form.op?.photo} /> : null}
    {form?.type === 'finish' ? <FinishForm board={board} estimated={summary.purchased} initial={form.op?.payload} onClose={() => setForm(null)} onFinish={async (payload) => { await model.direct('finish', payload, form.op?.id); setNotice('Compra guardada. Los pendientes elegidos ya están en la próxima lista.'); setPage('history'); }} /> : null}
    {form?.type === 'saved' ? <Modal title="Datos guardados en el celular" onClose={() => setForm(null)}><div className="form-body"><p className="notice">Estos datos todavía no se confirmaron en la compra compartida. Se conservan hasta que los revises o los descartes.</p>{form.op.payload.item ? <><h3>{form.op.payload.item.title}</h3><PackageLabel item={form.op.payload.item} /><p>{money(form.op.payload.item.price)} por paquete</p></> : null}{form.op.payload.progress ? <><p>Cantidad registrada: <strong>{number(form.op.payload.progress.quantity)} paquetes</strong></p><p>Precio por paquete: {form.op.payload.progress.price === null ? 'Sin completar' : money(form.op.payload.progress.price)}</p><p>{form.op.payload.progress.note}</p></> : null}{form.op.action === 'finish' ? <><p className="paid-total">{money(form.op.payload.paid_total)}<small>Total final guardado</small></p><p>{form.op.payload.note}</p></> : null}<button className="button secondary full" onClick={() => setForm(null)}>Cerrar</button></div></Modal> : null}
    <nav className="bottom-nav" aria-label="Secciones de Rebu Compras">{[['list', 'Lista', ShoppingBasket], ['changes', 'Cambios', ListChecks], ['history', 'Historial', History], ['settings', 'Más', Settings]].map(([id, label, Icon]) => <button className={page === id ? 'active' : ''} key={id} onClick={() => setPage(id)} aria-current={page === id ? 'page' : undefined}><span><Icon size={21} />{id === 'changes' && proposals.length ? <b>{proposals.length}</b> : null}</span>{label}</button>)}</nav>
    {page === 'settings' ? <div className="logout-row"><button className="text-button" onClick={async () => { if (outbox.length && !window.confirm('Quedan cambios guardados en este celular. Se conservarán para cuando vuelvas a ingresar con este mismo usuario. ¿Cerrar sesión?')) return; await onLogout(); }}><LogOut size={16} />Cerrar sesión</button></div> : null}
  </div>;
}

export default function App() {
  const [identity, setIdentity] = useState(null); const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    const restore = async () => {
      try {
        const saved = localStorage.getItem('rebu-compras-last-user');
        if (saved) {
          const cached = await store.readCache(saved, 'identity');
          if (alive && cached) { setIdentity(cached); setReady(true); }
        }
        if (!api.client) return;
        const { data, error } = await api.client.auth.getSession();
        if (error) throw error;
        if (data.session) {
          const value = { uid: data.session.user.id, profile: await api.loadProfile() };
          await store.writeCache(value.uid, 'identity', value); localStorage.setItem('rebu-compras-last-user', value.uid);
          if (alive) setIdentity(value);
        } else if (navigator.onLine && alive) { setIdentity(null); localStorage.removeItem('rebu-compras-last-user'); }
      } catch (cause) { if (api.authError(cause) && alive) { setIdentity(null); localStorage.removeItem('rebu-compras-last-user'); } }
      finally { if (alive) setReady(true); }
    };
    restore();
    const crossTab = (event) => {
      if (event.key === 'rebu-compras-last-user') {
        setIdentity(null);
        if (event.newValue) window.location.reload();
      }
    };
    window.addEventListener('storage', crossTab);
    return () => { alive = false; window.removeEventListener('storage', crossTab); };
  }, []);
  if (!ready) return <div className="boot"><LoaderCircle className="spin" /><span>Abriendo Rebu Compras…</span></div>;
  return identity ? <Workspace key={identity.uid} identity={identity} onLogout={async () => { setIdentity(null); await api.logout(); }} /> : <Login onLogin={async (value) => { await store.writeCache(value.uid, 'identity', value); localStorage.setItem('rebu-compras-last-user', value.uid); setIdentity(value); }} />;
}
