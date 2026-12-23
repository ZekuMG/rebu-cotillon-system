import { useEffect, useRef, useState } from 'react';
import { Package, X, Camera } from 'lucide-react';
import { money, number, decimal, remaining } from './model.js';
import { photo, compressPhoto } from './photos.js';
import { writeCache } from './store.js';

// Intent: Ramiro reads package labels standing in the wholesaler and records a
// purchase one-handed. Cold paper / blue-night ink and Rebu fuchsia follow the
// existing counter system; quiet borders, Segoe UI, tabular amounts, 4px spacing.
export function ProductPhoto({ item, uid }) {
  const [local, setLocal] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true; let objectUrl;
    setLocal(''); setFailed(false);
    if (item.photo_path) photo(uid, item.photo_path).then((blob) => {
      if (alive) { objectUrl = URL.createObjectURL(blob); setLocal(objectUrl); }
    }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [uid, item.photo_path, item.image_url]);
  const source = local || (!item.photo_path && item.image_url);
  return <div className="product-photo">{source && !failed ? <img src={source} alt="" onError={() => setFailed(true)} /> : <Package size={25} aria-hidden="true" />}</div>;
}
export function PackageLabel({ item }) {
  return <span className="package-label">{number(item.quantity)} {item.quantity === 1 ? 'paquete' : 'paquetes'}{item.pack_size ? <> × {number(item.pack_size)} <span>· {number(item.quantity * item.pack_size)} un.</span></> : item.presentation ? <> · {item.presentation}</> : ' · Presentación sin confirmar'}</span>;
}
export function Modal({ title, children, onClose, dirty = false }) {
  const ref = useRef(null);
  const close = () => { if (!dirty || window.confirm('Tenés cambios sin guardar. ¿Querés salir de este formulario?')) onClose(); };
  useEffect(() => {
    ref.current.showModal();
    const node = ref.current;
    return () => { if (node.open) node.close(); };
  }, []);
  return <dialog ref={ref} className="modal" onCancel={(event) => { event.preventDefault(); close(); }} aria-label={title}>
    <header className="modal-header"><h2>{title}</h2><button type="button" className="icon-button" aria-label="Cerrar" onClick={close}><X /></button></header>
    {children}
  </dialog>;
}
function ErrorMessage({ value }) { return value ? <p className="notice danger" role="alert">{value}</p> : null; }

export function ProgressForm({ item, board, onSave, onClose }) {
  const initial = item.progress || {};
  const [quantity, setQuantity] = useState(String(initial.quantity || item.quantity).replace('.', ','));
  const [price, setPrice] = useState(initial.price === null || initial.price === undefined ? '' : String(initial.price / 100).replace('.', ','));
  const [note, setNote] = useState(initial.note || '');
  const [missing, setMissing] = useState(initial.status === 'missing');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [dirty, setDirty] = useState(false);
  const save = async (event) => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const qty = missing ? 0 : decimal(quantity);
      await onSave('progress', { trip_id: board.trip_id, item_id: item.id, expected_progress_version: initial.version || 0,
        progress: { quantity: qty, price: price.trim() ? decimal(price, { money: true }) : null,
          note, status: missing ? 'missing' : qty === 0 ? 'pending' : qty < item.quantity ? 'partial' : 'bought' } });
      onClose();
    } catch (cause) { setError(cause.message); } finally { setBusy(false); }
  };
  return <Modal title="Registrar compra" onClose={onClose} dirty={dirty}>
    <form onSubmit={save} className="form-body" onChange={() => setDirty(true)}>
      <h3>{item.title}</h3><PackageLabel item={item} />
      <label className="check"><input type="checkbox" checked={missing} onChange={(event) => setMissing(event.target.checked)} />No había este producto</label>
      <label>Cantidad comprada <span>en paquetes de esta presentación</span><input inputMode="decimal" value={quantity} disabled={missing} onChange={(event) => setQuantity(event.target.value)} required={!missing} /></label>
      <label>Precio pagado por paquete <span>opcional; pesos, sin separador de miles</span><input inputMode="decimal" value={price} placeholder={`Precio del carrito: ${money(item.price)}`} onChange={(event) => setPrice(event.target.value)} /></label>
      <label>Nota <span>opcional</span><textarea maxLength={1000} rows={3} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Color, cantidad que faltó, observaciones…" /></label>
      <ErrorMessage value={error} /><button className="button primary full" disabled={busy}>{busy ? 'Guardando…' : 'Guardar registro'}</button>
      <p className="help">El registro se guarda primero en este celular y se sincroniza cuando hay conexión.</p>
    </form>
  </Modal>;
}

export function PlanForm({ item, replacement, uid, board, onSave, onClose, buyer, initialPhoto }) {
  const id = useRef(item?.id || `manual:${crypto.randomUUID()}`).current;
  const [title, setTitle] = useState(item?.title || '');
  const [presentation, setPresentation] = useState(item?.presentation || '');
  const [quantity, setQuantity] = useState(String(item?.quantity || 1).replace('.', ','));
  const [price, setPrice] = useState(item ? String(item.price / 100).replace('.', ',') : '');
  const [pack, setPack] = useState(item?.pack_size ? String(item.pack_size) : '');
  const [image, setImage] = useState(initialPhoto || null);
  const [photoChanged, setPhotoChanged] = useState(false);
  const [processingPhoto, setProcessingPhoto] = useState(false);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [dirty, setDirty] = useState(false);
  const save = async (remove = false) => {
    setBusy(true); setError('');
    try {
      const next = remove ? null : {
        ...item, id, title: title.trim(), presentation: presentation.trim(), quantity: decimal(quantity, { zero: false }), price: decimal(price, { money: true }),
        pack_size: pack.trim() ? decimal(pack, { zero: false }) : null, code: item?.code || '', image_url: item?.image_url || '',
        photo_path: photoChanged || (image && !item?.photo_path) ? `${uid}/${board.id}/${crypto.randomUUID()}.jpg` : item?.photo_path || '', replaces_id: replacement?.id || item?.replaces_id || null,
      };
      if (!remove && !next.title) throw new Error('Escribí el nombre del producto.');
      if (image && !remove) await writeCache(uid, `photo:${next.photo_path}`, image);
      await onSave('plan', { trip_id: board.trip_id, item_id: id, expected_plan_version: item?.plan_version || 0, remove, item: next, accept_own: Boolean(buyer) }, remove ? null : image);
      onClose();
    } catch (cause) { setError(cause.message); } finally { setBusy(false); }
  };
  return <Modal title={replacement ? 'Agregar reemplazo' : item ? 'Editar lista' : 'Agregar producto'} onClose={onClose} dirty={dirty}>
    <form className="form-body" onSubmit={(event) => { event.preventDefault(); save(); }} onChange={() => setDirty(true)}>
      {replacement ? <p className="notice">Reemplaza a <strong>{replacement.title}</strong>. Registrá por separado cuánto conseguiste del producto original.</p> : null}
      {board.status === 'active' && !buyer ? <p className="notice warning">La persona a cargo deberá aceptar esta propuesta para incorporarla a la compra en curso.</p> : null}
      <label>Nombre<input required maxLength={500} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label>Presentación<input maxLength={300} value={presentation} onChange={(e) => setPresentation(e.target.value)} placeholder="Ej.: paquete x12 unidades" /></label>
      <div className="form-grid"><label>Paquetes<input required inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} /></label><label>Unidades por paquete <span>si se conoce</span><input inputMode="decimal" value={pack} onChange={(e) => setPack(e.target.value)} /></label></div>
      <label>Precio por paquete <span>pesos, sin separador de miles</span><input required inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
      <label className="photo-input"><Camera size={18} />{processingPhoto ? 'Preparando foto…' : image ? 'Foto preparada · cambiar' : 'Agregar foto opcional'}<input type="file" accept="image/*" capture="environment" disabled={processingPhoto} onChange={async (e) => { setProcessingPhoto(true); try { if (e.target.files[0]) { setImage(await compressPhoto(e.target.files[0])); setPhotoChanged(true); } } catch (cause) { setError(cause.message); } finally { setProcessingPhoto(false); } }} /></label>
      <ErrorMessage value={error} /><button className="button primary full" disabled={busy || processingPhoto}>{busy ? 'Guardando…' : board.status === 'active' && !buyer ? 'Enviar propuesta' : 'Guardar en la lista'}</button>
      {item ? <button className="button danger-outline full" type="button" disabled={busy || processingPhoto} onClick={() => { if (window.confirm(`¿Quitar «${item.title}» de la lista?`)) save(true); }}>{board.status === 'active' && !buyer ? 'Proponer quitar producto' : 'Quitar de la lista'}</button> : null}
    </form>
  </Modal>;
}

export function FinishForm({ board, estimated, onFinish, onClose, initial }) {
  const [paid, setPaid] = useState(initial ? String(initial.paid_total / 100).replace('.', ',') : ''); const [note, setNote] = useState(initial?.note || ''); const [carry, setCarry] = useState((initial?.carry_ids || []).filter((id) => board.items[id] && remaining(board.items[id]) > 0));
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const pending = Object.values(board.items).filter((i) => remaining(i) > 0);
  return <Modal title="Finalizar compra" onClose={onClose} dirty={Boolean(paid || note || carry.length)}>
    <form className="form-body" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setError('');
      try { await onFinish({ trip_id: board.trip_id, expected_revision: board.revision, paid_total: decimal(paid, { money: true }), note, carry_ids: carry }); onClose(); }
      catch (cause) { setError(cause.message); } finally { setBusy(false); }
    }}>
      <p className="summary-line">Subtotal de lo comprado <strong>{money(estimated)}</strong></p>
      <label>Total final del comprobante <span>incluí los impuestos, descuentos y demás ajustes; pesos sin separador de miles</span><input required inputMode="decimal" value={paid} onChange={(e) => setPaid(e.target.value)} /></label>
      <label>Detalle de los ajustes o nota <span>opcional</span><textarea maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      {pending.length ? <fieldset><legend>Elegí los pendientes para la próxima lista</legend>{pending.map((i) => <label className="check pending-check" key={i.id}><input type="checkbox" checked={carry.includes(i.id)} onChange={(e) => setCarry((old) => e.target.checked ? [...old, i.id] : old.filter((v) => v !== i.id))} /><span>{i.title}<small>{number(remaining(i))} paquetes pendientes</small></span></label>)}</fieldset> : <p className="notice success">No quedaron cantidades pendientes.</p>}
      <ErrorMessage value={error} /><button className="button primary full" disabled={busy}>{busy ? 'Guardando…' : 'Guardar compra en el historial'}</button>
      <p className="help">Esta compra no modifica el stock de Rebu.</p>
    </form>
  </Modal>;
}
