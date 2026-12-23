import React, { useMemo, useState } from 'react';
import { AlertTriangle, Monitor, RefreshCw, Search, UserRound, Wifi } from 'lucide-react';
import UserDisplayBadge from '../components/UserDisplayBadge';
import { resolveUserPresentation } from '../utils/userPresentation';
import useDebouncedValue from '../hooks/useDebouncedValue';
import useIncrementalFeed from '../hooks/useIncrementalFeed';
import useLogsFeed from '../hooks/useLogsFeed';
import { SESSION_LOG_ACTIONS, SESSIONS_PAGE_SIZE } from '../utils/cloudSelects';

const parseSessionTime = (value) => {
  if (!value) return 0;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
};

const sessionDateFormatter = new Intl.DateTimeFormat('es-AR');
const sessionTimeFormatter = new Intl.DateTimeFormat('es-AR', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const formatDateTime = (value, fallbackDate = '--/--/--', fallbackTime = '--:--') => {
  if (!value) return `${fallbackDate} ${fallbackTime}`;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return `${fallbackDate} ${fallbackTime}`;
  const dateLabel = sessionDateFormatter.format(date);
  const timeLabel = sessionTimeFormatter.format(date);
  return `${dateLabel} ${timeLabel}`;
};

const getSessionRoleLabel = (role) => {
  if (role === 'system') return 'Sistema';
  if (role === 'owner' || role === 'admin') return 'Dueño';
  if (role === 'seller') return 'Caja';
  return 'Usuario';
};

const matchesSessionDay = (session, dayFilter) => {
  if (!dayFilter) return true;
  const started = session.startedAt ? new Date(session.startedAt) : null;
  if (!started || Number.isNaN(started.getTime())) return false;
  const localYear = started.getFullYear();
  const localMonth = String(started.getMonth() + 1).padStart(2, '0');
  const localDay = String(started.getDate()).padStart(2, '0');
  return `${localYear}-${localMonth}-${localDay}` === dayFilter;
};

const getSessionStatus = (session) => {
  if (session.closedAt) return 'Cerrada';
  if (session.expiredAt || session.status === 'Expirada') return 'Expirada';
  if (session.status === 'Ausente' || session.absentAt) return 'Ausente';
  return 'Activa';
};

const getStatusTone = (status) => {
  switch (status) {
    case 'Activa':
      return 'border-emerald-200 bg-emerald-50 text-emerald-700';
    case 'Ausente':
      return 'border-amber-200 bg-amber-50 text-amber-700';
    case 'Expirada':
      return 'border-rose-200 bg-rose-50 text-rose-700';
    default:
      return 'border-slate-200 bg-slate-100 text-slate-500';
  }
};

const getStatusMeta = (session, status) => {
  if (status === 'Cerrada') {
    return {
      primary: formatDateTime(session.closedAt, session.closedDate, session.closedTime),
      secondary: 'Cierre manual',
    };
  }

  if (status === 'Ausente') {
    return {
      primary: 'Ausente',
      secondary: `Sin movimiento desde ${formatDateTime(
        session.absentAt || session.lastActivityAt,
        session.date,
        session.timestamp
      )}`,
    };
  }

  if (status === 'Expirada') {
    return {
      primary: 'Expirada',
      secondary: 'Expiración registrada',
    };
  }

  return {
    primary: 'Activa',
    secondary: 'Sigue abierta',
  };
};

const getVisibleIpAddress = (ipAddress) => {
  const normalized = String(ipAddress || '').trim().toLowerCase();
  if (!normalized || normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1') {
    return null;
  }
  return ipAddress;
};

const isHiddenTestSession = (session) => {
  const visibleIp = getVisibleIpAddress(session?.ipAddress);
  if (!visibleIp) return true;

  const deviceName = String(session?.deviceName || '').trim().toLowerCase();
  const runtime = String(session?.runtime || '').trim().toLowerCase();
  const platform = String(session?.platform || '').trim().toLowerCase();

  const isUnknownWebSession =
    (runtime === 'web' || platform.includes('web')) &&
    (deviceName === 'equipo desconocido' || deviceName === 'unknown device');

  return isUnknownWebSession;
};

function MiniStat({ label, value, tone = 'slate' }) {
  const toneClasses = {
    slate: 'border-slate-200 bg-slate-100/90 text-slate-700',
    emerald: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  }[tone] || 'border-slate-200 bg-slate-100/90 text-slate-700';

  return (
    <div className={`w-[148px] rounded-[14px] border px-3 py-2 ${toneClasses}`}>
      <p className="text-[10px] font-black uppercase tracking-[0.12em] opacity-75">{label}</p>
      <p className="mt-1 text-[24px] leading-none font-black">{value}</p>
    </div>
  );
}

function SessionsView({
  initialLogs = [],
  currentSessionMeta = null,
  userCatalog = null,
}) {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('Todos');
  const [dayFilter, setDayFilter] = useState('');
  const [pagination, setPagination] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  const debouncedSearch = useDebouncedValue(searchTerm, 300);
  const queryKey = `${dayFilter}|${debouncedSearch}`;
  const current = pagination?.queryKey === queryKey ? pagination : null;
  if (pagination && !current) setPagination(null);
  const page = current?.page || 1;

  const {
    logs: pageLogs,
    isLoading,
    error,
    hasNextPage,
  } = useLogsFeed({
    page,
    pageSize: SESSIONS_PAGE_SIZE,
    reloadKey,
    // Session pairing needs sessionId/openedAt from details; these rows are
    // already compact and are loaded in small pages.
    includeDetails: true,
    filters: {
      actions: SESSION_LOG_ACTIONS,
      dateStart: dayFilter,
      dateEnd: dayFilter,
      search: debouncedSearch,
    },
  });

  const fallbackLogs = useMemo(
    () =>
      (Array.isArray(initialLogs) ? initialLogs : []).filter((log) =>
        SESSION_LOG_ACTIONS.includes(log?.action)
      ),
    [initialLogs]
  );

  const sourceLogs = useMemo(() => {
    // El feed ya guarda la página actual. Solo conservar las anteriores al
    // pedir la siguiente y deduplicar antes de reconstruir las sesiones.
    if (!current) return !pageLogs.length && (isLoading || error) ? fallbackLogs : pageLogs;
    if (!pageLogs.length || current.lastPage === pageLogs) return current.rows;
    const seenIds = new Set(current.rows.map(log => String(log.id)));
    const nextRows = pageLogs.filter(log => !seenIds.has(String(log.id)));
    return nextRows.length ? [...current.rows, ...nextRows] : current.rows;
  }, [current, error, fallbackLogs, isLoading, pageLogs]);

  const sessions = useMemo(() => {
    const logs = (Array.isArray(sourceLogs) ? sourceLogs : [])
      .slice()
      .sort((a, b) => parseSessionTime(a?.created_at) - parseSessionTime(b?.created_at));

    const sessionsMap = new Map();

    logs.forEach((log) => {
      const details = log?.details && typeof log.details === 'object' ? log.details : {};
      const sessionId =
        details.sessionId ||
        `${log?.user || details.userName || 'Sistema'}-${log?.created_at || log?.date || Date.now()}`;

      const current = sessionsMap.get(sessionId) || {
        sessionId,
        userName: details.userName || log?.user || 'Sistema',
        role: details.role || 'unknown',
        deviceName: details.deviceName || 'Equipo desconocido',
        ipAddress: details.ipAddress || 'No disponible',
        platform: details.platform || '--',
        runtime: details.runtime || '--',
        startedAt: null,
        startedDate: log?.date || '',
        startedTime: log?.timestamp || '',
        lastActivityAt: null,
        status: 'Activa',
        absentAt: null,
        expiredAt: null,
        closedAt: null,
        closedDate: '',
        closedTime: '',
      };

      current.userName = details.userName || current.userName;
      current.role = details.role || current.role;
      current.deviceName = details.deviceName || current.deviceName;
      current.ipAddress = details.ipAddress || current.ipAddress;
      current.platform = details.platform || current.platform;
      current.runtime = details.runtime || current.runtime;

      switch (log.action) {
        case 'Sesion Iniciada':
        case 'Sesión Iniciada':
          current.startedAt = details.startedAt || log.created_at || current.startedAt;
          current.startedDate = details.startedDate || log.date || current.startedDate;
          current.startedTime = details.startedTime || log.timestamp || current.startedTime;
          current.lastActivityAt = details.lastActivityAt || current.startedAt;
          current.status = details.status || 'Activa';
          break;
        case 'Sesion Ausente':
        case 'Sesión Ausente':
          current.status = 'Ausente';
          current.absentAt = details.absentAt || log.created_at || current.absentAt;
          current.lastActivityAt = details.lastActivityAt || current.lastActivityAt || current.startedAt;
          break;
        case 'Sesion Reanudada':
        case 'Sesión Reanudada':
          current.status = 'Activa';
          current.absentAt = null;
          current.lastActivityAt = details.lastActivityAt || log.created_at || current.lastActivityAt;
          break;
        case 'Sesion Expirada':
        case 'Sesión Expirada':
          current.status = 'Expirada';
          current.expiredAt = details.expiredAt || log.created_at || current.expiredAt;
          current.lastActivityAt = details.lastActivityAt || current.lastActivityAt || current.startedAt;
          break;
        case 'Sesion Cerrada':
        case 'Sesión Cerrada':
          current.status = 'Cerrada';
          current.closedAt = details.closedAt || log.created_at || current.closedAt;
          current.closedDate = details.closedDate || log.date || current.closedDate;
          current.closedTime = details.closedTime || log.timestamp || current.closedTime;
          current.lastActivityAt = details.lastActivityAt || current.lastActivityAt || current.startedAt;
          break;
        default:
          break;
      }

      sessionsMap.set(sessionId, current);
    });

    if (currentSessionMeta) {
      const current = sessionsMap.get(currentSessionMeta.sessionId) || {
        sessionId: currentSessionMeta.sessionId,
        userName: currentSessionMeta.userName || 'Sistema',
        role: currentSessionMeta.role || 'unknown',
        deviceName: currentSessionMeta.deviceName || 'Equipo desconocido',
        ipAddress: currentSessionMeta.ipAddress || 'No disponible',
        platform: currentSessionMeta.platform || '--',
        runtime: currentSessionMeta.runtime || '--',
        startedAt: currentSessionMeta.startedAt || null,
        startedDate: currentSessionMeta.startedDate || '',
        startedTime: currentSessionMeta.startedTime || '',
        lastActivityAt: currentSessionMeta.lastActivityAt || currentSessionMeta.startedAt || null,
        status: currentSessionMeta.status || 'Activa',
        absentAt: currentSessionMeta.absentAt || null,
        expiredAt: currentSessionMeta.expiredAt || null,
        closedAt: null,
        closedDate: '',
        closedTime: '',
      };

      sessionsMap.set(currentSessionMeta.sessionId, {
        ...current,
        ...currentSessionMeta,
      });
    }

    return Array.from(sessionsMap.values())
      .map((session) => ({
        ...session,
        derivedStatus: getSessionStatus(session),
      }))
      .filter((session) => !isHiddenTestSession(session))
      .sort((a, b) => parseSessionTime(b.startedAt) - parseSessionTime(a.startedAt));
  }, [currentSessionMeta, sourceLogs]);

  const filteredSessions = useMemo(() => {
    const normalizedSearch = searchTerm.trim().toLowerCase();

    return sessions.filter((session) => {
      const matchesStatus = statusFilter === 'Todos' || session.derivedStatus === statusFilter;
      if (!matchesStatus) return false;
      if (!matchesSessionDay(session, dayFilter)) return false;
      if (!normalizedSearch) return true;

      const searchableFields = [
        session.userName,
        getSessionRoleLabel(session.role),
        session.deviceName,
        getVisibleIpAddress(session.ipAddress),
        session.sessionId,
        session.platform,
        session.runtime,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      return searchableFields.includes(normalizedSearch);
    });
  }, [dayFilter, searchTerm, sessions, statusFilter]);

  const activeSessions = filteredSessions.filter((session) => session.derivedStatus === 'Activa');
  const sessionsForDayCount = useMemo(() => {
    const source = dayFilter ? sessions.filter((session) => matchesSessionDay(session, dayFilter)) : sessions;
    return source.length;
  }, [dayFilter, sessions]);

  const sessionFeed = useIncrementalFeed(filteredSessions, {
    batchSize: 15,
    compactBatchSize: 10,
    threshold: 240,
    preserveOnAppend: true,
    resetKey: JSON.stringify([searchTerm, statusFilter, dayFilter, reloadKey]),
  });

  const handleScroll = (event) => {
    sessionFeed.handleScroll(event);
    if (sessionFeed.hasMore || !hasNextPage || isLoading || debouncedSearch !== searchTerm) return;
    const element = event.currentTarget;
    const remaining = element.scrollHeight - element.scrollTop - element.clientHeight;
    if (remaining > 240 || element.scrollTop === 0) return;
    if (current?.lastPage !== pageLogs) {
      setPagination({ queryKey, page: page + 1, rows: sourceLogs, lastPage: pageLogs });
    }
  };

  if (error && filteredSessions.length === 0) {
    return (
      <div className="sessions-view flex h-full flex-col items-center justify-center rounded-[28px] border border-rose-200 bg-white px-6 text-center shadow-sm">
        <AlertTriangle size={32} className="text-rose-500" />
        <p className="mt-3 text-sm font-black uppercase tracking-[0.18em] text-rose-500">
          Error cargando sesiones
        </p>
        <p className="mt-2 max-w-md text-sm font-medium text-slate-500">
          La consulta de sesiones falló y quedó sin reintentos automáticos para evitar loops contra Supabase.
        </p>
        <button
          type="button"
          onClick={() => setReloadKey((prev) => prev + 1)}
          className="mt-4 inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-black uppercase tracking-[0.08em] text-slate-600 transition hover:bg-slate-50"
        >
          <RefreshCw size={13} />
          Reintentar
        </button>
      </div>
    );
  }

  return (
    <div
      className="sessions-view h-full overflow-y-auto rounded-[28px] border border-slate-200 bg-[linear-gradient(180deg,rgba(255,255,255,0.95)_0%,rgba(248,250,252,0.98)_100%)] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_18px_36px_rgba(15,23,42,0.06)]"
      ref={sessionFeed.scrollRef}
      onScroll={handleScroll}
    >
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-500">
            Gestor de Sesiones
          </p>
          <p className="mt-1 text-[13px] font-medium text-slate-500">
            Ingreso, cierre, estado y última actividad por usuario.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <MiniStat label="Activas" value={activeSessions.length} tone="emerald" />
          <MiniStat label={dayFilter ? 'Sesiones fecha' : 'Sesiones cargadas'} value={sessionsForDayCount} />
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-[18px] border border-slate-200 bg-slate-100/90 p-2 shadow-sm">
        <label className="flex min-w-[320px] flex-[1.4] items-center gap-2 rounded-[14px] border border-slate-200 bg-white px-3 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.55)]">
          <Search size={14} className="text-slate-500" />
          <input
            type="text"
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            placeholder="Buscar usuario, equipo, IP o ID..."
            className="w-full bg-transparent text-[13px] font-semibold text-slate-700 outline-none placeholder:text-slate-500"
          />
        </label>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 rounded-[14px] border border-slate-200 bg-white px-3 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.55)]">
            <span className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-500">Día</span>
            <input
              type="date"
              value={dayFilter}
              onChange={(event) => setDayFilter(event.target.value)}
              className="w-[132px] bg-transparent text-[13px] font-bold text-slate-700 outline-none"
            />
          </label>

          <label className="flex items-center gap-2 rounded-[14px] border border-slate-200 bg-white px-3 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.55)]">
            <span className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-500">Estado</span>
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="min-w-[94px] bg-transparent pr-1 text-[13px] font-bold text-slate-700 outline-none"
            >
              <option value="Todos">Todos</option>
              <option value="Activa">Activa</option>
              <option value="Ausente">Ausente</option>
              <option value="Expirada">Expirada</option>
              <option value="Cerrada">Cerrada</option>
            </select>
          </label>
        </div>
      </div>

      <div className="mb-3 rounded-[18px] border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-500">
        {isLoading ? 'Consultando sesiones en Supabase...' : 'Carga incremental de eventos de sesión'}
      </div>

      <div className="overflow-hidden rounded-[22px] border border-slate-200 bg-white shadow-sm">
        <div className="grid grid-cols-[1.2fr_0.9fr_1fr_1fr_1fr_0.8fr] gap-3 border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-[10px] font-black uppercase tracking-[0.12em] text-slate-500">
          <span>Usuario</span>
          <span>Equipo</span>
          <span>Ingreso</span>
          <span>Último evento</span>
          <span>Salida / Estado</span>
          <span>IP</span>
        </div>

        <div className="divide-y divide-slate-100">
          {filteredSessions.length > 0 ? (
            sessionFeed.visibleItems.map((session) => {
              const status = session.derivedStatus;
              const statusMeta = getStatusMeta(session, status);
              const userPresentation = resolveUserPresentation(
                { name: session.userName, role: session.role },
                userCatalog
              );

              return (
                <div
                  key={session.sessionId}
                  className="grid grid-cols-[1.2fr_0.9fr_1fr_1fr_1fr_0.8fr] gap-3 px-4 py-2.5 text-[13px] transition-colors hover:bg-slate-50/80"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <UserRound size={14} className="text-slate-400" />
                      <UserDisplayBadge
                        user={{ name: session.userName, role: session.role }}
                        userCatalog={userCatalog}
                        size="sm"
                        className="font-sans"
                        uppercase={false}
                      />
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-[0.1em] ${getStatusTone(
                          status
                        )}`}
                      >
                        {status}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[12px] font-semibold text-slate-500">
                      {getSessionRoleLabel(userPresentation.type)} · {session.sessionId}
                    </p>
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Monitor size={14} className="text-slate-400" />
                      <p className="truncate font-bold text-slate-700">{session.deviceName}</p>
                    </div>
                    <p className="mt-0.5 truncate text-[12px] font-medium text-slate-400">
                      {session.platform} · {session.runtime}
                    </p>
                  </div>

                  <div className="min-w-0">
                    <p className="font-bold text-slate-700">
                      {formatDateTime(session.startedAt, session.startedDate, session.startedTime)}
                    </p>
                    <p className="mt-0.5 text-[12px] font-medium text-slate-400">Inicio de sesión</p>
                  </div>

                  <div className="min-w-0">
                    <p className="font-bold text-slate-700">
                      {formatDateTime(session.lastActivityAt, session.startedDate, session.startedTime)}
                    </p>
                    <p className="mt-0.5 text-[12px] font-medium text-slate-400">Referencia de sesión</p>
                  </div>

                  <div className="min-w-0">
                    <p
                      className={`font-bold ${
                        status === 'Activa'
                          ? 'text-emerald-600'
                          : status === 'Ausente'
                            ? 'text-amber-600'
                            : status === 'Expirada'
                              ? 'text-rose-600'
                              : 'text-slate-700'
                      }`}
                    >
                      {statusMeta.primary}
                    </p>
                    <p className="mt-0.5 text-[12px] font-medium text-slate-400">{statusMeta.secondary}</p>
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Wifi size={14} className="text-slate-400" />
                      <p className="truncate font-mono text-[12px] font-bold text-slate-700">
                        {getVisibleIpAddress(session.ipAddress) || '—'}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="px-6 py-12 text-center">
              <p className="text-base font-black text-slate-600">
                {sessions.length > 0
                  ? 'No hay sesiones que coincidan con el filtro'
                  : 'Todavía no hay sesiones registradas'}
              </p>
              <p className="mt-2 text-sm font-medium text-slate-400">
                {sessions.length > 0
                  ? 'Probá con otro texto o cambiá el estado seleccionado.'
                  : 'Cuando un usuario inicie o cierre sesión, va a aparecer acá.'}
              </p>
            </div>
          )}
        </div>
      </div>

      <div className="mt-3 border-t border-slate-200 pt-3 text-[11px] font-semibold text-slate-500 flex items-center justify-between gap-3">
        <span>
          Cargadas <span className="font-black text-slate-700">{sourceLogs.length}</span> entradas de sesión
          {hasNextPage && <span className="ml-2 text-slate-400">deslizá para traer más</span>}
        </span>
        <button
          type="button"
          onClick={() => setReloadKey((prev) => prev + 1)}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[10px] font-black uppercase tracking-[0.08em] text-slate-600 transition hover:bg-slate-50"
        >
          <RefreshCw size={12} />
          Actualizar
        </button>
      </div>
    </div>
  );
}

export default React.memo(SessionsView);
