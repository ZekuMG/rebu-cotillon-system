import React, { useId, useRef } from 'react';
import { X } from 'lucide-react';
import useDialogFocus from '../../hooks/useDialogFocus';

export default function CompactFormDialog({ title, closeLabel, cancelLabel = 'Cancelar', onClose, onSubmit, busy = false, layer = 50, className = '', children, actions }) {
  const titleId = useId();
  const dialog = useRef(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  useDialogFocus(dialog, onClose, busyRef);

  return (
    <div className="fixed inset-0 flex items-center justify-center bg-black/60 p-2 sm:p-4 backdrop-blur-sm" style={{ zIndex: layer }}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-busy={busy} tabIndex={-1}
        className={`record-dialog compact-form-dialog ${className}`}>
        <header className="compact-form-header">
          <h3 id={titleId}>{title}</h3>
          <button type="button" aria-label={closeLabel} disabled={busy} onClick={onClose}><X size={18} aria-hidden="true" /></button>
        </header>
        <form className="compact-form" onSubmit={onSubmit}>
          <fieldset className="compact-form-body custom-scrollbar" disabled={busy}>{children}</fieldset>
          <fieldset className="compact-form-footer" disabled={busy}>
            <button type="button" onClick={onClose}>{cancelLabel}</button>
            {actions}
          </fieldset>
        </form>
      </div>
    </div>
  );
}
