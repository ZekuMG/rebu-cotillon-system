import React, { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

export default function HistoryUserFilter({ label, options, selectedOption, onChange }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const container = useRef(null);
  const trigger = useRef(null);
  const list = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const initial = list.current?.querySelector('[aria-selected="true"]') || list.current?.querySelector('[role="option"]');
    initial?.focus();
    const outside = (event) => {
      if (!container.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  const choose = (value) => {
    onChange(value);
    setOpen(false);
    trigger.current?.focus();
  };

  const handleKey = (event) => {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    if (!open) { setOpen(true); return; }
    const items = [...list.current.querySelectorAll('[role="option"]')];
    const current = items.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  };

  return (
    <div ref={container} className="history-user-filter" onKeyDown={handleKey}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
      <button ref={trigger} type="button" className="history-control history-user-trigger"
        title={selectedOption?.displayName || 'Todos los usuarios'}
        aria-label={`${label}: ${selectedOption?.displayName || 'Todos los usuarios'}`}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => setOpen((current) => !current)}>
        {selectedOption?.color && <span className="history-user-dot" style={{ backgroundColor: selectedOption.color }} />}
        <span className="truncate">{selectedOption?.displayName || 'Todos los usuarios'}</span>
        <ChevronDown size={12} aria-hidden="true" className="ml-auto shrink-0" />
      </button>
      {open && <div ref={list} id={id} role="listbox" aria-label={label} className="history-user-options custom-scrollbar">
        <button type="button" role="option" tabIndex={-1} aria-selected={!selectedOption} onClick={() => choose('')}>Todos los usuarios</button>
        {options.map((option) => <button key={option.key} type="button" role="option" tabIndex={-1}
          aria-selected={selectedOption?.key === option.key} title={option.displayName} onClick={() => choose(option.key)}>
          <span className="history-user-dot" style={{ backgroundColor: option.color }} />
          <span className="min-w-0 leading-tight [overflow-wrap:anywhere]">{option.displayName}</span>
        </button>)}
      </div>}
    </div>
  );
}
