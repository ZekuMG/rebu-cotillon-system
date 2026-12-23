import { formatLocalDateInputValue } from './expenseDates.js';

const PERIOD_LABELS = {
  day: 'Hoy',
  week: 'Semana',
  month: 'Mes',
  year: 'Año',
};

export const DASHBOARD_WIDGET_SOURCES = Object.freeze({
  sales: ['transactions'],
  revenue: ['transactions'],
  net: ['transactions', 'expenses'],
  opening: [],
  average: ['transactions'],
  expenses: ['expenses'],
  payments: ['transactions'],
  topProducts: ['transactions'],
  financialActivity: ['transactions', 'expenses'],
});

export const getDashboardWidgetSources = (widgetKey) => (
  DASHBOARD_WIDGET_SOURCES[widgetKey] || []
);

export const dashboardWidgetsShareSources = (widgetKey, otherWidgetKeys = []) => {
  const widgetSources = new Set(getDashboardWidgetSources(widgetKey));
  if (widgetSources.size === 0) return false;

  return otherWidgetKeys.some((otherWidgetKey) => (
    getDashboardWidgetSources(otherWidgetKey).some((source) => widgetSources.has(source))
  ));
};

export const isDashboardSourceStale = ({
  status = 'idle',
  dirty = false,
  cloudRefreshFailed = false,
  snapshotComplete = false,
  offline = false,
} = {}) => (
  ['idle', 'error'].includes(status) ||
  offline ||
  cloudRefreshFailed ||
  (dirty && snapshotComplete)
);

const PERIOD_SOURCES = DASHBOARD_WIDGET_SOURCES.net;

export const getDashboardDayReadRange = (date = new Date()) => {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { date: formatLocalDateInputValue(start), start: start.toISOString(), end: end.toISOString() };
};

export const makeDashboardDayRecordFilter = (day, getDate) => {
  const start = Date.parse(day.start);
  const end = Date.parse(day.end);
  return (record) => {
    const time = getDate(record)?.getTime();
    return time >= start && time < end;
  };
};

export const getDashboardPeriodBackfillSources = (filter, coverage, date) => (
  coverage ? PERIOD_SOURCES.filter((source) => (
    coverage[source] === false && !(filter === 'day' && date && coverage.day?.[source] === date)
  )) : []
);

export const getDashboardWidgetDataState = ({
  widgetKey,
  filter = 'day',
  sourceState = {},
  periodCoverage = null,
  date,
  expensesOnly = false,
  targetedWidgetKeys = [],
} = {}) => {
  const normalizedFilter = PERIOD_LABELS[filter] ? filter : 'day';
  const sources = widgetKey === 'financialActivity' && expensesOnly
    ? DASHBOARD_WIDGET_SOURCES.expenses : getDashboardWidgetSources(widgetKey);
  const incompleteSources = sources.filter((source) => (
    getDashboardPeriodBackfillSources(normalizedFilter, periodCoverage, date).includes(source)
  ));
  const targetedWidgetSet = new Set(targetedWidgetKeys);
  const targetedSources = new Set(
    targetedWidgetKeys.flatMap((targetedWidgetKey) => getDashboardWidgetSources(targetedWidgetKey)),
  );
  const isTargetedRefresh = targetedWidgetSet.has(widgetKey);
  const isRefreshBlocked = !isTargetedRefresh && sources.some((source) => targetedSources.has(source));
  const staleSources = sources.filter((source) => (
    sourceState?.[source]?.stale === true ||
    incompleteSources.includes(source)
  ));
  const loadingSources = sources.filter((source) => (
    sourceState?.[source]?.loading === true && !targetedSources.has(source)
  ));
  const isLoading = isTargetedRefresh || loadingSources.length > 0;

  return {
    filter: normalizedFilter,
    periodLabel: PERIOD_LABELS[normalizedFilter],
    displayLabel: PERIOD_LABELS[normalizedFilter],
    sources,
    incompleteSources,
    staleSources,
    loadingSources,
    isStale: staleSources.length > 0,
    isLoading,
    isTargetedRefresh,
    isRefreshBlocked,
    needsAttention: staleSources.length > 0 || isLoading,
  };
};
