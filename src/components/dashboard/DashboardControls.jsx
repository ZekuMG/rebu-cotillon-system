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
  const buttonClass = (selected) => `flex min-h-7 items-center justify-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 ${
    selected
      ? 'bg-slate-800 text-white shadow-sm'
      : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700'
  }`;

  return (
    <div className="dashboard-time-switch flex w-full min-w-0 flex-col gap-1 rounded-lg border border-slate-200 bg-white p-1 sm:w-auto" aria-label="Período del panel">
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        <div className="flex gap-0.5" role="group" aria-label="Tipo de período">
          {modeOptions.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setRangeMode(option.id)}
              aria-pressed={rangeMode === option.id}
              title={option.title}
              className={buttonClass(rangeMode === option.id)}
            >
              <option.Icon size={12} aria-hidden="true" />
              {option.label}
            </button>
          ))}
        </div>
        <span className="mx-0.5 hidden h-5 w-px bg-slate-200 sm:block" aria-hidden="true" />
        <div className="flex min-w-0 flex-1 gap-0.5" role="group" aria-label="Duración del período">
          {periodOptions.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setGlobalFilter(option.id)}
              aria-pressed={globalFilter === option.id}
              className={`${buttonClass(globalFilter === option.id)} flex-1 sm:flex-none`}
            >
              <option.Icon size={12} aria-hidden="true" />
              {option.label}
            </button>
          ))}
        </div>
      </div>
      <p className="min-w-0 truncate px-1 text-right text-[10px] font-semibold text-slate-400" aria-live="polite" aria-atomic="true">
        <span className="text-slate-600">{dashboardRange?.label}</span>
        {dashboardRange?.rangeLabel ? ` · ${dashboardRange.rangeLabel}` : ''}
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
