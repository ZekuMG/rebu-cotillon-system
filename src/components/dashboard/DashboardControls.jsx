// src/components/dashboard/DashboardControls.jsx
// ♻️ REFACTOR: Extraído de DashboardView.jsx — GlobalTimeSwitch + LayoutManagerControls

import React from 'react';
import {
  Calendar,
  CalendarDays,
  CalendarRange,
  Clock,
  History,
  Save,
  RotateCcw,
} from 'lucide-react';

const compactDate = new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit' });
const compactDatedYear = new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' });

const formatCompactRange = ({ start, end }) => {
  if (start.toDateString() === end.toDateString()) return compactDatedYear.format(end);
  const startFormatter = start.getFullYear() === end.getFullYear() ? compactDate : compactDatedYear;
  return `${startFormatter.format(start)}–${compactDatedYear.format(end)}`;
};

export const GlobalTimeSwitch = ({
  globalFilter,
  setGlobalFilter,
  rangeMode,
  setRangeMode,
  dashboardRange,
  availableFilters = ['day', 'week', 'month', 'year'],
}) => {
  const periodOptions = [
    { id: 'day', label: 'Día', Icon: Clock },
    { id: 'week', label: 'Semana', Icon: Calendar },
    { id: 'month', label: 'Mes', Icon: CalendarRange },
    { id: 'year', label: 'Año', Icon: CalendarDays },
  ].filter((option) => availableFilters.includes(option.id));
  const modeOptions = [
    { id: 'rolling', label: 'Recientes', Icon: History, title: 'Usar los últimos días o meses' },
    { id: 'calendar', label: 'Calendario', Icon: CalendarDays, title: 'Contar desde el inicio del período calendario' },
  ];
  const buttonClass = (selected) => `flex h-[26px] items-center justify-center gap-1 whitespace-nowrap rounded px-[7px] text-[11px] font-bold transition-colors focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fuchsia-500 ${
    selected
      ? 'bg-slate-800 text-white shadow-sm'
      : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700'
  }`;
  const rangeTitle = `${dashboardRange.label} · ${dashboardRange.rangeLabel}`;

  return (
    <div className="dashboard-time-switch flex h-[34px] max-w-full items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-[3px]" role="group" aria-label="Período del panel">
        <div className="flex shrink-0" role="group" aria-label="Tipo de período">
          {modeOptions.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setRangeMode(option.id)}
              aria-pressed={rangeMode === option.id}
              title={option.title}
              className={buttonClass(rangeMode === option.id)}
            >
              <option.Icon className="shrink-0" size={12} aria-hidden="true" />
              {option.label}
            </button>
          ))}
        </div>
        <span className="h-4 w-px shrink-0 bg-slate-200" aria-hidden="true" />
        <div className="flex shrink-0" role="group" aria-label="Duración del período">
          {periodOptions.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setGlobalFilter(option.id)}
              aria-pressed={globalFilter === option.id}
              className={buttonClass(globalFilter === option.id)}
            >
              <option.Icon className="hidden shrink-0 lg:block" size={12} aria-hidden="true" />
              {option.label}
            </button>
          ))}
        </div>
        <span className="h-4 w-px shrink-0 bg-slate-200" aria-hidden="true" />
        <p className="m-0 min-w-0 px-1 text-[11px] font-semibold tabular-nums text-[var(--rebu-text-secondary)]" title={rangeTitle} aria-live="polite" aria-atomic="true">
          <span className="sr-only">{rangeTitle}</span>
          <span className="hidden md:inline" aria-hidden="true">{dashboardRange.label} · </span>
          <span aria-hidden="true">{formatCompactRange(dashboardRange)}</span>
        </p>
    </div>
  );
};

export const LayoutManagerControls = ({ isAdmin, hasUnsavedChanges, onSave, onRestore }) => {
  if (!isAdmin || !hasUnsavedChanges) return null;

  return (
    <div className="flex gap-2 animate-in fade-in slide-in-from-right-2 duration-200">
      <button
        onClick={onRestore}
        className="p-2 rounded-lg bg-white border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-700 shadow-sm transition-all"
        title="Deshacer cambios (Restaurar)"
      >
        <RotateCcw size={16} />
      </button>
      <button
        onClick={onSave}
        className="p-2 rounded-lg bg-blue-600 text-white border border-blue-600 shadow-md hover:bg-blue-700 transition-all"
        title="Guardar nueva distribución"
      >
        <Save size={16} />
      </button>
    </div>
  );
};
