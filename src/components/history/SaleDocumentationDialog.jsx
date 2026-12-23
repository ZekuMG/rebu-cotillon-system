import React, { useEffect, useId, useRef, useState } from 'react';
import { Download, FileText, Image, Paperclip, RotateCcw, Trash2, X } from 'lucide-react';
import { supabase } from '../../supabase/client';
import { hasPermission } from '../../utils/userPermissions';
import {
  MAX_SALE_FILES, MAX_SALE_NOTE, SALE_FILE_ACCEPT, decodeSaleFile, encodeSaleFile,
  saleDocumentationError, validateSaleFiles,
} from '../../utils/saleDocumentation';
import usePendingAction from '../../hooks/usePendingAction';
import CompactFormDialog from '../forms/CompactFormDialog';
import AsyncActionButton from '../AsyncActionButton';

function formatSize(size) {
  if (size < 1024) return `${size} B`;
  const megabytes = size >= 1024 * 1024;
  const amount = size / (megabytes ? 1024 * 1024 : 1024);
  return amount.toLocaleString('es-AR', { maximumFractionDigits: 1 }) + (megabytes ? ' MB' : ' KB');
}

async function request(action, args, signal) {
  const timeout = AbortSignal.timeout(30000);
  const { data, error } = await supabase.rpc(action, args)
    .abortSignal(signal ? AbortSignal.any([signal, timeout]) : timeout);
  if (error) throw error;
  if (data == null) throw new Error('Respuesta incompleta.');
  return data;
}

function downloadFile(file, content) {
  const url = URL.createObjectURL(decodeSaleFile(file, content));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export default function SaleDocumentationDialog({
  transaction, currentUser, offline, ensureSession, onClose, onSaved,
}) {
  const saleId = transaction.id;
  const noteId = useId();
  const picker = useRef(null);
  const alert = useRef(null);
  const session = useRef(null);
  const [original, setOriginal] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [note, setNote] = useState('');
  const [added, setAdded] = useState([]);
  const [removed, setRemoved] = useState([]);
  const [error, setError] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const { isPending, runAction } = usePendingAction();
  const busy = isPending('save') || isPending('check') || isPending('download');
  const editable = original?.editable && transaction.status !== 'voided' && hasPermission(currentUser, 'history.editSale');
  const dirty = original && (note !== original.note || added.length > 0 || removed.length > 0);
  const kept = original?.files.filter(file => !removed.includes(file.id)) ?? [];
  const activeFiles = [...kept, ...added];

  useEffect(() => {
    const controller = new AbortController();
    session.current = controller.signal;
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (offline || original) return;
    const controller = new AbortController();
    setError('');
    request('get_sale_documentation', { p_sale_id: saleId }, controller.signal)
      .then(data => {
        if (controller.signal.aborted) return;
        setOriginal(data);
        setNote(data.note);
      })
      .catch(err => {
        if (!controller.signal.aborted) setError(saleDocumentationError(err, 'No se pudo cargar la documentación. Reintentá.'));
      });
    return () => controller.abort();
  }, [saleId, offline, original, attempt]);

  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);

  const close = () => {
    if (busy) return;
    if (dirty) setConfirmDiscard(true);
    else onClose();
  };

  const addFiles = (files) => {
    if (!editable || busy || !files.length) return;
    void runAction('check', async () => {
      try {
        await validateSaleFiles(activeFiles, files);
        setAdded(previous => [...previous, ...files]);
        setError('');
      } catch (err) {
        setError(err instanceof DOMException ? 'No se pudo leer el archivo. Volvé a elegirlo.' : err.message);
      }
    });
  };

  const toggleRemoval = async file => {
    setError('');
    if (!removed.includes(file.id)) {
      setRemoved(previous => [...previous, file.id]);
      return;
    }
    try {
      await validateSaleFiles([...activeFiles, file], []);
      setRemoved(previous => previous.filter(id => id !== file.id));
    } catch (err) {
      setError(err.message);
    }
  };

  const download = file => runAction('download', async () => {
    const signal = session.current;
    setError('');
    try {
      const content = await request('download_sale_attachment', { p_sale_id: saleId, p_file_id: file.id }, signal);
      if (!signal.aborted) downloadFile(file, content);
    } catch (err) {
      setError(saleDocumentationError(err, 'No se pudo descargar el archivo. Revisá tu conexión y reintentá.'));
    }
  });

  const save = event => {
    event.preventDefault();
    if (!editable || offline || busy || !dirty || confirmDiscard) return;
    void runAction('save', async () => {
      const signal = session.current;
      setError('');
      try {
        if (!await ensureSession()) {
          setError('No se pudo verificar la sesión. Revisá la conexión y reintentá.');
          return;
        }
        const files = await Promise.all(added.map(encodeSaleFile));
        if (signal.aborted) return;
        const revision = await request('save_sale_documentation', {
          p_sale_id: saleId,
          p_revision: original.revision,
          p_note: note.trim(),
          p_remove_ids: removed,
          p_files: files,
        }, signal);
        if (signal.aborted) return;
        if (revision !== original.revision + 1) throw new Error('Revisión no confirmada.');
      } catch (err) {
        setError(saleDocumentationError(err, 'No se pudo confirmar el guardado. Revisá la conexión y reintentá.'));
        return;
      }
      onSaved();
      onClose();
    });
  };

  return <>
    <CompactFormDialog
      className="sale-documentation-dialog" layer={230}
      title={`Notas y adjuntos · Venta #${String(saleId).padStart(6, '0')}`}
      closeLabel="Cerrar notas y adjuntos" cancelLabel={editable ? 'Cancelar' : 'Cerrar'}
      onClose={close} onSubmit={save} busy={busy}
      actions={editable && (
        <AsyncActionButton type="submit" pending={isPending('save')} loadingLabel="Guardando…"
          disabled={!dirty || offline || busy}>Guardar cambios</AsyncActionButton>
      )}
    >
      {offline && <p role="status" className="sale-docs-warning">
        Sin conexión. Volvé a conectarte para consultar o guardar la documentación.
      </p>}
      {!original && !offline && !error && <p role="status">Cargando notas y adjuntos…</p>}
      {original && <>
        <div className="compact-form-field">
          <div className="sale-docs-heading">
            <label htmlFor={noteId}>Nota interna</label>
            {editable && <span>{note.length} / {MAX_SALE_NOTE}</span>}
          </div>
          <textarea id={noteId} name="saleNote" autoComplete="off" rows={3}
            value={note} onChange={event => setNote(event.target.value)} readOnly={!editable}
            maxLength={MAX_SALE_NOTE} placeholder={editable ? 'N.º de factura, datos del pedido o indicaciones…' : 'Sin nota interna'} />
          <p className="compact-form-help">{editable
            ? 'Se guarda por separado de la venta. La nota y los archivos no salen en el ticket.'
            : 'Solo lectura. La nota y los archivos no salen en el ticket.'}</p>
        </div>
        <section className="sale-docs-files" aria-label="Archivos adjuntos"
          onDragOver={event => event.preventDefault()}
          onDrop={event => { event.preventDefault(); addFiles(Array.from(event.dataTransfer.files)); }}>
          <div className="sale-docs-heading">
            <h4>Archivos adjuntos</h4>
            <span aria-live="polite">{activeFiles.length} / {MAX_SALE_FILES} · {formatSize(activeFiles.reduce((sum, file) => sum + file.size, 0))}</span>
          </div>
          {editable && <>
            <input hidden ref={picker} type="file" multiple accept={SALE_FILE_ACCEPT} aria-label="Seleccionar archivos"
              onChange={event => {
                addFiles(Array.from(event.target.files));
                event.target.value = '';
              }} />
            <button type="button" className="sale-docs-picker" onClick={() => picker.current.click()}
              disabled={activeFiles.length >= MAX_SALE_FILES}>
              <Paperclip aria-hidden="true" size={15} />
              <strong>{activeFiles.length >= MAX_SALE_FILES ? 'Límite de archivos alcanzado' : 'Adjuntar archivos'}</strong>
              <span>PDF, JPG, PNG o WebP · Hasta 8&nbsp;MB en total</span>
            </button>
          </>}
          {!editable && !original.files.length && <p className="compact-form-help">Sin archivos adjuntos.</p>}
          <ul>
            {[...original.files, ...added].map((file, index) => {
              const deleted = removed.includes(file.id);
              const Icon = /\.pdf$/i.test(file.name) ? FileText : Image;
              return <li key={file.id || `new-${index}`} className={deleted ? 'is-removed' : ''}>
                <Icon aria-hidden="true" size={16} />
                <div>
                  <span title={file.name}>{file.name}</span>
                  <small>{formatSize(file.size)}{deleted ? ' · Se quitará al guardar' : !file.id ? ' · Nuevo' : ''}</small>
                </div>
                {file.id && !deleted && <button type="button" title="Descargar" aria-label={`Descargar ${file.name}`}
                  disabled={offline} onClick={() => download(file)}><Download size={15} aria-hidden="true" /></button>}
                {editable && <button type="button" className={deleted ? '' : 'sale-docs-remove'}
                  title={deleted ? 'Deshacer' : 'Quitar'} aria-label={`${deleted ? 'Restaurar' : 'Quitar'} ${file.name}`}
                  onClick={() => {
                    if (file.id) void toggleRemoval(file);
                    else { setAdded(added.filter(item => item !== file)); setError(''); }
                  }}>
                  {deleted ? <><RotateCcw size={14} aria-hidden="true" /> Deshacer</>
                    : file.id ? <Trash2 size={15} aria-hidden="true" /> : <X size={15} aria-hidden="true" />}
                </button>}
              </li>;
            })}
          </ul>
        </section>
        {isPending('download') && <p role="status">Descargando archivo…</p>}
      </>}
      {error && <p ref={alert} role="alert" className="compact-form-error">{error}</p>}
      {!original && error && !offline && <button type="button" className="history-control history-button"
        onClick={() => setAttempt(value => value + 1)}>Reintentar</button>}
    </CompactFormDialog>
    {confirmDiscard && <CompactFormDialog
      className="compact-form-delete-dialog" layer={240}
      title="¿Descartar los cambios?" closeLabel="Volver a la documentación" cancelLabel="Seguir editando"
      onClose={() => setConfirmDiscard(false)} onSubmit={event => { event.preventDefault(); onClose(); }}
      actions={<button type="submit">Descartar cambios</button>}>
      <p className="text-xs">Se perderán los cambios que hiciste en la nota y los adjuntos.</p>
    </CompactFormDialog>}
  </>;
}
