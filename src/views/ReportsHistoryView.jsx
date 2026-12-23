import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  ChevronDown,
  ChevronRight,
  Clock,
  DollarSign,
  FileText,
  Folder,
  FolderOpen,
  Search,
  RotateCcw,
  TrendingUp,
  User,
} from 'lucide-react';
import {
  formatCashClosureDate,
  formatCashClosureTime,
  indexCashClosureDates,
} from '../utils/cashClosureDates';
import { FancyPrice } from '../components/FancyPrice';
import { DailyReportModal } from '../components/modals/DailyReportModal';
import useIncrementalFeed from '../hooks/useIncrementalFeed';
import { normalizeSearchText } from '../utils/searchText';

const getCanonicalType = (rawType) => {
  const normalized = String(rawType || '').toLowerCase();
  return normalized.includes('autom') ? 'Automatico' : 'Manual';
};

const closureCount = (count) => `${count} ${count === 1 ? 'cierre' : 'cierres'}`;

export default function ReportsHistoryView({
  pastClosures,
  members,
  isActive = true,
  isLoading = false,
  emptyStateMessage = '',
  onLoadReportDetail,
}) {
  const groupId = useId();
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedReport, setSelectedReport] = useState(null);
  const [typeFilter, setTypeFilter] = useState('Todas');
  const [loadingReportId, setLoadingReportId] = useState(null);
  const [detailError, setDetailError] = useState('');
  const [expandedDays, setExpandedDays] = useState(null);

  const indexedClosures = useMemo(() => indexCashClosureDates(Array.isArray(pastClosures) ? pastClosures : [])
    .map(({ report, label, dayKey }) => ({
      report, label, dayKey,
      type: getCanonicalType(report?.type),
      fields: [report?.date, label, dayKey, report?.user, report?.id]
        .map(normalizeSearchText),
    })), [pastClosures]);
  const sortedAndFilteredClosures = useMemo(() => {
    const term = normalizeSearchText(searchTerm);
    return indexedClosures.filter(({ type, fields }) =>
      (typeFilter === 'Todas' || type === typeFilter) && (!term || fields.some(field => field.includes(term)))
    );
  }, [indexedClosures, searchTerm, typeFilter]);

  // Agrupar antes de limitar las filas evita mostrar un día con cifras parciales.
  const groupedClosures = useMemo(() => {
    const groupsMap = new Map();
    sortedAndFilteredClosures.forEach(({ report, label, dayKey }) => {
      const group = groupsMap.get(dayKey) || {
        key: dayKey,
        date: dayKey === 'sin-fecha' ? 'Sin fecha' : label,
        reports: [],
        totalSales: 0,
        netProfit: 0,
        newClientsCount: 0,
      };
      group.reports.push(report);
      group.totalSales += Number(report?.totalSales || 0);
      group.netProfit += Number(report?.netProfit || 0);
      group.newClientsCount += Number(report?.newClientsCount || report?.newClients?.length || 0);
      groupsMap.set(dayKey, group);
    });
    return Array.from(groupsMap.values());
  }, [sortedAndFilteredClosures]);

  const visibleReportsFeed = useIncrementalFeed(groupedClosures, {
    batchSize: 15,
    resetKey: `${searchTerm}|${typeFilter}|${sortedAndFilteredClosures.length}`,
  });
  const groupedVisibleClosures = visibleReportsFeed.visibleItems;
  const loadedCount = groupedVisibleClosures.reduce((count, group) => count + group.reports.length, 0);
  const filtering = Boolean(searchTerm.trim()) || typeFilter !== 'Todas';

  useEffect(() => {
    if (groupedVisibleClosures.length === 0) {
      setExpandedDays(null);
      return;
    }

    setExpandedDays((prev) => {
      if (!prev) return prev;
      const next = {};

      groupedVisibleClosures.forEach((group, index) => {
        next[group.key] = prev[group.key] ?? index === 0;
      });

      const hasAnyOpen = groupedVisibleClosures.some((group) => next[group.key]);
      if (!hasAnyOpen) {
        next[groupedVisibleClosures[0].key] = true;
      }

      return next;
    });
  }, [groupedVisibleClosures]);

  const handleToggleDay = (dayKey) => {
    setExpandedDays((prev) => {
      const current = prev || { [groupedVisibleClosures[0].key]: true };
      return { ...current, [dayKey]: !current[dayKey] };
    });
  };

  const handleOpenReport = async (report) => {
    if (!report) return;

    setDetailError('');

    if (!onLoadReportDetail || report.hasDetail) {
      setSelectedReport(report);
      return;
    }

    setLoadingReportId(report.id);

    try {
      const detailedReport = await onLoadReportDetail(report.id);
      setSelectedReport(detailedReport || report);
    } catch (error) {
      console.error('No se pudo cargar el detalle del cierre:', error);
      setDetailError(error?.message || 'No pudimos cargar el detalle del cierre.');
    } finally {
      setLoadingReportId(null);
    }
  };

  if (isLoading && (!pastClosures || pastClosures.length === 0)) {
    return (
      <div className="reports-history-view flex h-full items-center justify-center rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="text-center">
          <p className="text-sm font-black uppercase tracking-[0.18em] text-slate-400">Cargando cierres</p>
          <p className="mt-2 text-sm font-medium text-slate-500">Estamos trayendo reportes y cierres de caja.</p>
        </div>
      </div>
    );
  }

  if (emptyStateMessage && (!pastClosures || pastClosures.length === 0)) {
    return (
      <div className="reports-history-view flex h-full items-center justify-center rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="max-w-md text-center">
          <p className="text-sm font-black uppercase tracking-[0.18em] text-slate-400">Cierres no disponibles</p>
          <p className="mt-2 text-sm font-medium text-slate-500">{emptyStateMessage}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="reports-history-view flex h-full flex-col overflow-hidden bg-slate-100">
      <div className="history-toolbar reports-toolbar shrink-0 border-b bg-white px-3 py-2">
        <div className="history-search relative">
          <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
          <input type="search" name="report-search" autoComplete="off" aria-label="Buscar cierres"
            placeholder="Buscar fecha, ID o usuario…" className="history-control history-control--icon w-full"
            value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} />
        </div>
        <select className="history-control" aria-label="Tipo de cierre" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}>
          <option value="Todas">Todos los tipos</option>
          <option value="Manual">Manual</option>
          <option value="Automatico">Automático</option>
        </select>
        <button type="button" className="history-control history-button" aria-label="Limpiar filtros de cierres" title="Limpiar filtros"
          disabled={!searchTerm && typeFilter === 'Todas'} onClick={() => { setSearchTerm(''); setTypeFilter('Todas'); }}>
          <RotateCcw size={13} aria-hidden="true" />
        </button>
        <span className="report-count" role="status">{closureCount(sortedAndFilteredClosures.length)} · {groupedClosures.length} {groupedClosures.length === 1 ? 'día' : 'días'}</span>
      </div>

      {detailError && (
        <div role="alert" className="mx-3 mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
          <div className="flex items-center gap-2">
            <AlertTriangle aria-hidden="true" size={16} />
            <span>{detailError}</span>
          </div>
        </div>
      )}

      <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto p-3" ref={visibleReportsFeed.scrollRef} onScroll={visibleReportsFeed.handleScroll}>
        {sortedAndFilteredClosures.length === 0 ? (
          <div role="status" className="flex h-full flex-col items-center justify-center text-slate-400">
            <FileText aria-hidden="true" size={64} className="mb-4 text-slate-300" />
            <p className="text-lg font-medium">{filtering ? 'No hay cierres con estos filtros' : 'Todavía no hay cierres'}</p>
          </div>
        ) : (
          <div className="space-y-2 pb-2">
            {groupedVisibleClosures.map((group, index) => {
              const isExpanded = expandedDays ? Boolean(expandedDays[group.key]) : index === 0;

              return (
                <div
                  key={group.key}
                  className="report-day-card overflow-hidden rounded-lg border border-slate-200 bg-white"
                >
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    aria-controls={isExpanded ? `${groupId}-${group.key}` : undefined}
                    onClick={() => handleToggleDay(group.key)}
                    className="report-day-toggle flex w-full items-center gap-3 border-slate-200 bg-slate-50/80 px-3 py-2 text-left transition-colors hover:bg-slate-100/80"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-fuchsia-100 bg-fuchsia-50 text-fuchsia-600">
                        {isExpanded ? <FolderOpen aria-hidden="true" size={16} /> : <Folder aria-hidden="true" size={16} />}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold tabular-nums text-slate-900">{group.date}</span>
                          <span className="text-[11px] font-semibold text-slate-500">
                            {closureCount(group.reports.length)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="hidden items-center gap-5 md:flex">
                      <div className="text-right">
                        <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-400">{filtering ? 'Ventas filtradas' : 'Ventas del día'}</p>
                        <div className="mt-0.5 text-sm font-bold text-slate-900">
                          <FancyPrice amount={group.totalSales} />
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-400">Ganancia neta</p>
                        <div className={`mt-0.5 text-sm font-bold ${group.netProfit >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                          <FancyPrice amount={group.netProfit} />
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-400">Nuevos socios</p>
                        <div className="mt-0.5 text-sm font-bold text-sky-600">
                          {group.newClientsCount}
                        </div>
                      </div>
                    </div>

                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-slate-200 bg-white text-slate-500">
                      {isExpanded ? <ChevronDown aria-hidden="true" size={18} /> : <ChevronRight aria-hidden="true" size={18} />}
                    </div>
                  </button>

                  {isExpanded && (
                    <div id={`${groupId}-${group.key}`} className="space-y-1.5 border-t border-slate-200 bg-white p-2">
                      {group.reports.map((report) => (
                        <button
                          key={report.id}
                          type="button"
                          onClick={() => void handleOpenReport(report)}
                          disabled={loadingReportId === report.id}
                          className="report-entry relative flex w-full items-center gap-3 rounded border border-slate-200 bg-white px-3 py-2 text-left transition-colors hover:border-fuchsia-300 disabled:cursor-wait"
                        >
                          {loadingReportId === report.id && (
                            <div className="absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-white/85 text-xs font-black uppercase tracking-[0.12em] text-fuchsia-700">
                              Cargando detalle…
                            </div>
                          )}

                          <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                            getCanonicalType(report.type) === 'Automatico'
                              ? 'bg-amber-50 text-amber-600'
                              : 'bg-slate-100 text-slate-700'
                          }`}>
                            <FileText aria-hidden="true" size={18} />
                          </div>

                          <div className="grid min-w-0 flex-1 grid-cols-2 gap-2 md:grid-cols-[1.1fr_0.7fr_0.7fr_0.7fr_0.8fr_0.7fr]">
                            <div className="min-w-0">
                              <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-400">Cierre</p>
                              <div className="mt-1 flex flex-wrap items-center gap-x-2 text-sm font-black text-slate-900">
                                <Calendar aria-hidden="true" size={13} className="shrink-0 text-fuchsia-500" />
                                <span className="min-w-0 [overflow-wrap:anywhere]">{report.id != null ? `#${report.id}` : formatCashClosureDate(report)}</span>
                                <Clock aria-hidden="true" size={13} className="shrink-0 text-slate-400" />
                                <span>{formatCashClosureTime(report.closeTime || report.close_time)}</span>
                              </div>
                            </div>

                            <div>
                              <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-400">Tipo</p>
                              <span className={`mt-1 inline-block text-[11px] font-bold ${
                                getCanonicalType(report.type) === 'Automatico'
                                  ? 'text-amber-700'
                                  : 'text-slate-700'
                              }`}>
                                {getCanonicalType(report.type) === 'Automatico' ? 'Automático' : 'Manual'}
                              </span>
                            </div>

                            <div>
                              <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-400">Ventas</p>
                              <div className="mt-1 text-sm font-black text-slate-900">
                                <FancyPrice amount={report.totalSales} />
                              </div>
                            </div>

                            <div>
                              <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-400">Ganancia</p>
                              <div className={`mt-1 text-sm font-black ${report.netProfit >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                                <FancyPrice amount={report.netProfit} />
                              </div>
                            </div>

                            <div>
                              <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-400">Usuario</p>
                              <div className="mt-1 flex items-center gap-1.5 text-sm font-bold text-slate-700">
                                <User aria-hidden="true" size={13} className="shrink-0 text-slate-400" />
                                <span className="[overflow-wrap:anywhere]">{normalizeSearchText(report.user) === 'automatico' ? 'Sistema' : report.user || 'Sistema'}</span>
                              </div>
                            </div>

                            <div>
                              <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-400">Nuevos socios</p>
                              <div className="mt-1 text-sm font-black text-sky-600">
                                {Number(report?.newClientsCount || report?.newClients?.length || 0)}
                              </div>
                            </div>
                          </div>

                          <span className="hidden shrink-0 items-center gap-1 text-xs font-bold text-fuchsia-600 md:inline-flex">
                            Ver detalle <ChevronRight aria-hidden="true" size={14} />
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {sortedAndFilteredClosures.length > 0 && (
        <div className="border-t border-slate-200 bg-white px-4 py-2 text-[11px] font-semibold text-slate-500">
          Mostrando <span className="font-black text-slate-700">{loadedCount}</span> de{' '}
          <span className="font-black text-slate-700">{closureCount(sortedAndFilteredClosures.length)}</span>
        </div>
      )}

      <DailyReportModal
        isOpen={isActive && !!selectedReport}
        onClose={() => setSelectedReport(null)}
        report={selectedReport}
        members={members}
      />
    </div>
  );
}
