import React from 'react';
import { Paperclip } from 'lucide-react';
import { canDocumentSale } from '../../utils/saleDocumentation';

export default function SaleDocumentationButton({ transaction, onOpen, compact, documented, disabled }) {
  if (!onOpen || !canDocumentSale(transaction)) return null;
  const hint = documented ? 'Ver nota o archivos guardados' : 'Notas y adjuntos';
  return (
    <button
      type="button"
      onClick={() => onOpen(transaction)}
      disabled={disabled}
      title={hint}
      aria-haspopup="dialog"
      aria-label={compact ? `Notas y adjuntos de venta #${transaction.id}${documented ? ' · Con documentación' : ''}` : undefined}
      className={`history-control history-button sale-docs-button ${compact ? 'is-compact' : ''} ${documented ? 'has-docs' : ''}`}
    >
      <Paperclip size={compact ? 13 : 14} aria-hidden="true" />
      {!compact && 'Notas y adjuntos'}
    </button>
  );
}
