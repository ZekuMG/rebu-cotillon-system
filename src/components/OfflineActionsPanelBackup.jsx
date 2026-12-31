import React, { useLayoutEffect, useRef, useState } from 'react';
import { Download, LockKeyhole, Upload } from 'lucide-react';
import { formatDateAR, formatTimeAR } from '../utils/helpers';
import {
  commitOfflineRestore, decryptOfflineBackup, encryptOfflineBackup, MAX_OFFLINE_BACKUP_BYTES,
  MIN_BACKUP_PASSWORD, previewOfflineRestore,
} from '../utils/offlineActionBackup';

const download = bytes => {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `Rebu-pendientes-${new Date().toISOString().slice(0, 19).replaceAll(':', '-')}.rebu`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
};

export default function OfflineActionsPanelBackup({ mode, backup, busy, onBack }) {
  const saving = mode === 'save';
  const [preview, setPreview] = useState(null);
  const [failure, setFailure] = useState('');
  const firstField = useRef(null);
  const previewTitle = useRef(null);
  const active = useRef(false);
  const sending = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    (previewTitle.current || firstField.current)?.focus();
    return () => { active.current = false; };
  }, [preview]);

  const submit = async event => {
    event.preventDefault();
    if (busy || sending.current) return;
    sending.current = true;
    setFailure('');
    const controls = event.currentTarget.elements;
    try {
      await backup.exclusive(async queue => {
        if (!active.current) return;
        if (preview) {
          const added = commitOfflineRestore(window.localStorage, preview);
          onBack(`Se recuperaron ${added} pendientes en esta PC. Revisalos antes de continuar.`, preview.additions[0]?.id);
          return;
        }
        const credentials = {
          ownerId: String(backup.ownerId), project: import.meta.env.VITE_SUPABASE_URL,
          password: controls.namedItem('backup-password').value,
        };
        if (saving) {
          if (credentials.password !== controls.namedItem('backup-repeat').value) throw new Error('Las claves no coinciden.');
          const bytes = await encryptOfflineBackup(queue.read(), credentials);
          if (!active.current) return;
          download(bytes);
          onBack('Descarga solicitada. Comprobá que el archivo .rebu esté guardado antes de cerrar.');
        } else {
          const file = controls.namedItem('backup-file').files[0];
          if (!file || file.size > MAX_OFFLINE_BACKUP_BYTES) throw new Error('Elegí un archivo .rebu de hasta 32 MB.');
          const data = await decryptOfflineBackup(new Uint8Array(await file.arrayBuffer()), credentials);
          if (active.current) setPreview(previewOfflineRestore(window.localStorage, data));
        }
      });
    } catch (error) {
      if (!active.current) return;
      setFailure(error.message || 'No se pudo completar la operación. Conservá tu copia.');
      if (preview) setPreview(null);
      else window.requestAnimationFrame(() => firstField.current?.focus());
    } finally {
      sending.current = false;
    }
  };

  return (
    <form className="offline-backup" onSubmit={submit}>
      {preview ? <>
        <h3 tabIndex={-1} ref={previewTitle}>Copia del {formatDateAR(preview.createdAt)} a las {formatTimeAR(preview.createdAt)}</h3>
        <p>{preview.additions.length
          ? 'Se agregarán a esta PC para revisión. No se enviará ninguna operación.'
          : 'Todos los pendientes de esta copia ya están registrados en esta PC.'}</p>
        <dl>
          <div><dt>Ventas para verificar</dt><dd>{preview.sales}</dd></div>
          <div><dt>Acciones para revisar sin reenviar</dt><dd>{preview.additions.length - preview.sales}</dd></div>
          <div><dt>Ya registrados en esta PC</dt><dd>{preview.skipped}</dd></div>
        </dl>
        {preview.additions.length > 0 && <p>Usá una sola PC para resolver estos pendientes. Si aplicaste cambios después de guardar la copia, comprobá el historial.</p>}
      </> : <>
        <h3><LockKeyhole size={16} aria-hidden="true" />{saving ? 'Crear respaldo cifrado' : 'Recuperar pendientes'}</h3>
        <p id="backup-help">{saving
          ? 'Se guardarán todos los pendientes de esta PC. Elegí una clave de al menos 12 caracteres y guardala aparte. Sin ella no se puede abrir la copia.'
          : 'Usá un archivo .rebu de este negocio, la misma cuenta que lo creó y la clave del respaldo. Primero vas a revisar su contenido.'}</p>
        {!saving && <label>Archivo de respaldo
          <input ref={firstField} type="file" name="backup-file" accept=".rebu" required disabled={busy} />
        </label>}
        <div className="offline-backup-fields">
          <label>Clave del respaldo
            <input type="password" name="backup-password" required spellCheck={false} disabled={busy}
              ref={saving ? firstField : null} autoComplete="new-password" minLength={MIN_BACKUP_PASSWORD} aria-describedby="backup-help" />
          </label>
          {saving && <label>Repetir clave
            <input type="password" name="backup-repeat" autoComplete="new-password" required disabled={busy} minLength={MIN_BACKUP_PASSWORD} />
          </label>}
        </div>
      </>}
      {failure && <p className="offline-actions-error" role="alert">{failure}</p>}
      <footer>
        <button type="button" disabled={busy} onClick={() => onBack()}>Volver</button>
        {(!preview || preview.additions.length > 0) && <button type="submit" className="offline-action-confirm" disabled={busy}>
          {saving ? <Download size={15} aria-hidden="true" /> : <Upload size={15} aria-hidden="true" />}
          {busy ? 'Procesando…' : saving ? 'Descargar respaldo' : preview ? 'Recuperar en esta PC' : 'Revisar respaldo'}
        </button>}
      </footer>
    </form>
  );
}
